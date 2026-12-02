-- V14.0 analytics read access: grant report-specific reads without granting operational edit access.
grant select on public.elitext_orders, public.elitext_order_events, public.elitext_order_workflows, public.elitext_order_workflow_events, public.elitext_writers, public.elitext_tasks, public.elitext_task_comments, public.elitext_memberships, public.elitext_member_profiles to authenticated;

drop policy if exists elitext_orders_analytics_read_v14 on public.elitext_orders;
create policy elitext_orders_analytics_read_v14 on public.elitext_orders
 for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'analytics.writers')
  or public.elitext_has_permission(organization_id,'analytics.staff')
 );

drop policy if exists elitext_order_events_analytics_read_v14 on public.elitext_order_events;
create policy elitext_order_events_analytics_read_v14 on public.elitext_order_events
 for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'analytics.writers')
  or public.elitext_has_permission(organization_id,'analytics.staff')
 );

drop policy if exists elitext_order_workflows_analytics_read_v14 on public.elitext_order_workflows;
create policy elitext_order_workflows_analytics_read_v14 on public.elitext_order_workflows
 for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'analytics.writers')
  or public.elitext_has_permission(organization_id,'analytics.staff')
 );

drop policy if exists elitext_order_workflow_events_analytics_read_v14 on public.elitext_order_workflow_events;
create policy elitext_order_workflow_events_analytics_read_v14 on public.elitext_order_workflow_events
 for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'analytics.writers')
  or public.elitext_has_permission(organization_id,'analytics.staff')
 );

drop policy if exists elitext_writers_analytics_read_v14 on public.elitext_writers;
create policy elitext_writers_analytics_read_v14 on public.elitext_writers
 for select to authenticated
 using (public.elitext_has_permission(organization_id,'analytics.writers'));

drop policy if exists elitext_tasks_analytics_read_v14 on public.elitext_tasks;
create policy elitext_tasks_analytics_read_v14 on public.elitext_tasks
 for select to authenticated
 using (public.elitext_has_permission(organization_id,'analytics.staff'));

drop policy if exists elitext_task_comments_analytics_read_v14 on public.elitext_task_comments;
create policy elitext_task_comments_analytics_read_v14 on public.elitext_task_comments
 for select to authenticated
 using (public.elitext_has_permission(organization_id,'analytics.staff'));

drop policy if exists elitext_memberships_analytics_read_v14 on public.elitext_memberships;
create policy elitext_memberships_analytics_read_v14 on public.elitext_memberships
 for select to authenticated
 using (public.elitext_has_permission(organization_id,'analytics.staff'));

drop policy if exists elitext_member_profiles_analytics_read_v14 on public.elitext_member_profiles;
create policy elitext_member_profiles_analytics_read_v14 on public.elitext_member_profiles
 for select to authenticated
 using (public.elitext_has_permission(organization_id,'analytics.staff'));
