-- V3.11 client portal identity links. Portal users do not receive organisation staff roles.
create table if not exists public.elitext_client_portal_memberships (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 client_id uuid not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 active boolean not null default true,
 invited_by uuid not null references auth.users(id),
 invited_at timestamptz not null default now(),
 last_seen_at timestamptz,
 created_at timestamptz not null default now(),
 unique (organization_id,client_id,user_id),
 foreign key (organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create index if not exists ix_elitext_client_portal_user
 on public.elitext_client_portal_memberships(user_id,active);
create index if not exists ix_elitext_client_portal_client
 on public.elitext_client_portal_memberships(organization_id,client_id,active);

alter table public.elitext_client_portal_memberships enable row level security;
create policy "client portal memberships owner admin select" on public.elitext_client_portal_memberships
for select to authenticated using (exists (
 select 1 from public.elitext_memberships m where m.organization_id=elitext_client_portal_memberships.organization_id
 and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
create policy "client portal memberships owner admin insert" on public.elitext_client_portal_memberships
for insert to authenticated with check (invited_by=auth.uid() and exists (
 select 1 from public.elitext_memberships m where m.organization_id=elitext_client_portal_memberships.organization_id
 and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
create policy "client portal memberships owner admin update" on public.elitext_client_portal_memberships
for update to authenticated using (exists (
 select 1 from public.elitext_memberships m where m.organization_id=elitext_client_portal_memberships.organization_id
 and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
)) with check (exists (
 select 1 from public.elitext_memberships m where m.organization_id=elitext_client_portal_memberships.organization_id
 and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
revoke all on public.elitext_client_portal_memberships from anon,authenticated;
grant select,insert,update on public.elitext_client_portal_memberships to authenticated;
grant all on public.elitext_client_portal_memberships to service_role;
