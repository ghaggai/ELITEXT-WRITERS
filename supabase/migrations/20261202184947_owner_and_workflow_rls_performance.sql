create index if not exists ix_elitext_owner_profiles_org_employee on public.elitext_owner_profiles(organization_id,employee_id);
create index if not exists ix_elitext_owner_profiles_org_writer on public.elitext_owner_profiles(organization_id,writer_id);
create index if not exists ix_elitext_owner_profiles_user on public.elitext_owner_profiles(user_id);
create index if not exists ix_elitext_owner_distributions_org_journal on public.elitext_owner_distributions(organization_id,journal_id) where journal_id is not null;
create index if not exists ix_elitext_owner_distributions_org_owner on public.elitext_owner_distributions(organization_id,owner_user_id);
create index if not exists ix_elitext_owner_distributions_owner on public.elitext_owner_distributions(owner_user_id);
create index if not exists ix_elitext_owner_distributions_recorded_by on public.elitext_owner_distributions(recorded_by);
create index if not exists ix_elitext_order_workflows_assigned_by on public.elitext_order_workflows(assigned_by);
create index if not exists ix_elitext_order_workflow_events_actor on public.elitext_order_workflow_events(actor_user_id);

drop policy if exists elitext_owner_profiles_manage_v14 on public.elitext_owner_profiles;
create policy elitext_owner_profiles_insert_v14 on public.elitext_owner_profiles for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'owner.manage'));
create policy elitext_owner_profiles_update_v14 on public.elitext_owner_profiles for update to authenticated
 using(public.elitext_has_permission(organization_id,'owner.manage'))
 with check(public.elitext_has_permission(organization_id,'owner.manage'));
create policy elitext_owner_profiles_delete_v14 on public.elitext_owner_profiles for delete to authenticated
 using(public.elitext_has_permission(organization_id,'owner.manage'));

drop policy if exists elitext_owner_distributions_insert_v14 on public.elitext_owner_distributions;
create policy elitext_owner_distributions_insert_v14 on public.elitext_owner_distributions for insert to authenticated
 with check(recorded_by=(select auth.uid()) and public.elitext_has_permission(organization_id,'owner.manage'));

drop policy if exists "members read permitted order workflows" on public.elitext_order_workflows;
create policy "members read permitted order workflows" on public.elitext_order_workflows for select to authenticated
 using (
  exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_order_workflows.organization_id and m.user_id=(select auth.uid()) and m.active and m.role in ('owner','admin'))
  or assigned_to=(select auth.uid())
  or public.elitext_has_permission(organization_id,'orders.view_all')
 );

drop policy if exists "members read permitted workflow events" on public.elitext_order_workflow_events;
create policy "members read permitted workflow events" on public.elitext_order_workflow_events for select to authenticated
 using (
  exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_order_workflow_events.organization_id and m.user_id=(select auth.uid()) and m.active and m.role in ('owner','admin'))
  or exists(select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_workflow_events.organization_id and w.order_id=elitext_order_workflow_events.order_id and w.assigned_to=(select auth.uid()))
  or public.elitext_has_permission(organization_id,'orders.view_all')
 );
