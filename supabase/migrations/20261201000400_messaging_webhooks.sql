-- V3.11 provider delivery callbacks and consent event history.
alter table public.elitext_contact_consents alter column updated_by drop not null;
alter table public.elitext_message_queue add column if not exists provider_status text;
alter table public.elitext_message_queue add column if not exists provider_status_at timestamptz;
create index if not exists ix_elitext_message_provider_id
  on public.elitext_message_queue(provider_message_id) where provider_message_id is not null;

create table if not exists public.elitext_consent_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  client_id uuid not null,
  channel text not null check (channel in ('email','whatsapp')),
  contact_value text not null,
  event_type text not null check (event_type in ('opted_in','opted_out')),
  event_source text not null,
  evidence_reference text,
  actor_id uuid references auth.users(id),
  event_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (organization_id,client_id)
    references public.elitext_clients(organization_id,id)
);
create index if not exists ix_elitext_consent_events_org_contact
  on public.elitext_consent_events(organization_id,channel,contact_value,event_at desc);
alter table public.elitext_consent_events enable row level security;
create policy "consent events owner admin select" on public.elitext_consent_events
for select to authenticated using (exists (
  select 1 from public.elitext_memberships m
  where m.organization_id=elitext_consent_events.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
create policy "consent events owner admin insert" on public.elitext_consent_events
for insert to authenticated with check (actor_id=auth.uid() and exists (
  select 1 from public.elitext_memberships m
  where m.organization_id=elitext_consent_events.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
revoke all on public.elitext_consent_events from anon,authenticated;
grant select,insert on public.elitext_consent_events to authenticated;

grant all on public.elitext_campaigns,public.elitext_contact_consents,public.elitext_message_queue,public.elitext_consent_events to service_role;

create or replace function public.elitext_log_consent_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.consent_status is distinct from old.consent_status then
    insert into public.elitext_consent_events (
      organization_id,client_id,channel,contact_value,event_type,event_source,
      evidence_reference,actor_id,event_at
    ) values (
      new.organization_id,new.client_id,new.channel,new.contact_value,new.consent_status,
      new.consent_source,new.evidence_reference,new.updated_by,
      case when new.consent_status='opted_out'
        then coalesce(new.opted_out_at,new.updated_at,now())
        else coalesce(new.consented_at,new.updated_at,now()) end
    );
  end if;
  return new;
end;
$$;
drop trigger if exists trg_elitext_log_consent_event on public.elitext_contact_consents;
create trigger trg_elitext_log_consent_event
after insert or update of consent_status on public.elitext_contact_consents
for each row execute function public.elitext_log_consent_event();
