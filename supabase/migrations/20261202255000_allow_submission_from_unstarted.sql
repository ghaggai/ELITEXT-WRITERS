create or replace function public.elitext_submit_order_work(
 p_organization_id uuid,p_order_id uuid,p_pages_submitted numeric,p_writer_notes text,
 p_expected_order_version bigint,p_expected_workflow_version bigint
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_order public.elitext_orders; v_workflow public.elitext_order_workflows; v_old_stage text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 select * into v_order from public.elitext_orders where organization_id=p_organization_id and id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 select * into v_workflow from public.elitext_order_workflows where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then raise exception 'Order workflow not found'; end if;
 if v_workflow.assigned_to is distinct from auth.uid() and not public.elitext_has_permission(p_organization_id,'orders.update_stage') then
  raise exception 'Only the assigned writer or an order manager may submit work' using errcode='42501';
 end if;
 if v_order.version<>p_expected_order_version or v_workflow.version<>p_expected_workflow_version then
  raise exception 'Order changed on another device. Refresh before submitting.';
 end if;
 v_old_stage:=v_workflow.production_stage;
 if v_old_stage not in ('Not Started','Drafting','Editing','Revision') then raise exception 'This order is not at a stage that accepts a submission'; end if;
 if p_pages_submitted is null or p_pages_submitted<=0 or p_pages_submitted>v_order.pages then
  raise exception 'Submitted pages must be positive and cannot exceed the ordered page count';
 end if;
 update public.elitext_orders set pages_submitted=p_pages_submitted,writer_notes=nullif(trim(coalesce(p_writer_notes,'')), ''),
  submitted_at=now(),status='Submitted',updated_by=auth.uid()
 where organization_id=p_organization_id and id=p_order_id returning * into v_order;
 update public.elitext_order_workflows set production_stage='Quality Review',version=version+1,updated_at=now()
 where organization_id=p_organization_id and order_id=p_order_id returning * into v_workflow;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,'work_submitted',v_old_stage,'Quality Review',v_workflow.version,auth.uid());
 insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id)
 values(p_organization_id,p_order_id,'work_submitted','Submitted '||p_pages_submitted||' pages. '||coalesce(nullif(trim(p_writer_notes),''),''),auth.uid());
 return jsonb_build_object('order',to_jsonb(v_order),'workflow',to_jsonb(v_workflow));
end;
$$;
