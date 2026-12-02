-- V14.0 production workspace read access for desktop production/talent permissions.
grant select on public.elitext_writer_rates, public.elitext_tasks, public.elitext_task_comments, public.elitext_memberships, public.elitext_member_profiles to authenticated;

drop policy if exists elitext_writer_rates_desktop_read_v14 on public.elitext_writer_rates;
create policy elitext_writer_rates_desktop_read_v14 on public.elitext_writer_rates for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'writers.edit')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
 );

drop policy if exists elitext_tasks_production_read_v14 on public.elitext_tasks;
create policy elitext_tasks_production_read_v14 on public.elitext_tasks for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
 );

drop policy if exists elitext_tasks_production_insert_v14 on public.elitext_tasks;
create policy elitext_tasks_production_insert_v14 on public.elitext_tasks for insert to authenticated
 with check (created_by=auth.uid() and (public.elitext_has_permission(organization_id,'production.manage') or public.elitext_has_permission(organization_id,'talent.manage')));

drop policy if exists elitext_tasks_production_update_v14 on public.elitext_tasks;
create policy elitext_tasks_production_update_v14 on public.elitext_tasks for update to authenticated
 using (public.elitext_has_permission(organization_id,'production.manage') or public.elitext_has_permission(organization_id,'talent.manage'))
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'production.manage') or public.elitext_has_permission(organization_id,'talent.manage')));

drop policy if exists elitext_task_comments_production_insert_v14 on public.elitext_task_comments;
create policy elitext_task_comments_production_insert_v14 on public.elitext_task_comments for insert to authenticated
 with check (by_user=auth.uid() and (
  public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or exists(select 1 from public.elitext_tasks t where t.organization_id=organization_id and t.id=task_id and (t.assignee_id=auth.uid() or t.created_by=auth.uid()))
 ));

drop policy if exists elitext_memberships_production_read_v14 on public.elitext_memberships;
create policy elitext_memberships_production_read_v14 on public.elitext_memberships for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or public.elitext_has_permission(organization_id,'orders.assign')
 );
