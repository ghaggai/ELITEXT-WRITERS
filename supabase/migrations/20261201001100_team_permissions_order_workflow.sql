-- V14.0 team permissions and order production workflow.
-- Order instructions, writer compensation, invoices and payroll remain outside this schema.
create table if not exists public.elitext_member_permissions (
  organization_id uuid not null,
  user_id uuid not null,
  permission text not null check (permission in (
    'orders.view_all','orders.assign','orders.update_stage'
  )),
  allowed boolean not null default true,
  granted_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (organization_id,user_id,permission),
  foreign key (organization_id,user_id)
    references public.elitext_memberships(organization_id,user_id) on delete cascade
);
alter table public.elitext_member_permissions enable row level security;
drop policy if exists "members read own permissions" on public.elitext_member_permissions;
create policy "members read own permissions" on public.elitext_member_permissions
 for select to authenticated using (
  user_id=auth.uid() or exists (
   select 1 from public.elitext_memberships m
   where m.organization_id=elitext_member_permissions.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
  )
);
drop policy if exists "admins manage member permissions" on public.elitext_member_permissions;
create policy "admins manage member permissions" on public.elitext_member_permissions
 for all to authenticated using (exists (
  select 1 from public.elitext_memberships m
  where m.organization_id=elitext_member_permissions.organization_id
   and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
 )) with check (granted_by=auth.uid() and exists (
  select 1 from public.elitext_memberships m
  where m.organization_id=elitext_member_permissions.organization_id
   and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
 ));
revoke all on public.elitext_member_permissions from anon,authenticated;
grant select,insert,update,delete on public.elitext_member_permissions to authenticated;

create or replace function public.elitext_has_permission(p_org uuid,p_permission text)
returns boolean language sql stable security definer
set search_path=public,pg_temp
as $$
 select exists (
  select 1 from public.elitext_memberships m
  where m.organization_id=p_org and m.user_id=auth.uid() and m.active
   and (m.role in ('owner','admin') or exists (
    select 1 from public.elitext_member_permissions p
    where p.organization_id=m.organization_id and p.user_id=m.user_id
     and p.permission=p_permission and p.allowed
   ))
 );
$$;
revoke all on function public.elitext_has_permission(uuid,text) from public,anon;
grant execute on function public.elitext_has_permission(uuid,text) to authenticated;
create or replace function public.elitext_is_org_admin(p_org uuid)
returns boolean language sql stable security definer
set search_path=public,pg_temp
as $$
 select exists(select 1 from public.elitext_memberships m
  where m.organization_id=p_org and m.user_id=auth.uid()
   and m.active and m.role in ('owner','admin'));
$$;
revoke all on function public.elitext_is_org_admin(uuid) from public,anon;
grant execute on function public.elitext_is_org_admin(uuid) to authenticated;

drop policy if exists "admins read organisation memberships" on public.elitext_memberships;
drop policy if exists "admins and order assigners read organisation memberships" on public.elitext_memberships;
create policy "admins and order assigners read organisation memberships" on public.elitext_memberships
 for select to authenticated using (
  user_id=auth.uid()
  or public.elitext_is_org_admin(organization_id)
  or public.elitext_has_permission(organization_id,'orders.assign')
);

create table if not exists public.elitext_order_workflows (
 organization_id uuid not null,
 order_id uuid not null,
 assigned_to uuid,
 assigned_by uuid references auth.users(id),
 production_stage text not null default 'Not Started'
  check (production_stage in ('Not Started','Drafting','Editing','Quality Review','Revision','Ready for Delivery','Delivered','Paused')),
 paused_from_stage text check (paused_from_stage in ('Not Started','Drafting','Editing','Quality Review','Revision','Ready for Delivery')),
 version bigint not null default 1 check(version>0),
 updated_at timestamptz not null default now(),
 primary key (organization_id,order_id),
 foreign key (organization_id,order_id)
  references public.elitext_orders(organization_id,id) on delete cascade,
 foreign key (organization_id,assigned_to)
  references public.elitext_memberships(organization_id,user_id)
);
alter table public.elitext_order_workflows add column if not exists paused_from_stage text;
create index if not exists ix_elitext_order_workflows_assignee
 on public.elitext_order_workflows(organization_id,assigned_to,updated_at desc);
-- Staff see only orders assigned to them unless explicitly granted orders.view_all.
drop policy if exists elitext_orders_staff_select on public.elitext_orders;
create policy elitext_orders_staff_select on public.elitext_orders for select to authenticated
 using (
  exists(select 1 from public.elitext_order_workflows w
   where w.organization_id=elitext_orders.organization_id
    and w.order_id=elitext_orders.id and w.assigned_to=auth.uid())
  or public.elitext_has_permission(organization_id,'orders.view_all')
);

alter table public.elitext_order_workflows enable row level security;
drop policy if exists "members read permitted order workflows" on public.elitext_order_workflows;
create policy "members read permitted order workflows" on public.elitext_order_workflows
 for select to authenticated using (
  exists(select 1 from public.elitext_memberships m
   where m.organization_id=elitext_order_workflows.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin'))
  or assigned_to=auth.uid()
  or public.elitext_has_permission(organization_id,'orders.view_all')
);
revoke all on public.elitext_order_workflows from anon,authenticated;
grant select on public.elitext_order_workflows to authenticated;

create table if not exists public.elitext_order_workflow_events (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 order_id uuid not null,
 event_type text not null check(event_type in ('assigned','unassigned','stage_changed')),
 from_value text,
 to_value text,
 workflow_version bigint not null check(workflow_version>0),
 actor_user_id uuid references auth.users(id) on delete set null,
 occurred_at timestamptz not null default now(),
 foreign key (organization_id,order_id)
  references public.elitext_orders(organization_id,id) on delete cascade
);
create index if not exists ix_elitext_order_workflow_events
 on public.elitext_order_workflow_events(organization_id,order_id,occurred_at desc);
alter table public.elitext_order_workflow_events enable row level security;
drop policy if exists "members read permitted workflow events" on public.elitext_order_workflow_events;
create policy "members read permitted workflow events" on public.elitext_order_workflow_events
 for select to authenticated using (
  exists(select 1 from public.elitext_memberships m
   where m.organization_id=elitext_order_workflow_events.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin'))
  or exists(select 1 from public.elitext_order_workflows w
   where w.organization_id=elitext_order_workflow_events.organization_id
    and w.order_id=elitext_order_workflow_events.order_id and w.assigned_to=auth.uid())
  or public.elitext_has_permission(organization_id,'orders.view_all')
);
revoke all on public.elitext_order_workflow_events from anon,authenticated;
grant select on public.elitext_order_workflow_events to authenticated;

create or replace function public.elitext_assign_order(
 p_organization_id uuid,p_order_id uuid,p_assigned_to uuid,p_expected_version bigint
) returns public.elitext_order_workflows
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_old public.elitext_order_workflows; v_new public.elitext_order_workflows;
begin
 if not public.elitext_has_permission(p_organization_id,'orders.assign') then
  raise exception 'Permission denied: orders.assign' using errcode='42501';
 end if;
 if not exists(select 1 from public.elitext_orders o
  where o.organization_id=p_organization_id and o.id=p_order_id and o.deleted_at is null) then
  raise exception 'Order not found';
 end if;
 if p_assigned_to is not null and not exists(select 1 from public.elitext_memberships m
  where m.organization_id=p_organization_id and m.user_id=p_assigned_to and m.active) then
  raise exception 'Assignee must be an active member of this organisation';
 end if;
 select * into v_old from public.elitext_order_workflows
  where organization_id=p_organization_id and order_id=p_order_id for update;
 if not public.elitext_has_permission(p_organization_id,'orders.view_all')
  and v_old.assigned_to is distinct from auth.uid() then
  raise exception 'You may only assign orders already assigned to you' using errcode='42501';
 end if;
 if not found then
  if p_expected_version is distinct from 0 then raise exception 'Workflow changed. Refresh before assigning.'; end if;
  insert into public.elitext_order_workflows(organization_id,order_id,assigned_to,assigned_by)
   values(p_organization_id,p_order_id,p_assigned_to,auth.uid()) returning * into v_new;
 else
  if p_expected_version is null or v_old.version<>p_expected_version then raise exception 'Workflow changed on another device. Refresh before assigning.'; end if;
  update public.elitext_order_workflows set assigned_to=p_assigned_to,assigned_by=auth.uid(),
   version=version+1,updated_at=now()
   where organization_id=p_organization_id and order_id=p_order_id returning * into v_new;
 end if;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,case when p_assigned_to is null then 'unassigned' else 'assigned' end,
  v_old.assigned_to::text,p_assigned_to::text,v_new.version,auth.uid());
 return v_new;
end;
$$;
revoke all on function public.elitext_assign_order(uuid,uuid,uuid,bigint) from public,anon;
grant execute on function public.elitext_assign_order(uuid,uuid,uuid,bigint) to authenticated;

create or replace function public.elitext_update_order_stage(
 p_organization_id uuid,p_order_id uuid,p_stage text,p_expected_version bigint
) returns public.elitext_order_workflows
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_old public.elitext_order_workflows; v_new public.elitext_order_workflows;
begin
 if p_stage is null or p_stage not in ('Not Started','Drafting','Editing','Quality Review','Revision','Ready for Delivery','Delivered','Paused') then
  raise exception 'Invalid production stage';
 end if;
 if not public.elitext_has_permission(p_organization_id,'orders.update_stage') then
  raise exception 'Permission denied: orders.update_stage' using errcode='42501';
 end if;
 select * into v_old from public.elitext_order_workflows
  where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then raise exception 'Order has not been assigned to a production workflow'; end if;
 if p_expected_version is null or v_old.version<>p_expected_version then raise exception 'Workflow changed on another device. Refresh before updating.'; end if;
 if not (public.elitext_has_permission(p_organization_id,'orders.view_all') or v_old.assigned_to=auth.uid()) then
  raise exception 'You may only update production stages for orders assigned to you' using errcode='42501';
 end if;
 if v_old.production_stage='Delivered' then raise exception 'Delivered orders cannot be moved back into production'; end if;
 if p_stage=v_old.production_stage then raise exception 'The order is already at this production stage'; end if;
 if v_old.production_stage='Paused' then
  if p_stage is distinct from v_old.paused_from_stage then
   raise exception 'Resume a paused order at its previous production stage';
  end if;
 elsif p_stage='Paused' then
  if v_old.production_stage='Delivered' then raise exception 'Delivered orders cannot be paused'; end if;
 elsif p_stage<>v_old.production_stage then
  if not (
   (v_old.production_stage='Not Started' and p_stage='Drafting') or
   (v_old.production_stage='Drafting' and p_stage='Editing') or
   (v_old.production_stage='Editing' and p_stage in ('Quality Review','Revision')) or
   (v_old.production_stage='Quality Review' and p_stage in ('Revision','Ready for Delivery')) or
   (v_old.production_stage='Revision' and p_stage in ('Editing','Quality Review')) or
   (v_old.production_stage='Ready for Delivery' and p_stage='Delivered')
  ) then raise exception 'Invalid production-stage transition'; end if;
 end if;
 update public.elitext_order_workflows set
  paused_from_stage=case when p_stage='Paused' then v_old.production_stage when v_old.production_stage='Paused' then null else paused_from_stage end,
  production_stage=p_stage,version=version+1,updated_at=now()
  where organization_id=p_organization_id and order_id=p_order_id returning * into v_new;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,'stage_changed',v_old.production_stage,p_stage,v_new.version,auth.uid());
 return v_new;
end;
$$;
revoke all on function public.elitext_update_order_stage(uuid,uuid,text,bigint) from public,anon;
grant execute on function public.elitext_update_order_stage(uuid,uuid,text,bigint) to authenticated;
