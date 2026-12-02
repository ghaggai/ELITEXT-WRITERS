drop policy if exists elitext_order_activity_insert_v14 on public.elitext_order_activity;
create policy elitext_order_activity_insert_v14 on public.elitext_order_activity for insert to authenticated
 with check (
  actor_id=auth.uid() and (
   (event_type='comment' and (
    public.elitext_has_permission(organization_id,'orders.view')
    or exists(select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_activity.organization_id and w.order_id=elitext_order_activity.order_id and w.assigned_to=auth.uid())
   ))
   or (event_type='assignment_changed' and public.elitext_has_permission(organization_id,'orders.assign'))
   or (event_type='stage_changed' and public.elitext_has_permission(organization_id,'orders.update_stage'))
  )
 );

create or replace function public.elitext_record_order_activity(
 p_organization_id uuid,p_order_id uuid,p_detail text,p_occurred_at timestamptz
) returns public.elitext_order_activity
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_activity public.elitext_order_activity; v_assigned boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 select exists(select 1 from public.elitext_order_workflows w where w.organization_id=p_organization_id and w.order_id=p_order_id and w.assigned_to=auth.uid()) into v_assigned;
 if not v_assigned and not public.elitext_has_permission(p_organization_id,'orders.view') then
  raise exception 'Permission denied: order activity' using errcode='42501';
 end if;
 if nullif(trim(coalesce(p_detail,'')),'') is null then raise exception 'Activity detail is required'; end if;
 insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id,occurred_at)
 values(p_organization_id,p_order_id,'comment',left(trim(p_detail),4000),auth.uid(),coalesce(p_occurred_at,now()))
 returning * into v_activity;
 return v_activity;
end;
$$;
