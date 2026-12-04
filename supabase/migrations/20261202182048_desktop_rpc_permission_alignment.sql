-- V14.0: align production and writer-earning RPC permission checks with desktop roles.

create or replace function public.elitext_assign_order(
 p_organization_id uuid,p_order_id uuid,p_assigned_to uuid,p_expected_version bigint
) returns public.elitext_order_workflows
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_old public.elitext_order_workflows;v_new public.elitext_order_workflows;
begin
 if not public.elitext_has_permission(p_organization_id,'orders.assign') then
  raise exception 'Permission denied: orders.assign' using errcode='42501';
 end if;
 if not exists(select 1 from public.elitext_orders o where o.organization_id=p_organization_id and o.id=p_order_id and o.deleted_at is null) then
  raise exception 'Order not found';
 end if;
 if p_assigned_to is not null and not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=p_assigned_to and m.active) then
  raise exception 'Assignee must be an active member of this organisation';
 end if;
 select * into v_old from public.elitext_order_workflows where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then
  if p_expected_version is distinct from 0 then raise exception 'Workflow changed. Refresh before assigning.'; end if;
  insert into public.elitext_order_workflows(organization_id,order_id,assigned_to,assigned_by)
   values(p_organization_id,p_order_id,p_assigned_to,auth.uid()) returning * into v_new;
 else
  if p_expected_version is null or v_old.version<>p_expected_version then raise exception 'Workflow changed on another device. Refresh before assigning.'; end if;
  update public.elitext_order_workflows set assigned_to=p_assigned_to,assigned_by=auth.uid(),version=version+1,updated_at=now()
   where organization_id=p_organization_id and order_id=p_order_id returning * into v_new;
 end if;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,case when p_assigned_to is null then 'unassigned' else 'assigned' end,v_old.assigned_to::text,p_assigned_to::text,v_new.version,auth.uid());
 return v_new;
end $$;

create or replace function public.elitext_decide_writer_earning(
 p_organization_id uuid,p_earning_id uuid,p_decision text,p_note text,p_expected_version bigint
) returns public.elitext_writer_earnings
language plpgsql set search_path=public,pg_temp as $$
declare v_old public.elitext_writer_earnings;v_new public.elitext_writer_earnings;v_level smallint;
begin
 if p_decision not in ('Approved','Rejected') then raise exception 'Decision must be Approved or Rejected';end if;
 if not (
  public.elitext_has_permission(p_organization_id,'writer_earnings.approve')
  or public.elitext_has_permission(p_organization_id,'earnings.approve')
  or public.elitext_has_permission(p_organization_id,'earnings.approve_final')
 ) then raise exception 'Permission denied: earnings.approve' using errcode='42501';end if;
 select * into v_old from public.elitext_writer_earnings where organization_id=p_organization_id and id=p_earning_id for update;
 if not found then raise exception 'Writer earning not found';end if;
 if p_expected_version is null or v_old.version<>p_expected_version then raise exception 'Writer earning changed on another device. Refresh before deciding.';end if;
 if v_old.status<>'Pending approval' then raise exception 'Only pending writer earnings can be decided';end if;
 if p_decision='Rejected' then
  update public.elitext_writer_earnings set status='Rejected',reject_reason=nullif(trim(coalesce(p_note,'')),''),decided_by=auth.uid(),decided_at=now(),updated_by=auth.uid(),updated_at=now()
   where organization_id=p_organization_id and id=p_earning_id returning * into v_new;
  v_level:=greatest(1,v_old.current_level+1);
 else
  v_level:=v_old.current_level+1;
  if v_level>v_old.required_levels then raise exception 'All approval levels have already been completed';end if;
  insert into public.elitext_writer_earning_approvals(organization_id,earning_id,level,decision,by_user,note)
   values(p_organization_id,p_earning_id,v_level,'Approved',auth.uid(),nullif(trim(coalesce(p_note,'')),''));
  update public.elitext_writer_earnings set current_level=v_level,status=case when v_level>=required_levels then 'Approved' else 'Pending approval' end,
   decided_by=case when v_level>=required_levels then auth.uid() else decided_by end,
   decided_at=case when v_level>=required_levels then now() else decided_at end,updated_by=auth.uid(),updated_at=now()
   where organization_id=p_organization_id and id=p_earning_id returning * into v_new;
 end if;
 if p_decision='Rejected' then
  insert into public.elitext_writer_earning_approvals(organization_id,earning_id,level,decision,by_user,note)
   values(p_organization_id,p_earning_id,v_level,'Rejected',auth.uid(),nullif(trim(coalesce(p_note,'')),''));
 end if;
 return v_new;
end $$;

create or replace function public.elitext_record_order_activity(
 p_organization_id uuid,p_order_id uuid,p_detail text,p_occurred_at timestamptz
) returns public.elitext_order_activity
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_activity public.elitext_order_activity;v_assigned boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 select exists(select 1 from public.elitext_order_workflows w where w.organization_id=p_organization_id and w.order_id=p_order_id and w.assigned_to=auth.uid()) into v_assigned;
 if not v_assigned and not (
  public.elitext_has_permission(p_organization_id,'orders.view')
  or public.elitext_has_permission(p_organization_id,'workflow.view')
  or public.elitext_has_permission(p_organization_id,'production.manage')
 ) then raise exception 'Permission denied: order activity' using errcode='42501';end if;
 if nullif(trim(coalesce(p_detail,'')),'') is null then raise exception 'Activity detail is required';end if;
 insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id,occurred_at)
 values(p_organization_id,p_order_id,'comment',left(trim(p_detail),4000),auth.uid(),coalesce(p_occurred_at,now())) returning * into v_activity;
 return v_activity;
end $$;

drop policy if exists elitext_order_activity_insert_desktop_v14 on public.elitext_order_activity;
create policy elitext_order_activity_insert_desktop_v14 on public.elitext_order_activity for insert to authenticated
 with check (actor_id=auth.uid() and event_type='comment' and (
  public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or exists(select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_activity.organization_id and w.order_id=elitext_order_activity.order_id and w.assigned_to=auth.uid())
 ));
