-- V3.11 server-side messaging foundation.
-- Provider credentials are stored only as Supabase Edge Function secrets.
create table if not exists public.elitext_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  name text not null,
  channel text not null check (channel in ('email','whatsapp')),
  status text not null default 'draft' check (status in ('draft','scheduled','paused','completed')),
  subject text,
  body_template text,
  whatsapp_template_name text,
  whatsapp_template_language text not null default 'en',
  whatsapp_template_components jsonb not null default '[]'::jsonb,
  segment_rules jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id,id)
);
create table if not exists public.elitext_contact_consents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  client_id uuid not null,
  channel text not null check (channel in ('email','whatsapp')),
  contact_value text not null,
  consent_status text not null check (consent_status in ('opted_in','opted_out')),
  consent_source text not null,
  evidence_reference text,
  consented_at timestamptz,
  opted_out_at timestamptz,
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  unique (organization_id,client_id,channel,contact_value),
  foreign key (organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create table if not exists public.elitext_message_queue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  campaign_id uuid,
  client_id uuid not null,
  channel text not null check (channel in ('email','whatsapp')),
  purpose text not null default 'marketing' check (purpose in ('marketing','transactional')),
  recipient text not null,
  subject text,
  html_content text,
  whatsapp_template_name text,
  whatsapp_template_language text not null default 'en',
  whatsapp_template_components jsonb not null default '[]'::jsonb,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','unknown','cancelled')),
  scheduled_at timestamptz not null default now(),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  provider_message_id text,
  last_error text,
  idempotency_key text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (organization_id,id),
  unique (organization_id,idempotency_key),
  foreign key (organization_id,campaign_id) references public.elitext_campaigns(organization_id,id),
  foreign key (organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create index if not exists ix_elitext_campaigns_org_status on public.elitext_campaigns(organization_id,status,scheduled_at);
create index if not exists ix_elitext_message_queue_due on public.elitext_message_queue(status,scheduled_at) where status='queued';
create index if not exists ix_elitext_message_queue_org_client on public.elitext_message_queue(organization_id,client_id,created_at desc);
create index if not exists ix_elitext_consent_lookup on public.elitext_contact_consents(organization_id,client_id,channel,contact_value,consent_status);
alter table public.elitext_campaigns enable row level security;
alter table public.elitext_contact_consents enable row level security;
alter table public.elitext_message_queue enable row level security;
create policy "campaigns owner admin select" on public.elitext_campaigns for select to authenticated using (exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_campaigns.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "campaigns owner admin insert" on public.elitext_campaigns for insert to authenticated with check (created_by=auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_campaigns.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "campaigns owner admin update" on public.elitext_campaigns for update to authenticated using (exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_campaigns.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin'))) with check (exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_campaigns.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "contact consents owner admin select" on public.elitext_contact_consents for select to authenticated using (exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_contact_consents.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "contact consents owner admin insert" on public.elitext_contact_consents for insert to authenticated with check (updated_by=auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_contact_consents.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "contact consents owner admin update" on public.elitext_contact_consents for update to authenticated using (exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_contact_consents.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin'))) with check (updated_by=auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_contact_consents.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "message queue owner admin select" on public.elitext_message_queue for select to authenticated using (exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_message_queue.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy "message queue owner admin insert" on public.elitext_message_queue for insert to authenticated with check (created_by=auth.uid() and exists (select 1 from public.elitext_memberships m where m.organization_id=elitext_message_queue.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
revoke all on public.elitext_campaigns,public.elitext_contact_consents,public.elitext_message_queue from anon,authenticated;
grant select,insert,update on public.elitext_campaigns,public.elitext_contact_consents to authenticated;
grant select,insert on public.elitext_message_queue to authenticated;

grant all on public.elitext_campaigns,public.elitext_contact_consents,public.elitext_message_queue to service_role;
