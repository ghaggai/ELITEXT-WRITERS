drop policy if exists elitext_writer_earnings_insert_v14 on public.elitext_writer_earnings;
create policy elitext_writer_earnings_insert_v14 on public.elitext_writer_earnings for insert to authenticated
 with check (updated_by=auth.uid() and (
  public.elitext_has_permission(organization_id,'writer_earnings.manage')
  or public.elitext_has_permission(organization_id,'writer_earnings.approve')
 ));
