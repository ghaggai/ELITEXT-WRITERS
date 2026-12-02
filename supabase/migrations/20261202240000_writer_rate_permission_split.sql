-- V14.0: separate writer profile editing from writer compensation administration.
drop policy if exists elitext_writer_rates_manage_v14 on public.elitext_writer_rates;
create policy elitext_writer_rates_manage_v14 on public.elitext_writer_rates for all to authenticated
 using (public.elitext_has_permission(organization_id,'writers.manage') or public.elitext_has_permission(organization_id,'writers.rates'))
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'writers.manage') or public.elitext_has_permission(organization_id,'writers.rates')));
