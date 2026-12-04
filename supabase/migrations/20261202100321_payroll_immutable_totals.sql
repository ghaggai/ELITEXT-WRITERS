-- Calculate payroll totals before inserting the run so posted run totals are immutable.
create or replace function public.elitext_create_payroll_run(p_organization_id uuid,p_period text,p_parameters_id uuid,p_required_approvals smallint,p_slips jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_run uuid;v_line jsonb;v_emp uuid;v_gross bigint;v_net bigint;v_cost bigint;v_total_gross bigint:=0;v_total_net bigint:=0;v_total_cost bigint:=0;v_start date;v_end date;v_count integer:=0;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.prepare') then raise exception 'Permission denied: payroll.prepare' using errcode='42501';end if;
 if auth.uid() is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Valid payroll period and authenticated user required';end if;
 if p_required_approvals not between 1 and 2 then raise exception 'Approval levels must be one or two';end if;
 v_start:=to_date(p_period||'-01','YYYY-MM-DD');v_end:=(v_start+interval '1 month - 1 day')::date;
 if not exists(select 1 from public.elitext_payroll_parameters where organization_id=p_organization_id and id=p_parameters_id) then raise exception 'Payroll parameters not found';end if;
 if jsonb_typeof(p_slips)<>'array' or jsonb_array_length(p_slips)=0 then raise exception 'Payroll requires at least one employee payslip';end if;
 for v_line in select value from jsonb_array_elements(p_slips) loop
  v_emp:=(v_line->>'employee_id')::uuid;
  if (select count(*) from jsonb_array_elements(p_slips) x where x->>'employee_id'=v_emp::text)<>1 then raise exception 'Duplicate employee in payroll run';end if;
  if not exists(select 1 from public.elitext_hr_employees e where e.organization_id=p_organization_id and e.id=v_emp and e.status in ('Active','On leave') and e.start_date<=v_end and (e.end_date is null or e.end_date>=v_start)) then raise exception 'Employee % is not eligible for this payroll period',v_emp;end if;
  v_gross:=coalesce((v_line->>'gross_cents')::bigint,0);v_net:=coalesce((v_line->>'net_cents')::bigint,0);v_cost:=coalesce((v_line->>'employer_cost_cents')::bigint,0);
  if v_gross<>(coalesce((v_line->>'basic_cents')::bigint,0)+coalesce((v_line->>'allowances_cents')::bigint,0)+coalesce((v_line->>'piece_cents')::bigint,0)+coalesce((v_line->>'bonus_cents')::bigint,0)+coalesce((v_line->>'overtime_cents')::bigint,0)) then raise exception 'Gross pay does not match pay components';end if;
  if v_net<>v_gross-coalesce((v_line->>'nssf_cents')::bigint,0)-coalesce((v_line->>'shif_cents')::bigint,0)-coalesce((v_line->>'ahl_cents')::bigint,0)-coalesce((v_line->>'paye_cents')::bigint,0)-coalesce((v_line->>'other_deductions_cents')::bigint,0) then raise exception 'Net pay does not match statutory and other deductions';end if;
  if v_cost<>v_gross+coalesce((v_line->>'nssf_employer_cents')::bigint,0)+coalesce((v_line->>'ahl_employer_cents')::bigint,0)+coalesce((v_line->>'nita_cents')::bigint,0) then raise exception 'Employer cost does not match gross pay and employer contributions';end if;
  if v_gross<0 or v_net<0 or v_cost<0 then raise exception 'Payroll amounts cannot be negative';end if;
  v_total_gross:=v_total_gross+v_gross;v_total_net:=v_total_net+v_net;v_total_cost:=v_total_cost+v_cost;v_count:=v_count+1;
 end loop;
 insert into public.elitext_payroll_runs(organization_id,period,parameters_id,required_approvals,gross_total_cents,net_total_cents,employer_cost_total_cents,prepared_by)
 values(p_organization_id,p_period,p_parameters_id,p_required_approvals,v_total_gross,v_total_net,v_total_cost,auth.uid()) returning id into v_run;
 for v_line in select value from jsonb_array_elements(p_slips) loop
  v_emp:=(v_line->>'employee_id')::uuid;
  insert into public.elitext_payroll_slips(organization_id,run_id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags)
  values(p_organization_id,v_run,v_emp,coalesce((v_line->>'basic_cents')::bigint,0),coalesce((v_line->>'allowances_cents')::bigint,0),coalesce((v_line->>'piece_cents')::bigint,0),coalesce((v_line->>'bonus_cents')::bigint,0),coalesce((v_line->>'overtime_cents')::bigint,0),coalesce((v_line->>'gross_cents')::bigint,0),coalesce((v_line->>'nssf_cents')::bigint,0),coalesce((v_line->>'nssf_employer_cents')::bigint,0),coalesce((v_line->>'shif_cents')::bigint,0),coalesce((v_line->>'ahl_cents')::bigint,0),coalesce((v_line->>'ahl_employer_cents')::bigint,0),coalesce((v_line->>'nita_cents')::bigint,0),coalesce((v_line->>'taxable_cents')::bigint,0),coalesce((v_line->>'tax_cents')::bigint,0),coalesce((v_line->>'relief_cents')::bigint,0),coalesce((v_line->>'paye_cents')::bigint,0),coalesce((v_line->>'other_deductions_cents')::bigint,0),coalesce((v_line->>'net_cents')::bigint,0),coalesce((v_line->>'employer_cost_cents')::bigint,0),coalesce(v_line->'flags','[]'::jsonb));
 end loop;
 return v_run;
end $$;
revoke all on function public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb) from public,anon;
grant execute on function public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb) to authenticated;
