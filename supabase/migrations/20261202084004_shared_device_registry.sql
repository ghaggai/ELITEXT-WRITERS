-- V14.0 shared organisation device registry.
-- Desktop and browser are separate clients of the same organisation and Supabase identity.
-- This registry is metadata only; business records remain in the canonical organisation tables.
create table if not exists public.elitext_devices (
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  device_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('desktop','web')),
  device_name text not null check (length(trim(device_name)) between 1 and 120),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (organization_id, device_id)
);

create index if not exists ix_elitext_devices_org_seen
  on public.elitext_devices(organization_id, last_seen_at desc);

alter table public.elitext_devices enable row level security;

drop policy if exists "members read organisation devices" on public.elitext_devices;
create policy "members read organisation devices"
  on public.elitext_devices for select to authenticated
  using (exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = elitext_devices.organization_id
      and m.user_id = auth.uid() and m.active
  ));

drop policy if exists "members register own devices" on public.elitext_devices;
create policy "members register own devices"
  on public.elitext_devices for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.elitext_memberships m
      where m.organization_id = elitext_devices.organization_id
        and m.user_id = auth.uid() and m.active
    )
  );

drop policy if exists "members update own devices" on public.elitext_devices;
create policy "members update own devices"
  on public.elitext_devices for update to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.elitext_memberships m
      where m.organization_id = elitext_devices.organization_id
        and m.user_id = auth.uid() and m.active
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.elitext_memberships m
      where m.organization_id = elitext_devices.organization_id
        and m.user_id = auth.uid() and m.active
    )
  );

revoke all on public.elitext_devices from anon, authenticated;
grant select, insert, update on public.elitext_devices to authenticated;
