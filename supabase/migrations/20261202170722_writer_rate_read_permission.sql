drop policy if exists elitext_writer_rates_select_v14 on public.elitext_writer_rates;
create policy elitext_writer_rates_select_v14 on public.elitext_writer_rates for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'writers.view')
  or public.elitext_has_permission(organization_id,'writers.manage')
  or public.elitext_has_permission(organization_id,'writers.rates')
  or exists(select 1 from public.elitext_writers w where w.organization_id=elitext_writer_rates.organization_id
   and w.id=elitext_writer_rates.writer_id and w.user_id=auth.uid())
 );
