-- V14.0: desktop order/sales permissions can read the browser's supporting lookup and workflow rows.
create policy elitext_services_sales_lookup_v14 on public.elitext_services for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'sales.view')
  or public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.edit')
  or public.elitext_has_permission(organization_id,'orders.assign')
 );

drop policy if exists elitext_orders_desktop_read_v14 on public.elitext_orders;
create policy elitext_orders_desktop_read_v14 on public.elitext_orders for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or public.elitext_has_permission(organization_id,'orders.edit')
  or public.elitext_has_permission(organization_id,'orders.assign')
  or public.elitext_has_permission(organization_id,'orders.status')
  or public.elitext_has_permission(organization_id,'orders.deliver')
 );

drop policy if exists elitext_order_workflows_desktop_read_v14 on public.elitext_order_workflows;
create policy elitext_order_workflows_desktop_read_v14 on public.elitext_order_workflows for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or public.elitext_has_permission(organization_id,'orders.edit')
  or public.elitext_has_permission(organization_id,'orders.assign')
  or public.elitext_has_permission(organization_id,'orders.status')
  or public.elitext_has_permission(organization_id,'orders.review')
 );

drop policy if exists elitext_order_workflow_events_desktop_read_v14 on public.elitext_order_workflow_events;
create policy elitext_order_workflow_events_desktop_read_v14 on public.elitext_order_workflow_events for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'orders.edit')
  or public.elitext_has_permission(organization_id,'orders.assign')
  or public.elitext_has_permission(organization_id,'orders.status')
  or public.elitext_has_permission(organization_id,'orders.review')
 );

drop policy if exists elitext_order_events_desktop_read_v14 on public.elitext_order_events;
create policy elitext_order_events_desktop_read_v14 on public.elitext_order_events for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.edit')
  or public.elitext_has_permission(organization_id,'orders.assign')
 );

drop policy if exists elitext_order_activity_desktop_read_v14 on public.elitext_order_activity;
create policy elitext_order_activity_desktop_read_v14 on public.elitext_order_activity for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.edit')
  or public.elitext_has_permission(organization_id,'orders.assign')
  or public.elitext_has_permission(organization_id,'orders.status')
  or public.elitext_has_permission(organization_id,'orders.review')
 );
