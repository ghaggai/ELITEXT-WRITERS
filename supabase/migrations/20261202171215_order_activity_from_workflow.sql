drop policy if exists elitext_order_activity_insert_v14 on public.elitext_order_activity;
create policy elitext_order_activity_insert_v14 on public.elitext_order_activity for insert to authenticated
 with check (
  actor_id=auth.uid() and (
   (event_type='assignment_changed' and public.elitext_has_permission(organization_id,'orders.assign'))
   or (event_type='stage_changed' and public.elitext_has_permission(organization_id,'orders.update_stage'))
  )
 );
grant insert on public.elitext_order_activity to authenticated;

create or replace function public.elitext_capture_order_workflow_activity()
returns trigger language plpgsql set search_path=public,pg_temp as $v14_activity$
begin
 if new.event_type in ('assigned','unassigned') then
  insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id,occurred_at)
  values(new.organization_id,new.order_id,'assignment_changed',
   coalesce(new.from_value,'Unassigned')||' → '||coalesce(new.to_value,'Unassigned'),new.actor_user_id,coalesce(new.occurred_at,now()));
 elsif new.event_type='stage_changed' then
  insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id,occurred_at)
  values(new.organization_id,new.order_id,'stage_changed',
   coalesce(new.from_value,'')||' → '||coalesce(new.to_value,''),new.actor_user_id,coalesce(new.occurred_at,now()));
 end if;
 return new;
end;
$v14_activity$;
drop trigger if exists elitext_order_workflow_activity_v14 on public.elitext_order_workflow_events;
create trigger elitext_order_workflow_activity_v14 after insert on public.elitext_order_workflow_events
 for each row execute function public.elitext_capture_order_workflow_activity();
revoke all on function public.elitext_capture_order_workflow_activity() from public,anon,authenticated;
