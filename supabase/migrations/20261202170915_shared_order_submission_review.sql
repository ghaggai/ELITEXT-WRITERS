-- V14.0 production submissions, review decisions and shared order activity.
alter table public.elitext_orders
 add column if not exists pages_submitted numeric(12,2),
 add column if not exists pages_approved numeric(12,2),
 add column if not exists writer_notes text,
 add column if not exists submitted_at timestamptz,
 add column if not exists reviewed_at timestamptz,
 add column if not exists reviewed_by uuid references auth.users(id);

create table if not exists public.elitext_order_activity (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 order_id uuid not null,
 event_type text not null check(event_type in ('work_submitted','work_approved','revision_requested','stage_changed','assignment_changed','comment')),
 detail text,
 actor_id uuid not null references auth.users(id),
 occurred_at timestamptz not null default now(),
 foreign key (organization_id,order_id)
  references public.elitext_orders(organization_id,id) on delete cascade
);
create index if not exists ix_elitext_order_activity_order
 on public.elitext_order_activity(organization_id,order_id,occurred_at desc,id);

alter table public.elitext_order_activity enable row level security;
drop policy if exists elitext_order_activity_select_v14 on public.elitext_order_activity;
create policy elitext_order_activity_select_v14 on public.elitext_order_activity for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.view_all')
  or exists(select 1 from public.elitext_order_workflows w
   where w.organization_id=elitext_order_activity.organization_id
    and w.order_id=elitext_order_activity.order_id and w.assigned_to=auth.uid())
 );
revoke all on public.elitext_order_activity from anon,authenticated;
grant select on public.elitext_order_activity to authenticated;

-- Staff can read the operational order header when their permission or assignment permits it.
drop policy if exists elitext_orders_operational_select_v14 on public.elitext_orders;
create policy elitext_orders_operational_select_v14 on public.elitext_orders for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.view_all')
  or exists(select 1 from public.elitext_order_workflows w
   where w.organization_id=elitext_orders.organization_id
    and w.order_id=elitext_orders.id and w.assigned_to=auth.uid())
 );

create or replace function public.elitext_submit_order_work(
 p_organization_id uuid,p_order_id uuid,p_pages_submitted numeric,p_writer_notes text,
 p_expected_order_version bigint,p_expected_workflow_version bigint
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_order public.elitext_orders; v_workflow public.elitext_order_workflows;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 select * into v_order from public.elitext_orders where organization_id=p_organization_id and id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 select * into v_workflow from public.elitext_order_workflows where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then raise exception 'Order workflow not found'; end if;
 if v_workflow.assigned_to<>auth.uid() and not public.elitext_has_permission(p_organization_id,'orders.update_stage') then
  raise exception 'Only the assigned writer or an order manager may submit work' using errcode='42501';
 end if;
 if v_order.version<>p_expected_order_version or v_workflow.version<>p_expected_workflow_version then
  raise exception 'Order changed on another device. Refresh before submitting.';
 end if;
 if v_workflow.production_stage not in ('Drafting','Editing','Revision') then
  raise exception 'This order is not at a stage that accepts a submission';
 end if;
 if p_pages_submitted is null or p_pages_submitted<=0 or p_pages_submitted>v_order.pages then
  raise exception 'Submitted pages must be positive and cannot exceed the ordered page count';
 end if;
 update public.elitext_orders set pages_submitted=p_pages_submitted,writer_notes=nullif(trim(coalesce(p_writer_notes,'')), ''),
  submitted_at=now(),status='Submitted',updated_by=auth.uid()
 where organization_id=p_organization_id and id=p_order_id returning * into v_order;
 update public.elitext_order_workflows set production_stage='Quality Review',version=version+1,updated_at=now()
 where organization_id=p_organization_id and order_id=p_order_id returning * into v_workflow;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,'work_submitted',v_workflow.paused_from_stage,'Quality Review',v_workflow.version,auth.uid());
 insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id)
 values(p_organization_id,p_order_id,'work_submitted','Submitted '||p_pages_submitted||' pages. '||coalesce(nullif(trim(p_writer_notes),''),''),auth.uid());
 return jsonb_build_object('order',to_jsonb(v_order),'workflow',to_jsonb(v_workflow));
end;
$$;

create or replace function public.elitext_review_order_work(
 p_organization_id uuid,p_order_id uuid,p_decision text,p_pages_approved numeric,p_note text,
 p_expected_order_version bigint,p_expected_workflow_version bigint
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_order public.elitext_orders; v_workflow public.elitext_order_workflows; v_stage text; v_event text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not public.elitext_has_permission(p_organization_id,'orders.review')
    and not public.elitext_has_permission(p_organization_id,'orders.update_stage') then
  raise exception 'Permission denied: orders.review' using errcode='42501';
 end if;
 if p_decision not in ('Approved','Revision') then raise exception 'Decision must be Approved or Revision'; end if;
 select * into v_order from public.elitext_orders where organization_id=p_organization_id and id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 select * into v_workflow from public.elitext_order_workflows where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then raise exception 'Order workflow not found'; end if;
 if v_order.version<>p_expected_order_version or v_workflow.version<>p_expected_workflow_version then
  raise exception 'Order changed on another device. Refresh before reviewing.';
 end if;
 if v_workflow.production_stage<>'Quality Review' then raise exception 'Only submitted work can be reviewed'; end if;
 if p_pages_approved is null or p_pages_approved<0 or p_pages_approved>coalesce(v_order.pages_submitted,0) then
  raise exception 'Approved pages cannot exceed submitted pages';
 end if;
 v_stage:=case when p_decision='Approved' then 'Ready for Delivery' else 'Revision' end;
 v_event:=case when p_decision='Approved' then 'work_approved' else 'revision_requested' end;
 update public.elitext_orders set pages_approved=p_pages_approved,writer_notes=coalesce(nullif(trim(p_note),''),writer_notes),
  reviewed_at=now(),reviewed_by=auth.uid(),status=p_decision,updated_by=auth.uid()
 where organization_id=p_organization_id and id=p_order_id returning * into v_order;
 update public.elitext_order_workflows set production_stage=v_stage,version=version+1,updated_at=now()
 where organization_id=p_organization_id and order_id=p_order_id returning * into v_workflow;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,v_event,'Quality Review',v_stage,v_workflow.version,auth.uid());
 insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id)
 values(p_organization_id,p_order_id,v_event,coalesce(nullif(trim(p_note),''),p_decision)||' · '||p_pages_approved||' pages approved',auth.uid());
 return jsonb_build_object('order',to_jsonb(v_order),'workflow',to_jsonb(v_workflow));
end;
$$;
revoke all on function public.elitext_submit_order_work(uuid,uuid,numeric,text,bigint,bigint) from public,anon;
revoke all on function public.elitext_review_order_work(uuid,uuid,text,numeric,text,bigint,bigint) from public,anon;
grant execute on function public.elitext_submit_order_work(uuid,uuid,numeric,text,bigint,bigint) to authenticated;
grant execute on function public.elitext_review_order_work(uuid,uuid,text,numeric,text,bigint,bigint) to authenticated;
