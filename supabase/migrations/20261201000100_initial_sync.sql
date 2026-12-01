-- Elitext V3.11 cloud sync event ledger.
-- Apply through the Supabase SQL migration workflow. No service-role key belongs in the desktop app.
create extension if not exists pgcrypto;

create table if not exists public.elitext_organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.elitext_memberships (
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','staff')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id,user_id)
);

create table if not exists public.elitext_sync_events (
  event_id uuid primary key,
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  actor_id uuid not null references auth.users(id),
  event_type text not null check (event_type in ('client_interaction.created')),
  entity_key text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists ix_elitext_sync_events_org_created
  on public.elitext_sync_events(organization_id,created_at,event_id);

alter table public.elitext_organizations enable row level security;
alter table public.elitext_memberships enable row level security;
alter table public.elitext_sync_events enable row level security;

-- Members can only inspect their own organization and membership.
create policy "members read own organizations"
  on public.elitext_organizations for select to authenticated
  using (exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = id and m.user_id = auth.uid() and m.active
  ));

create policy "members read own membership"
  on public.elitext_memberships for select to authenticated
  using (user_id = auth.uid() or exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = organization_id and m.user_id = auth.uid() and m.active
  ));

-- Append-only event ingestion. Idempotency is enforced by event_id primary key.
create policy "members append sync events"
  on public.elitext_sync_events for insert to authenticated
  with check (
    actor_id = auth.uid()
    and exists (
      select 1 from public.elitext_memberships m
      where m.organization_id = organization_id
        and m.user_id = auth.uid()
        and m.active
    )
  );

create policy "members read own sync events"
  on public.elitext_sync_events for select to authenticated
  using (exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = organization_id
      and m.user_id = auth.uid()
      and m.active
  ));

-- Do not grant update/delete: accepted sync events are immutable.
revoke all on public.elitext_organizations from anon, authenticated;
revoke all on public.elitext_memberships from anon, authenticated;
revoke all on public.elitext_sync_events from anon, authenticated;
grant select on public.elitext_organizations, public.elitext_memberships to authenticated;
grant select, insert on public.elitext_sync_events to authenticated;
