-- V14.0: allow users with the dedicated pay permission to complete approved earnings.
drop policy if exists elitext_writer_earnings_update_v14 on public.elitext_writer_earnings;
create policy elitext_writer_earnings_update_v14 on public.elitext_writer_earnings for update to authenticated
 using (
  public.elitext_has_permission(organization_id,'writer_earnings.manage')
  or (status='Pending approval' and public.elitext_has_permission(organization_id,'writer_earnings.approve'))
  or (status='Approved' and public.elitext_has_permission(organization_id,'writer_earnings.pay'))
 )
 with check (updated_by=auth.uid() and (
  public.elitext_has_permission(organization_id,'writer_earnings.manage')
  or public.elitext_has_permission(organization_id,'writer_earnings.approve')
  or public.elitext_has_permission(organization_id,'writer_earnings.pay')
 ));
