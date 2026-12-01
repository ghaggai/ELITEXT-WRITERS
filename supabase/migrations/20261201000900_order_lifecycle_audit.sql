-- V14.0 append-only order lifecycle audit.
-- Store state transitions and actor metadata, never order instructions or financial data.
create table if not exists public.elitext_order_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  event_type text not null check (event_type in ('order_created','status_changed','order_updated')),
  from_status text,
  to_status text not null,
  order_version bigint not null check (order_version > 0),
  actor_user_id uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now(),
  foreign key (organization_id, order_id)
    references public.elitext_orders(organization_id, id) on delete cascade
);
create index if not exists ix_elitext_order_events_order_time
  on public.elitext_order_events(organization_id, order_id, occurred_at desc, id);

alter table public.elitext_order_events enable row level security;
drop policy if exists "owners and admins read order events" on public.elitext_order_events;
create policy "owners and admins read order events"
  on public.elitext_order_events for select to authenticated
  using (exists (
    select 1 from public.elitext_memberships m
    where m.organization_id = elitext_order_events.organization_id
      and m.user_id = auth.uid() and m.active and m.role in ('owner','admin')
  ));

revoke all on public.elitext_order_events from anon, authenticated;
grant select on public.elitext_order_events to authenticated;

create or replace function public.elitext_record_order_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_type text;
  v_from_status text;
begin
  if tg_op = 'INSERT' then
    v_event_type := 'order_created';
    v_from_status := null;
  elsif new.status is distinct from old.status then
    v_event_type := 'status_changed';
    v_from_status := old.status;
  else
    v_event_type := 'order_updated';
    v_from_status := old.status;
  end if;

  insert into public.elitext_order_events (
    organization_id, order_id, event_type, from_status, to_status,
    order_version, actor_user_id
  ) values (
    new.organization_id, new.id, v_event_type, v_from_status, new.status,
    new.version, auth.uid()
  );
  return new;
end;
$$;

revoke all on function public.elitext_record_order_event() from public, anon, authenticated;

drop trigger if exists elitext_orders_audit_event on public.elitext_orders;
create trigger elitext_orders_audit_event
after insert or update on public.elitext_orders
for each row execute function public.elitext_record_order_event();
