drop policy if exists elitext_orders_operational_select_v14 on public.elitext_orders;
create policy elitext_orders_operational_select_v14 on public.elitext_orders for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.view_all')
  or public.elitext_has_permission(organization_id,'orders.review')
  or public.elitext_has_permission(organization_id,'orders.update_stage')
  or exists(select 1 from public.elitext_order_workflows w where w.organization_id=elitext_orders.organization_id and w.order_id=elitext_orders.id and w.assigned_to=auth.uid())
 );
drop policy if exists elitext_order_activity_select_v14 on public.elitext_order_activity;
create policy elitext_order_activity_select_v14 on public.elitext_order_activity for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'orders.view')
  or public.elitext_has_permission(organization_id,'orders.view_all')
  or public.elitext_has_permission(organization_id,'orders.review')
  or public.elitext_has_permission(organization_id,'orders.update_stage')
  or exists(select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_activity.organization_id and w.order_id=elitext_order_activity.order_id and w.assigned_to=auth.uid())
 );
