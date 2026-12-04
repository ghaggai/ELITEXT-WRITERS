-- Payroll access boundaries, approval tiers and immutable run totals.
create policy payroll_employees_read on public.elitext_hr_employees for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_runs_read on public.elitext_payroll_runs;
create policy payroll_runs_read on public.elitext_payroll_runs for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_slips_read on public.elitext_payroll_slips;
create policy payroll_slips_read on public.elitext_payroll_slips for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_remittances_read on public.elitext_payroll_remittances;
create policy payroll_remittances_read on public.elitext_payroll_remittances for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_approvals_insert on public.elitext_payroll_approvals;
create policy payroll_approvals_insert on public.elitext_payroll_approvals for insert to authenticated
 with check((public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.approve_l1')) and decided_by=auth.uid());

revoke update on public.elitext_payroll_slips from authenticated;
grant update(payment_status,paid_at,paid_by,payment_reference) on public.elitext_payroll_slips to authenticated;
revoke update on public.elitext_payroll_runs from authenticated;
grant update(status,reviewed_by,reviewed_at,approved_by,approved_at,paid_at,version) on public.elitext_payroll_runs to authenticated;

create or replace function public.elitext_guard_payroll_run_update()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_approval public.elitext_payroll_approvals;v_paid integer;
begin
 if new.organization_id<>old.organization_id or new.id<>old.id or new.period<>old.period or new.parameters_id<>old.parameters_id
  or new.required_approvals<>old.required_approvals or new.gross_total_cents<>old.gross_total_cents
  or new.net_total_cents<>old.net_total_cents or new.employer_cost_total_cents<>old.employer_cost_total_cents
  or new.prepared_by<>old.prepared_by or new.prepared_at<>old.prepared_at or new.created_at<>old.created_at then
  raise exception 'Payroll run identity, period, statutory snapshot and totals are immutable';
 end if;
 if old.status='Prepared' and new.status='Reviewed' then
  if not public.elitext_has_permission(old.organization_id,'payroll.prepare') or new.reviewed_by<>auth.uid() or new.reviewed_at is null or new.version<>old.version+1 then
   raise exception 'Invalid payroll review transition';
  end if;
 elsif old.status='Reviewed' and new.status='Reviewed' then
  select * into v_approval from public.elitext_payroll_approvals where organization_id=old.organization_id and run_id=old.id order by level desc limit 1;
  if not found or v_approval.decided_by<>auth.uid() or v_approval.decision<>'Approved' or new.version<>old.version+1
   or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at then
   raise exception 'Only a recorded approval may advance the approval version';
  end if;
 elsif old.status='Reviewed' and new.status in ('Approved','Cancelled') then
  select * into v_approval from public.elitext_payroll_approvals where organization_id=old.organization_id and run_id=old.id order by level desc limit 1;
  if not found or v_approval.decided_by<>auth.uid() or new.version<>old.version+1 then raise exception 'A valid approval decision is required';end if;
  if new.status='Approved' then
   if v_approval.decision<>'Approved' or new.approved_by<>auth.uid() or new.approved_at is null
    or (select count(*) from public.elitext_payroll_approvals where organization_id=old.organization_id and run_id=old.id and decision='Approved')<old.required_approvals then
    raise exception 'Required payroll approvals are incomplete';
   end if;
  elsif v_approval.decision<>'Rejected' then raise exception 'A rejection decision is required';end if;
 elsif old.status='Approved' and new.status='Paid' then
  select count(*) into v_paid from public.elitext_payroll_slips where organization_id=old.organization_id and run_id=old.id and payment_status<>'Paid';
  if v_paid<>0 or new.paid_at is null or new.version<>old.version+1 then raise exception 'All payslips must be paid before closing a payroll run';end if;
 else
  raise exception 'Invalid payroll run status transition';
 end if;
 return new;
end $$;
drop trigger if exists elitext_guard_payroll_run_update on public.elitext_payroll_runs;
create trigger elitext_guard_payroll_run_update before update on public.elitext_payroll_runs
for each row execute function public.elitext_guard_payroll_run_update();
revoke all on function public.elitext_guard_payroll_run_update() from public,anon,authenticated;

create or replace function public.elitext_approve_payroll_run(p_organization_id uuid,p_run_id uuid,p_expected_version bigint,p_decision text,p_note text)
returns public.elitext_payroll_runs language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.elitext_payroll_runs;v_level integer;v_count integer;v_required_permission text;
begin
 select * into v from public.elitext_payroll_runs where organization_id=p_organization_id and id=p_run_id for update;
 if not found or v.status<>'Reviewed' or v.version<>p_expected_version then raise exception 'Payroll run changed or is not awaiting approval';end if;
 v_level:=coalesce((select max(level)+1 from public.elitext_payroll_approvals where organization_id=p_organization_id and run_id=p_run_id),1);
 v_required_permission:=case when v.required_approvals=2 and v_level=1 then 'payroll.approve_l1' else 'payroll.approve' end;
 if not public.elitext_has_permission(p_organization_id,v_required_permission) then raise exception 'Permission denied: %',v_required_permission using errcode='42501';end if;
 if p_decision not in ('Approved','Rejected') then raise exception 'Invalid payroll decision';end if;
 if v_level>v.required_approvals then raise exception 'All approval levels are already complete';end if;
 if exists(select 1 from public.elitext_payroll_approvals where organization_id=p_organization_id and run_id=p_run_id and decided_by=auth.uid()) then raise exception 'A different authorised user must complete the next approval level';end if;
 insert into public.elitext_payroll_approvals(organization_id,run_id,level,decision,note,decided_by) values(p_organization_id,p_run_id,v_level,p_decision,nullif(trim(p_note),''),auth.uid());
 if p_decision='Rejected' then update public.elitext_payroll_runs set status='Cancelled',version=version+1 where organization_id=p_organization_id and id=p_run_id returning * into v;
 else
  select count(*) into v_count from public.elitext_payroll_approvals where organization_id=p_organization_id and run_id=p_run_id and decision='Approved';
  if v_count>=v.required_approvals then update public.elitext_payroll_runs set status='Approved',approved_by=auth.uid(),approved_at=now(),version=version+1 where organization_id=p_organization_id and id=p_run_id returning * into v;
  else update public.elitext_payroll_runs set version=version+1 where organization_id=p_organization_id and id=p_run_id returning * into v;end if;
 end if;
 return v;
end $$;
revoke all on function public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text) from public,anon;
grant execute on function public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text) to authenticated;
