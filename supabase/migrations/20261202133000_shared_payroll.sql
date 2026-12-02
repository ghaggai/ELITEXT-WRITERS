-- V14.2 shared payroll data. Salary and statutory identifiers are isolated from ordinary HR records.
alter table public.elitext_member_permissions drop constraint if exists elitext_member_permissions_permission_check;
alter table public.elitext_member_permissions add constraint elitext_member_permissions_permission_check check(permission in (
 'orders.view_all','orders.assign','orders.update_stage','finance.view','finance.manage','hr.view','hr.manage',
 'accounting.view','accounting.post','accounting.manage','payroll.view','payroll.prepare','payroll.approve','payroll.approve_l1','payroll.pay','payroll.config'
));

create table if not exists public.elitext_payroll_tax_profiles (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,employee_id uuid not null,
 id_number text,kra_pin text,nssf_number text,shif_number text,bank_name text,bank_account text,
 resident boolean not null default true,insurance_premiums_cents bigint not null default 0 check(insurance_premiums_cents>=0),
 other_deductions_cents bigint not null default 0 check(other_deductions_cents>=0),
 paye_exemption text,nssf_exemption text,shif_exemption text,ahl_exemption text,
 version bigint not null default 1 check(version>0),created_by uuid not null references auth.users(id),updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,employee_id),
 foreign key(organization_id,employee_id) references public.elitext_hr_employees(organization_id,id) on delete cascade
);
create table if not exists public.elitext_payroll_compensation (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,employee_id uuid not null,effective_from date not null,
 basic_salary_cents bigint not null check(basic_salary_cents>=0),regular_allowances_cents bigint not null default 0 check(regular_allowances_cents>=0),
 note text,created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,employee_id,effective_from),
 foreign key(organization_id,employee_id) references public.elitext_hr_employees(organization_id,id) on delete cascade
);
create table if not exists public.elitext_payroll_parameters (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 effective_from date not null,parameters jsonb not null check(jsonb_typeof(parameters)='object'),source_note text,
 version bigint not null default 1 check(version>0),created_by uuid not null references auth.users(id),updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,effective_from)
);
create table if not exists public.elitext_payroll_runs (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 period text not null check(period ~ '^\d{4}-(0[1-9]|1[0-2])$'),parameters_id uuid not null,
 status text not null default 'Prepared' check(status in ('Prepared','Reviewed','Approved','Paid','Cancelled')),
 required_approvals smallint not null default 1 check(required_approvals between 1 and 2),
 gross_total_cents bigint not null default 0,net_total_cents bigint not null default 0,employer_cost_total_cents bigint not null default 0,
 prepared_by uuid not null references auth.users(id),prepared_at timestamptz not null default now(),
 reviewed_by uuid references auth.users(id),reviewed_at timestamptz,approved_by uuid references auth.users(id),approved_at timestamptz,
 paid_at timestamptz,version bigint not null default 1 check(version>0),created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,period),
 foreign key(organization_id,parameters_id) references public.elitext_payroll_parameters(organization_id,id)
);
create table if not exists public.elitext_payroll_slips (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,run_id uuid not null,employee_id uuid not null,
 basic_cents bigint not null default 0,allowances_cents bigint not null default 0,piece_cents bigint not null default 0,
 bonus_cents bigint not null default 0,overtime_cents bigint not null default 0,gross_cents bigint not null default 0,
 nssf_cents bigint not null default 0,nssf_employer_cents bigint not null default 0,shif_cents bigint not null default 0,
 ahl_cents bigint not null default 0,ahl_employer_cents bigint not null default 0,nita_cents bigint not null default 0,
 taxable_cents bigint not null default 0,tax_cents bigint not null default 0,relief_cents bigint not null default 0,
 paye_cents bigint not null default 0,other_deductions_cents bigint not null default 0,net_cents bigint not null default 0,
 employer_cost_cents bigint not null default 0,flags jsonb not null default '[]'::jsonb,
 payment_status text not null default 'Unpaid' check(payment_status in ('Unpaid','Paid')),
 paid_at timestamptz,paid_by uuid references auth.users(id),payment_reference text,
 created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,run_id,employee_id),
 foreign key(organization_id,run_id) references public.elitext_payroll_runs(organization_id,id) on delete restrict,
 foreign key(organization_id,employee_id) references public.elitext_hr_employees(organization_id,id) on delete restrict,
 check(gross_cents=basic_cents+allowances_cents+piece_cents+bonus_cents+overtime_cents),
 check(net_cents=gross_cents-nssf_cents-shif_cents-ahl_cents-paye_cents-other_deductions_cents),
 check(employer_cost_cents=gross_cents+nssf_employer_cents+ahl_employer_cents+nita_cents),
 check(nssf_cents>=0 and nssf_employer_cents>=0 and shif_cents>=0 and ahl_cents>=0 and ahl_employer_cents>=0 and nita_cents>=0 and paye_cents>=0 and other_deductions_cents>=0 and net_cents>=0)
);
create unique index if not exists ix_elitext_payroll_slip_payment_ref on public.elitext_payroll_slips(organization_id,payment_reference) where payment_reference is not null;
create table if not exists public.elitext_payroll_approvals (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,run_id uuid not null,level smallint not null check(level between 1 and 2),
 decision text not null check(decision in ('Approved','Rejected')),note text,decided_by uuid not null references auth.users(id),decided_at timestamptz not null default now(),
 unique(organization_id,run_id,level),
 foreign key(organization_id,run_id) references public.elitext_payroll_runs(organization_id,id) on delete restrict
);
create table if not exists public.elitext_payroll_remittances (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,run_id uuid not null,
 contribution_type text not null check(contribution_type in ('PAYE','NSSF','SHIF','AHL','NITA')),
 amount_cents bigint not null check(amount_cents>0),paid_at date not null,reference text not null,
 recorded_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,run_id,contribution_type),unique(organization_id,reference),
 foreign key(organization_id,run_id) references public.elitext_payroll_runs(organization_id,id) on delete restrict
);
create index if not exists ix_elitext_payroll_runs_period on public.elitext_payroll_runs(organization_id,period desc);
create index if not exists ix_elitext_payroll_slips_run on public.elitext_payroll_slips(organization_id,run_id,employee_id);

alter table public.elitext_payroll_tax_profiles enable row level security;
alter table public.elitext_payroll_compensation enable row level security;
alter table public.elitext_payroll_parameters enable row level security;
alter table public.elitext_payroll_runs enable row level security;
alter table public.elitext_payroll_slips enable row level security;
alter table public.elitext_payroll_approvals enable row level security;
alter table public.elitext_payroll_remittances enable row level security;

create policy payroll_profile_read on public.elitext_payroll_tax_profiles for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config'));
create policy payroll_profile_insert on public.elitext_payroll_tax_profiles for insert to authenticated
 with check((public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config')) and created_by=auth.uid() and updated_by=auth.uid());
create policy payroll_profile_update on public.elitext_payroll_tax_profiles for update to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config'))
 with check((public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config')) and updated_by=auth.uid());
create policy payroll_comp_read on public.elitext_payroll_compensation for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config'));
create policy payroll_comp_insert on public.elitext_payroll_compensation for insert to authenticated
 with check((public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config')) and created_by=auth.uid());
create policy payroll_params_read on public.elitext_payroll_parameters for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.config'));
create policy payroll_params_insert on public.elitext_payroll_parameters for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.config') and created_by=auth.uid() and updated_by=auth.uid());
create policy payroll_params_update on public.elitext_payroll_parameters for update to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.config')) with check(public.elitext_has_permission(organization_id,'payroll.config') and updated_by=auth.uid());
create policy payroll_runs_read on public.elitext_payroll_runs for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay'));
create policy payroll_runs_insert on public.elitext_payroll_runs for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.prepare') and prepared_by=auth.uid() and status='Prepared');
create policy payroll_runs_update on public.elitext_payroll_runs for update to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay'))
 with check(public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay'));
create policy payroll_slips_read on public.elitext_payroll_slips for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay'));
create policy payroll_slips_insert on public.elitext_payroll_slips for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.prepare') and exists(select 1 from public.elitext_payroll_runs r where r.organization_id=elitext_payroll_slips.organization_id and r.id=elitext_payroll_slips.run_id and r.prepared_by=auth.uid() and r.status='Prepared'));
create policy payroll_slips_update on public.elitext_payroll_slips for update to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.pay') and payment_status='Unpaid')
 with check(public.elitext_has_permission(organization_id,'payroll.pay') and payment_status='Paid' and paid_by=auth.uid());
create policy payroll_approvals_read on public.elitext_payroll_approvals for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve'));
create policy payroll_approvals_insert on public.elitext_payroll_approvals for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.approve') and decided_by=auth.uid());
create policy payroll_remittances_read on public.elitext_payroll_remittances for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.pay'));
create policy payroll_remittances_insert on public.elitext_payroll_remittances for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.pay') and recorded_by=auth.uid());

revoke all on public.elitext_payroll_tax_profiles,public.elitext_payroll_compensation,public.elitext_payroll_parameters,
 public.elitext_payroll_runs,public.elitext_payroll_slips,public.elitext_payroll_approvals,public.elitext_payroll_remittances from anon,authenticated;
grant select,insert,update on public.elitext_payroll_tax_profiles,public.elitext_payroll_compensation,public.elitext_payroll_parameters to authenticated;
grant select,insert,update on public.elitext_payroll_runs to authenticated;
grant select,insert,update on public.elitext_payroll_slips to authenticated;
grant select,insert on public.elitext_payroll_approvals,public.elitext_payroll_remittances to authenticated;

-- Default rates are versioned by effective date and can be edited by an authorised payroll administrator.
create or replace function public.elitext_seed_payroll_parameters(p_organization_id uuid)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.config') then raise exception 'Permission denied: payroll.config' using errcode='42501'; end if;
 insert into public.elitext_payroll_parameters(organization_id,effective_from,parameters,source_note,created_by,updated_by)
 values(p_organization_id,'2026-02-01','{"bands":[[2400000,10],[3233300,25],[50000000,30],[80000000,32.5],[null,35]],"relief":240000,"nssfRate":6,"nssfLel":900000,"nssfUel":10800000,"nssfBase":"gross","shifRate":2.75,"shifMin":30000,"ahlEmp":1.5,"ahlEr":1.5,"nita":5000,"insRate":15,"insCap":500000,"on":{"paye":true,"nssf":true,"shif":true,"ahl":true,"nita":true}}'::jsonb,'Kenya statutory configuration effective 1 February 2026; verify against official notices before each payroll period.',auth.uid(),auth.uid())
 on conflict(organization_id,effective_from) do nothing returning id into v_id;
 if v_id is null then select id into v_id from public.elitext_payroll_parameters where organization_id=p_organization_id and effective_from='2026-02-01'; end if;
 return v_id;
end $$;
revoke all on function public.elitext_seed_payroll_parameters(uuid) from public,anon;
grant execute on function public.elitext_seed_payroll_parameters(uuid) to authenticated;

create or replace function public.elitext_create_payroll_run(p_organization_id uuid,p_period text,p_parameters_id uuid,p_required_approvals smallint,p_slips jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_run uuid;v_line jsonb;v_emp uuid;v_gross bigint;v_net bigint;v_cost bigint;v_total_gross bigint:=0;v_total_net bigint:=0;v_total_cost bigint:=0;v_count integer:=0;v_start date;v_end date;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.prepare') then raise exception 'Permission denied: payroll.prepare' using errcode='42501';end if;
 if auth.uid() is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Valid payroll period and authenticated user required';end if;
 if p_required_approvals not between 1 and 2 then raise exception 'Approval levels must be one or two';end if;
 v_start:=to_date(p_period||'-01','YYYY-MM-DD');v_end:=(v_start+interval '1 month - 1 day')::date;
 if not exists(select 1 from public.elitext_payroll_parameters where organization_id=p_organization_id and id=p_parameters_id) then raise exception 'Payroll parameters not found';end if;
 if jsonb_typeof(p_slips)<>'array' or jsonb_array_length(p_slips)=0 then raise exception 'Payroll requires at least one employee payslip';end if;
 insert into public.elitext_payroll_runs(organization_id,period,parameters_id,required_approvals,prepared_by) values(p_organization_id,p_period,p_parameters_id,p_required_approvals,auth.uid()) returning id into v_run;
 for v_line in select value from jsonb_array_elements(p_slips) loop
  v_emp:=(v_line->>'employee_id')::uuid;
  if not exists(select 1 from public.elitext_hr_employees e where e.organization_id=p_organization_id and e.id=v_emp and e.status in ('Active','On leave') and e.start_date<=v_end and (e.end_date is null or e.end_date>=v_start)) then raise exception 'Employee % is not eligible for this payroll period',v_emp;end if;
  v_gross:=coalesce((v_line->>'gross_cents')::bigint,0);v_net:=coalesce((v_line->>'net_cents')::bigint,0);v_cost:=coalesce((v_line->>'employer_cost_cents')::bigint,0);
  if v_gross<>(coalesce((v_line->>'basic_cents')::bigint,0)+coalesce((v_line->>'allowances_cents')::bigint,0)+coalesce((v_line->>'piece_cents')::bigint,0)+coalesce((v_line->>'bonus_cents')::bigint,0)+coalesce((v_line->>'overtime_cents')::bigint,0)) then raise exception 'Gross pay does not match pay components';end if;
  if v_net<>v_gross-coalesce((v_line->>'nssf_cents')::bigint,0)-coalesce((v_line->>'shif_cents')::bigint,0)-coalesce((v_line->>'ahl_cents')::bigint,0)-coalesce((v_line->>'paye_cents')::bigint,0)-coalesce((v_line->>'other_deductions_cents')::bigint,0) then raise exception 'Net pay does not match statutory and other deductions';end if;
  if v_cost<>v_gross+coalesce((v_line->>'nssf_employer_cents')::bigint,0)+coalesce((v_line->>'ahl_employer_cents')::bigint,0)+coalesce((v_line->>'nita_cents')::bigint,0) then raise exception 'Employer cost does not match gross pay and employer contributions';end if;
  insert into public.elitext_payroll_slips(organization_id,run_id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags)
  values(p_organization_id,v_run,v_emp,coalesce((v_line->>'basic_cents')::bigint,0),coalesce((v_line->>'allowances_cents')::bigint,0),coalesce((v_line->>'piece_cents')::bigint,0),coalesce((v_line->>'bonus_cents')::bigint,0),coalesce((v_line->>'overtime_cents')::bigint,0),v_gross,coalesce((v_line->>'nssf_cents')::bigint,0),coalesce((v_line->>'nssf_employer_cents')::bigint,0),coalesce((v_line->>'shif_cents')::bigint,0),coalesce((v_line->>'ahl_cents')::bigint,0),coalesce((v_line->>'ahl_employer_cents')::bigint,0),coalesce((v_line->>'nita_cents')::bigint,0),coalesce((v_line->>'taxable_cents')::bigint,0),coalesce((v_line->>'tax_cents')::bigint,0),coalesce((v_line->>'relief_cents')::bigint,0),coalesce((v_line->>'paye_cents')::bigint,0),coalesce((v_line->>'other_deductions_cents')::bigint,0),v_net,v_cost,coalesce(v_line->'flags','[]'::jsonb));
  v_total_gross:=v_total_gross+v_gross;v_total_net:=v_total_net+v_net;v_total_cost:=v_total_cost+v_cost;v_count:=v_count+1;
 end loop;
 update public.elitext_payroll_runs set gross_total_cents=v_total_gross,net_total_cents=v_total_net,employer_cost_total_cents=v_total_cost where organization_id=p_organization_id and id=v_run;
 return v_run;
end $$;
revoke all on function public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb) from public,anon;
grant execute on function public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb) to authenticated;

create or replace function public.elitext_review_payroll_run(p_organization_id uuid,p_run_id uuid,p_expected_version bigint)
returns public.elitext_payroll_runs language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.elitext_payroll_runs;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.prepare') then raise exception 'Permission denied: payroll.prepare' using errcode='42501';end if;
 update public.elitext_payroll_runs set status='Reviewed',reviewed_by=auth.uid(),reviewed_at=now(),version=version+1
 where organization_id=p_organization_id and id=p_run_id and status='Prepared' and version=p_expected_version returning * into v;
 if not found then raise exception 'Payroll run changed or is not ready for review';end if;return v;
end $$;
revoke all on function public.elitext_review_payroll_run(uuid,uuid,bigint) from public,anon;
grant execute on function public.elitext_review_payroll_run(uuid,uuid,bigint) to authenticated;

create or replace function public.elitext_approve_payroll_run(p_organization_id uuid,p_run_id uuid,p_expected_version bigint,p_decision text,p_note text)
returns public.elitext_payroll_runs language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.elitext_payroll_runs;v_level integer;v_count integer;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.approve') then raise exception 'Permission denied: payroll.approve' using errcode='42501';end if;
 select * into v from public.elitext_payroll_runs where organization_id=p_organization_id and id=p_run_id for update;
 if not found or v.status<>'Reviewed' or v.version<>p_expected_version then raise exception 'Payroll run changed or is not awaiting approval';end if;
 if p_decision not in ('Approved','Rejected') then raise exception 'Invalid payroll decision';end if;
 v_level:=coalesce((select max(level)+1 from public.elitext_payroll_approvals where organization_id=p_organization_id and run_id=p_run_id),1);
 if v_level>v.required_approvals then raise exception 'All approval levels are already complete';end if;
 if exists(select 1 from public.elitext_payroll_approvals where organization_id=p_organization_id and run_id=p_run_id and decided_by=auth.uid()) then raise exception 'A different authorised user must complete the next approval level';end if;
 insert into public.elitext_payroll_approvals(organization_id,run_id,level,decision,note,decided_by) values(p_organization_id,p_run_id,v_level,p_decision,nullif(trim(p_note),''),auth.uid());
 if p_decision='Rejected' then
  update public.elitext_payroll_runs set status='Cancelled',version=version+1 where organization_id=p_organization_id and id=p_run_id returning * into v;
 else
  select count(*) into v_count from public.elitext_payroll_approvals where organization_id=p_organization_id and run_id=p_run_id and decision='Approved';
  if v_count>=v.required_approvals then update public.elitext_payroll_runs set status='Approved',approved_by=auth.uid(),approved_at=now(),version=version+1 where organization_id=p_organization_id and id=p_run_id returning * into v;
  else update public.elitext_payroll_runs set version=version+1 where organization_id=p_organization_id and id=p_run_id returning * into v;end if;
 end if;
 return v;
end $$;
revoke all on function public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text) from public,anon;
grant execute on function public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text) to authenticated;

create or replace function public.elitext_mark_payroll_slip_paid(p_organization_id uuid,p_slip_id uuid,p_reference text)
returns public.elitext_payroll_slips language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.elitext_payroll_slips;v_status text;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.pay') then raise exception 'Permission denied: payroll.pay' using errcode='42501';end if;
 update public.elitext_payroll_slips s set payment_status='Paid',paid_at=now(),paid_by=auth.uid(),payment_reference=trim(p_reference)
 from public.elitext_payroll_runs r where s.organization_id=p_organization_id and s.id=p_slip_id and r.organization_id=s.organization_id and r.id=s.run_id and r.status in ('Approved','Paid') and s.payment_status='Unpaid' and length(trim(coalesce(p_reference,''))) between 1 and 120 returning s.* into v;
 if not found then raise exception 'Payslip is not payable or has already been paid';end if;
 select case when not exists(select 1 from public.elitext_payroll_slips where organization_id=p_organization_id and run_id=v.run_id and payment_status<>'Paid') then 'Paid' else status end into v_status from public.elitext_payroll_runs where organization_id=p_organization_id and id=v.run_id;
 if v_status='Paid' then update public.elitext_payroll_runs set status='Paid',paid_at=now(),version=version+1 where organization_id=p_organization_id and id=v.run_id;end if;
 return v;
end $$;
revoke all on function public.elitext_mark_payroll_slip_paid(uuid,uuid,text) from public,anon;
grant execute on function public.elitext_mark_payroll_slip_paid(uuid,uuid,text) to authenticated;

create or replace function public.elitext_record_payroll_remittance(p_organization_id uuid,p_run_id uuid,p_type text,p_amount_cents bigint,p_paid_at date,p_reference text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;
begin
 if not public.elitext_has_permission(p_organization_id,'payroll.pay') then raise exception 'Permission denied: payroll.pay' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_payroll_runs where organization_id=p_organization_id and id=p_run_id and status in ('Approved','Paid')) then raise exception 'Payroll must be approved before recording remittances';end if;
 insert into public.elitext_payroll_remittances(organization_id,run_id,contribution_type,amount_cents,paid_at,reference,recorded_by)
 values(p_organization_id,p_run_id,p_type,p_amount_cents,p_paid_at,trim(p_reference),auth.uid()) returning id into v_id;
 return v_id;
end $$;
revoke all on function public.elitext_record_payroll_remittance(uuid,uuid,text,bigint,date,text) from public,anon;
grant execute on function public.elitext_record_payroll_remittance(uuid,uuid,text,bigint,date,text) to authenticated;
