alter table public.elitext_owner_distributions
 add column if not exists source_device_id text,
 add column if not exists source_local_id integer;
create unique index if not exists ux_elitext_owner_distributions_local_source
 on public.elitext_owner_distributions(organization_id,source_device_id,source_local_id)
 where source_device_id is not null and source_local_id is not null;
drop policy if exists elitext_owner_distributions_insert_v14 on public.elitext_owner_distributions;
create policy elitext_owner_distributions_insert_v14 on public.elitext_owner_distributions for insert to authenticated
 with check(recorded_by=auth.uid() and public.elitext_has_permission(organization_id,'owner.manage'));
grant insert on public.elitext_owner_distributions to authenticated;
