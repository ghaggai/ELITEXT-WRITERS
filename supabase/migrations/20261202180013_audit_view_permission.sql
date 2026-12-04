-- V14.0 settings audit tab uses the dedicated audit.view permission.
drop policy if exists admin_audit_read_v14 on public.elitext_admin_audit_events;
create policy admin_audit_read_v14 on public.elitext_admin_audit_events
 for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'audit.view')
  or public.elitext_has_permission(organization_id,'finance.view')
  or public.elitext_has_permission(organization_id,'finance.manage')
  or public.elitext_has_permission(organization_id,'hr.view')
  or public.elitext_has_permission(organization_id,'hr.manage')
 );
grant select on public.elitext_admin_audit_events to authenticated;
