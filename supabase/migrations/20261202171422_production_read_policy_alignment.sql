drop policy if exists elitext_writers_select_v14 on public.elitext_writers;
create policy elitext_writers_select_v14 on public.elitext_writers for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'writers.view')
  or public.elitext_has_permission(organization_id,'writers.manage')
  or public.elitext_has_permission(organization_id,'writers.rates')
  or user_id=auth.uid()
 );
drop policy if exists elitext_writer_earnings_select_v14 on public.elitext_writer_earnings;
create policy elitext_writer_earnings_select_v14 on public.elitext_writer_earnings for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'writer_earnings.view')
  or public.elitext_has_permission(organization_id,'writer_earnings.manage')
  or public.elitext_has_permission(organization_id,'writer_earnings.approve')
  or public.elitext_has_permission(organization_id,'writer_earnings.pay')
  or exists(select 1 from public.elitext_writers w where w.organization_id=elitext_writer_earnings.organization_id
   and w.id=elitext_writer_earnings.writer_id and w.user_id=auth.uid())
 );
drop policy if exists elitext_writer_earning_approvals_select_v14 on public.elitext_writer_earning_approvals;
create policy elitext_writer_earning_approvals_select_v14 on public.elitext_writer_earning_approvals for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'writer_earnings.view')
  or public.elitext_has_permission(organization_id,'writer_earnings.manage')
  or public.elitext_has_permission(organization_id,'writer_earnings.approve')
  or public.elitext_has_permission(organization_id,'writer_earnings.pay')
  or by_user=auth.uid()
 );
drop policy if exists elitext_tasks_select_v14 on public.elitext_tasks;
create policy elitext_tasks_select_v14 on public.elitext_tasks for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'tasks.view_all')
  or public.elitext_has_permission(organization_id,'tasks.manage')
  or assignee_id=auth.uid()
  or created_by=auth.uid()
 );
