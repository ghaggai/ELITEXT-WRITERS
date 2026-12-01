-- V3.11 canonical cloud data, tranche 1.
-- Clients, service catalogue, leads and order headers only.
-- Sensitive finance, payroll, HR, writer compensation and document content are excluded.
-- Do not place service-role credentials in either client application.

create extension if not exists pgcrypto;

create table if not exists public.elitext_local_id_map (
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  device_id uuid not null,
  entity_type text not null check (entity_type in ('client','service','lead','order')),
  local_id bigint not null check (local_id > 0),
  cloud_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, device_id, entity_type, local_id),
  unique (organization_id, device_id, entity_type, cloud_id)
);

create table if not exists public.elitext_clients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  name text not null,
  email text,
  phone text,
  whatsapp text,
  country text,
  city text,
  client_type text not null default 'Individual'
    check (client_type in ('Individual','Business','Institution','Other')),
  status text not null default 'Active',
  onboarded_on date,
  notes text,
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, id)
);

create table if not exists public.elitext_services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  name text not null,
  description text,
  category text,
  unit text not null default 'page'
    check (unit in ('page','word','project','fixed','hour')),
  active boolean not null default true,
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table if not exists public.elitext_leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  lead_number text not null,
  name text not null,
  company text,
  email text,
  phone text,
  whatsapp text,
  country text,
  source text,
  service_id uuid,
  estimated_value_cents bigint not null default 0 check (estimated_value_cents >= 0),
  stage text not null default 'New'
    check (stage in ('New','Contacted','Qualified','Proposal','Negotiation','Won','Lost')),
  owner_label text,
  next_follow_up date,
  notes text,
  lost_reason text,
  converted_client_id uuid,
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, lead_number),
  foreign key (organization_id, service_id)
    references public.elitext_services(organization_id, id),
  foreign key (organization_id, converted_client_id)
    references public.elitext_clients(organization_id, id)
);

create table if not exists public.elitext_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  order_number text not null,
  client_id uuid not null,
  title text not null,
  service_id uuid,
  service_name_snapshot text,
  pages numeric(12,2) not null check (pages > 0),
  deadline timestamptz not null,
  priority text not null default 'Normal',
  status text not null default 'New',
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, order_number),
  foreign key (organization_id, client_id)
    references public.elitext_clients(organization_id, id),
  foreign key (organization_id, service_id)
    references public.elitext_services(organization_id, id)
);

create index if not exists ix_elitext_clients_org_updated
  on public.elitext_clients(organization_id, updated_at, id);
create index if not exists ix_elitext_services_org_updated
  on public.elitext_services(organization_id, updated_at, id);
create index if not exists ix_elitext_leads_org_stage
  on public.elitext_leads(organization_id, stage, updated_at);
create index if not exists ix_elitext_orders_org_status
  on public.elitext_orders(organization_id, status, deadline);

-- Composite tenant-aware foreign keys above prevent linking a row to another
-- organisation's client or service, even if a caller knows its UUID.

create or replace function public.elitext_stamp_cloud_record()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.updated_at := now();
  else
    if new.organization_id <> old.organization_id or new.id <> old.id then
      raise exception 'Cloud record identity and organisation are immutable';
    end if;
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  new.updated_by := auth.uid();
  return new;
end;
$$;

create trigger elitext_clients_stamp
before insert or update on public.elitext_clients
for each row execute function public.elitext_stamp_cloud_record();
create trigger elitext_services_stamp
before insert or update on public.elitext_services
for each row execute function public.elitext_stamp_cloud_record();
create trigger elitext_leads_stamp
before insert or update on public.elitext_leads
for each row execute function public.elitext_stamp_cloud_record();
create trigger elitext_orders_stamp
before insert or update on public.elitext_orders
for each row execute function public.elitext_stamp_cloud_record();

alter table public.elitext_local_id_map enable row level security;
alter table public.elitext_clients enable row level security;
alter table public.elitext_services enable row level security;
alter table public.elitext_leads enable row level security;
alter table public.elitext_orders enable row level security;

-- Active members may read and create/update the initial operational records.
-- Physical DELETE is deliberately not granted; clients must use deleted_at.
create policy "members read local id mappings"
  on public.elitext_local_id_map for select to authenticated
  using (exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = elitext_local_id_map.organization_id
      and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')
  ));
create policy "members create local id mappings"
  on public.elitext_local_id_map for insert to authenticated
  with check (exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = elitext_local_id_map.organization_id
      and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')
  ));

create policy "elitext_clients_owner_admin_select" on public.elitext_clients for select to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_clients.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_clients_owner_admin_insert" on public.elitext_clients for insert to authenticated
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_clients.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_clients_owner_admin_update" on public.elitext_clients for update to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_clients.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')))
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_clients.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_services_owner_admin_select" on public.elitext_services for select to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_services.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_services_owner_admin_insert" on public.elitext_services for insert to authenticated
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_services.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_services_owner_admin_update" on public.elitext_services for update to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_services.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')))
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_services.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_leads_owner_admin_select" on public.elitext_leads for select to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_leads.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_leads_owner_admin_insert" on public.elitext_leads for insert to authenticated
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_leads.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_leads_owner_admin_update" on public.elitext_leads for update to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_leads.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')))
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_leads.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_orders_owner_admin_select" on public.elitext_orders for select to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_orders.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_orders_owner_admin_insert" on public.elitext_orders for insert to authenticated
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_orders.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));
create policy "elitext_orders_owner_admin_update" on public.elitext_orders for update to authenticated
using (exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_orders.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')))
with check (updated_by = auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id = elitext_orders.organization_id and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')));


revoke all on public.elitext_local_id_map from anon, authenticated;
revoke all on public.elitext_clients, public.elitext_services,
  public.elitext_leads, public.elitext_orders from anon, authenticated;
grant select, insert on public.elitext_local_id_map to authenticated;
grant select, insert, update on public.elitext_clients, public.elitext_services,
  public.elitext_leads, public.elitext_orders to authenticated;
