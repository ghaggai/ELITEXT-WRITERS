create or replace function public.elitext_create_payroll_run(p_organization_id uuid,p_period text,p_parameters_id uuid,p_required_approvals smallint,p_slips jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare
 v_run uuid;v_line jsonb;v_emp uuid;v_gross bigint;v_net bigint;v_cost bigint;
 v_total_gross bigint:=0;v_total_net bigint:=0;v_total_cost bigint:=0;v_start date;v_end date;v_count integer:=0;
 v_params jsonb;v_params_version bigint;v_params_effective date;v_profile record;v_employee record;v_comp_rows jsonb;v_comp jsonb;v_band jsonb;v_idx integer;v_comp_count integer;
 v_from date;v_to date;v_a date;v_b date;v_days integer;v_den integer;v_employed_workdays integer;v_unpaid_days integer;v_expected_basic numeric;v_expected_allow numeric;
 v_basic bigint;v_allow bigint;v_piece bigint;v_bonus bigint;v_overtime bigint;v_other bigint;v_insurance bigint;
 v_pens numeric;v_nssf bigint;v_nssf_er bigint;v_shif bigint;v_ahl bigint;v_ahl_er bigint;v_taxable bigint;v_tax numeric;v_relief bigint;v_paye bigint;v_nita bigint;
 v_lo numeric;v_upper numeric;v_rate numeric;v_resident boolean;v_paye_on boolean;v_nssf_on boolean;v_shif_on boolean;v_ahl_on boolean;v_nita_on boolean;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.prepare') then raise exception 'Permission denied: payroll.prepare' using errcode='42501';end if;
 if auth.uid() is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Valid payroll period and authenticated user required';end if;
 if p_required_approvals not between 1 and 2 then raise exception 'Approval levels must be one or two';end if;
 v_start:=to_date(p_period||'-01','YYYY-MM-DD');v_end:=(v_start+interval '1 month - 1 day')::date;v_den:=v_end-v_start+1;
 select parameters,version,effective_from into v_params,v_params_version,v_params_effective from public.elitext_payroll_parameters where organization_id=p_organization_id and id=p_parameters_id;
 if v_params is null then raise exception 'Payroll parameters not found';end if;
 if coalesce(v_params->>'prorationBasis','calendar')='working' then select count(*) into v_den from generate_series(v_start::timestamp,v_end::timestamp,interval '1 day') d where extract(isodow from d)<=5; end if;
 if jsonb_typeof(p_slips)<>'array' or jsonb_array_length(p_slips)=0 then raise exception 'Payroll requires at least one employee payslip';end if;
 v_paye_on:=coalesce((v_params#>>'{on,paye}')::boolean,true);v_nssf_on:=coalesce((v_params#>>'{on,nssf}')::boolean,true);
 v_shif_on:=coalesce((v_params#>>'{on,shif}')::boolean,true);v_ahl_on:=coalesce((v_params#>>'{on,ahl}')::boolean,true);v_nita_on:=coalesce((v_params#>>'{on,nita}')::boolean,true);
 for v_line in select value from jsonb_array_elements(p_slips) loop
  v_emp:=(v_line->>'employee_id')::uuid;
  if (select count(*) from jsonb_array_elements(p_slips) as entries(value) where entries.value->>'employee_id'=v_emp::text)<>1 then raise exception 'Duplicate employee in payroll run';end if;
  select * into v_employee from public.elitext_hr_employees e where e.organization_id=p_organization_id and e.id=v_emp and (e.status in ('Active','On leave') or (e.status='Terminated' and e.end_date is not null)) and e.start_date<=v_end and (e.end_date is null or e.end_date>=v_start);
  if not found then raise exception 'Employee % is not eligible for this payroll period',v_emp;end if;
  select coalesce(jsonb_agg(jsonb_build_object('effective_from',c.effective_from,'basic',c.basic_salary_cents,'allowances',c.regular_allowances_cents) order by c.effective_from),'[]'::jsonb)
   into v_comp_rows from public.elitext_payroll_compensation c where c.organization_id=p_organization_id and c.employee_id=v_emp and c.effective_from<=v_end;
  v_comp_count:=jsonb_array_length(v_comp_rows);
  if v_comp_count=0 then raise exception 'Employee % has no effective compensation record',v_emp;end if;
  v_from:=greatest(v_employee.start_date,v_start);v_to:=least(coalesce(v_employee.end_date,v_end),v_end);
  if coalesce(v_params->>'prorationBasis','calendar')='working' then
   select count(*) into v_employed_workdays from generate_series(v_from::timestamp,v_to::timestamp,interval '1 day') d where extract(isodow from d)<=5;
  else v_employed_workdays:=v_to-v_from+1; end if;
  v_unpaid_days:=0;
  if coalesce((v_params->>'deductUnpaidLeave')::boolean,true) then
   select count(*) into v_unpaid_days from generate_series(v_from::timestamp,v_to::timestamp,interval '1 day') d
   where extract(isodow from d)<=5 and exists(
    select 1 from public.elitext_hr_leave_requests l
    where l.organization_id=p_organization_id and l.employee_id=v_emp and l.status='Approved' and l.leave_type='Unpaid'
      and l.from_date<=d::date and l.to_date>=d::date);
  end if;
  if v_employed_workdays>0 and v_unpaid_days>v_employed_workdays then v_unpaid_days:=v_employed_workdays;end if;
  v_expected_basic:=0;v_expected_allow:=0;
  for v_idx in 0..v_comp_count-1 loop
   v_comp:=v_comp_rows->v_idx;
   v_a:=case when v_idx=0 then v_from else greatest((v_comp->>'effective_from')::date,v_from) end;
   if v_idx<v_comp_count-1 then v_b:=least(((v_comp_rows->(v_idx+1))->>'effective_from')::date-1,v_to);else v_b:=v_to;end if;
   if v_a<=v_b then
    if coalesce(v_params->>'prorationBasis','calendar')='working' then
     select count(*) into v_days from generate_series(v_a::timestamp,v_b::timestamp,interval '1 day') d where extract(isodow from d)<=5;
    else v_days:=v_b-v_a+1;end if;
    v_expected_basic:=v_expected_basic+((v_comp->>'basic')::numeric*v_days/v_den);
    v_expected_allow:=v_expected_allow+((v_comp->>'allowances')::numeric*v_days/v_den);
   end if;
  end loop;
  if v_unpaid_days>0 and v_employed_workdays>0 then
   v_expected_basic:=v_expected_basic*(v_employed_workdays-v_unpaid_days)/v_employed_workdays;
   v_expected_allow:=v_expected_allow*(v_employed_workdays-v_unpaid_days)/v_employed_workdays;
  end if;
  v_basic:=coalesce((v_line->>'basic_cents')::bigint,0);v_allow:=coalesce((v_line->>'allowances_cents')::bigint,0);
  if v_basic<>round(v_expected_basic)::bigint or v_allow<>round(v_expected_allow)::bigint then raise exception 'Basic salary or allowances do not match effective-dated compensation for employee %',v_emp;end if;
  select * into v_profile from public.elitext_payroll_tax_profiles p where p.organization_id=p_organization_id and p.employee_id=v_emp;
  v_resident:=coalesce(v_profile.resident,true);v_insurance:=coalesce(v_profile.insurance_premiums_cents,0);
  v_other:=coalesce((v_line->>'other_deductions_cents')::bigint,0);
  if v_other<coalesce(v_profile.other_deductions_cents,0) then raise exception 'Other deductions are below the employee profile deductions';end if;
  v_piece:=coalesce((v_line->>'piece_cents')::bigint,0);v_bonus:=coalesce((v_line->>'bonus_cents')::bigint,0);v_overtime:=coalesce((v_line->>'overtime_cents')::bigint,0);
  v_gross:=v_basic+v_allow+v_piece+v_bonus+v_overtime;
  if v_gross<>coalesce((v_line->>'gross_cents')::bigint,0) then raise exception 'Gross pay does not match the approved pay components';end if;
  v_nssf:=0;v_nssf_er:=0;
  if v_nssf_on and nullif(v_profile.nssf_exemption,'') is null then
   v_pens:=case when coalesce(v_params->>'nssfBase','gross')='basic' then v_basic else v_gross end;
   v_nssf:=round((v_params->>'nssfRate')::numeric/100*least(v_pens,(v_params->>'nssfLel')::numeric))
    +round((v_params->>'nssfRate')::numeric/100*greatest(0,least(v_pens,(v_params->>'nssfUel')::numeric)-(v_params->>'nssfLel')::numeric));
   v_nssf_er:=v_nssf;
  end if;
  v_shif:=case when v_shif_on and nullif(v_profile.shif_exemption,'') is null then greatest(round((v_params->>'shifRate')::numeric/100*v_gross),(v_params->>'shifMin')::bigint) else 0 end;
  v_ahl:=case when v_ahl_on and nullif(v_profile.ahl_exemption,'') is null then round((v_params->>'ahlEmp')::numeric/100*v_gross) else 0 end;
  v_ahl_er:=case when v_ahl_on and nullif(v_profile.ahl_exemption,'') is null then round((v_params->>'ahlEr')::numeric/100*v_gross) else 0 end;
  v_taxable:=greatest(0,v_gross-v_nssf-v_shif-v_ahl);v_tax:=0;v_relief:=0;v_paye:=0;
  if v_paye_on and nullif(v_profile.paye_exemption,'') is null then
   v_lo:=0;
   for v_band in select value from jsonb_array_elements(v_params->'bands') loop
    v_upper:=case when v_band->0='null'::jsonb then v_taxable else (v_band->>0)::numeric end;
    v_rate:=(v_band->>1)::numeric;
    if v_taxable>v_lo then v_tax:=v_tax+(least(v_taxable,v_upper)-v_lo)*v_rate/100;end if;
    v_lo:=v_upper;
    if v_taxable<=v_upper then exit;end if;
   end loop;
   v_tax:=round(v_tax);
   v_relief:=(case when v_resident then (v_params->>'relief')::bigint else 0 end)+least(round((v_params->>'insRate')::numeric/100*v_insurance),(v_params->>'insCap')::bigint);
   v_paye:=greatest(0,v_tax-v_relief);
  end if;
  v_nita:=case when v_nita_on then (v_params->>'nita')::bigint else 0 end;
  if v_nssf<>coalesce((v_line->>'nssf_cents')::bigint,0) or v_nssf_er<>coalesce((v_line->>'nssf_employer_cents')::bigint,0)
   or v_shif<>coalesce((v_line->>'shif_cents')::bigint,0) or v_ahl<>coalesce((v_line->>'ahl_cents')::bigint,0)
   or v_ahl_er<>coalesce((v_line->>'ahl_employer_cents')::bigint,0) or v_taxable<>coalesce((v_line->>'taxable_cents')::bigint,0)
   or v_tax<>coalesce((v_line->>'tax_cents')::bigint,0) or v_relief<>coalesce((v_line->>'relief_cents')::bigint,0)
   or v_paye<>coalesce((v_line->>'paye_cents')::bigint,0) or v_nita<>coalesce((v_line->>'nita_cents')::bigint,0) then
   raise exception 'Statutory payroll calculation mismatch for employee %',v_emp;
  end if;
  v_net:=v_gross-v_nssf-v_shif-v_ahl-v_paye-v_other;
  v_cost:=v_gross+v_nssf_er+v_ahl_er+v_nita;
  if v_net<0 or v_net<>coalesce((v_line->>'net_cents')::bigint,0) or v_cost<>coalesce((v_line->>'employer_cost_cents')::bigint,0) then raise exception 'Net pay or employer cost mismatch for employee %',v_emp;end if;
  v_total_gross:=v_total_gross+v_gross;v_total_net:=v_total_net+v_net;v_total_cost:=v_total_cost+v_cost;v_count:=v_count+1;
 end loop;
 insert into public.elitext_payroll_runs(organization_id,period,parameters_id,parameters_snapshot,parameters_version,parameters_effective_from,required_approvals,gross_total_cents,net_total_cents,employer_cost_total_cents,prepared_by)
 values(p_organization_id,p_period,p_parameters_id,v_params,v_params_version,v_params_effective,p_required_approvals,v_total_gross,v_total_net,v_total_cost,auth.uid()) returning id into v_run;
 for v_line in select value from jsonb_array_elements(p_slips) loop
  v_emp:=(v_line->>'employee_id')::uuid;
  insert into public.elitext_payroll_slips(organization_id,run_id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags)
  values(p_organization_id,v_run,v_emp,coalesce((v_line->>'basic_cents')::bigint,0),coalesce((v_line->>'allowances_cents')::bigint,0),coalesce((v_line->>'piece_cents')::bigint,0),coalesce((v_line->>'bonus_cents')::bigint,0),coalesce((v_line->>'overtime_cents')::bigint,0),coalesce((v_line->>'gross_cents')::bigint,0),coalesce((v_line->>'nssf_cents')::bigint,0),coalesce((v_line->>'nssf_employer_cents')::bigint,0),coalesce((v_line->>'shif_cents')::bigint,0),coalesce((v_line->>'ahl_cents')::bigint,0),coalesce((v_line->>'ahl_employer_cents')::bigint,0),coalesce((v_line->>'nita_cents')::bigint,0),coalesce((v_line->>'taxable_cents')::bigint,0),coalesce((v_line->>'tax_cents')::bigint,0),coalesce((v_line->>'relief_cents')::bigint,0),coalesce((v_line->>'paye_cents')::bigint,0),coalesce((v_line->>'other_deductions_cents')::bigint,0),coalesce((v_line->>'net_cents')::bigint,0),coalesce((v_line->>'employer_cost_cents')::bigint,0),coalesce(v_line->'flags','[]'::jsonb));
 end loop;
 return v_run;
end $$;
revoke all on function public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb) from public,anon;
grant execute on function public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb) to authenticated;
