alter table public.elitext_payroll_runs add column if not exists parameters_snapshot jsonb not null default '{}'::jsonb;
alter table public.elitext_payroll_runs add column if not exists parameters_version bigint not null default 1;
alter table public.elitext_payroll_runs add column if not exists parameters_effective_from date;

create or replace function public.elitext_bump_payroll_profile_version()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 new.version:=old.version+1;new.updated_at:=now();new.updated_by:=auth.uid();return new;
end $$;
drop trigger if exists elitext_bump_payroll_profile_version on public.elitext_payroll_tax_profiles;
create trigger elitext_bump_payroll_profile_version before update on public.elitext_payroll_tax_profiles
for each row execute function public.elitext_bump_payroll_profile_version();
create or replace function public.elitext_bump_payroll_parameters_version()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 new.version:=old.version+1;new.updated_at:=now();new.updated_by:=auth.uid();return new;
end $$;
drop trigger if exists elitext_bump_payroll_parameters_version on public.elitext_payroll_parameters;
create trigger elitext_bump_payroll_parameters_version before update on public.elitext_payroll_parameters
for each row execute function public.elitext_bump_payroll_parameters_version();

create or replace function public.elitext_guard_payroll_run_update()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_approval public.elitext_payroll_approvals;v_paid integer;
begin
 if new.organization_id<>old.organization_id or new.id<>old.id or new.period<>old.period or new.parameters_id<>old.parameters_id
  or new.parameters_snapshot<>old.parameters_snapshot or new.parameters_version<>old.parameters_version or new.parameters_effective_from is distinct from old.parameters_effective_from
  or new.required_approvals<>old.required_approvals or new.gross_total_cents<>old.gross_total_cents
  or new.net_total_cents<>old.net_total_cents or new.employer_cost_total_cents<>old.employer_cost_total_cents
  or new.prepared_by<>old.prepared_by or new.prepared_at<>old.prepared_at or new.created_at<>old.created_at then
  raise exception 'Payroll run identity, period, statutory snapshot and totals are immutable';
 end if;
 if old.status='Prepared' and new.status='Reviewed' then
  if not public.elitext_has_permission(old.organization_id,'payroll.prepare') or new.reviewed_by<>auth.uid() or new.reviewed_at is null or new.version<>old.version+1 then raise exception 'Invalid payroll review transition';end if;
 elsif old.status='Reviewed' and new.status='Reviewed' then
  select * into v_approval from public.elitext_payroll_approvals where organization_id=old.organization_id and run_id=old.id order by level desc limit 1;
  if not found or v_approval.decided_by<>auth.uid() or v_approval.decision<>'Approved' or new.version<>old.version+1
   or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at then raise exception 'Only a recorded approval may advance the approval version';end if;
 elsif old.status='Reviewed' and new.status in ('Approved','Cancelled') then
  select * into v_approval from public.elitext_payroll_approvals where organization_id=old.organization_id and run_id=old.id order by level desc limit 1;
  if not found or v_approval.decided_by<>auth.uid() or new.version<>old.version+1 then raise exception 'A valid approval decision is required';end if;
  if new.status='Approved' then
   if v_approval.decision<>'Approved' or new.approved_by<>auth.uid() or new.approved_at is null
    or (select count(*) from public.elitext_payroll_approvals where organization_id=old.organization_id and run_id=old.id and decision='Approved')<old.required_approvals then raise exception 'Required payroll approvals are incomplete';end if;
  elsif v_approval.decision<>'Rejected' then raise exception 'A rejection decision is required';end if;
 elsif old.status='Approved' and new.status='Paid' then
  select count(*) into v_paid from public.elitext_payroll_slips where organization_id=old.organization_id and run_id=old.id and payment_status<>'Paid';
  if v_paid<>0 or new.paid_at is null or new.version<>old.version+1 then raise exception 'All payslips must be paid before closing a payroll run';end if;
 else raise exception 'Invalid payroll run status transition';
 end if;
 return new;
end $$;
