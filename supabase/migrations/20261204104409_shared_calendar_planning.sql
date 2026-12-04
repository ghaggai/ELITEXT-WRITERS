-- Shared calendar and task planning for desktop and web.
-- Calendar ownership is per member; reporting lines grant scoped visibility and management.
create table if not exists public.elitext_calendar_reporting_lines (
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 manager_user_id uuid not null,
 subordinate_user_id uuid not null,
 active boolean not null default true,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (organization_id, manager_user_id, subordinate_user_id),
 check (manager_user_id <> subordinate_user_id),
 foreign key (organization_id, manager_user_id) references public.elitext_memberships(organization_id,user_id) on delete cascade,
 foreign key (organization_id, subordinate_user_id) references public.elitext_memberships(organization_id,user_id) on delete cascade
);
create index if not exists ix_calendar_reporting_subordinate on public.elitext_calendar_reporting_lines(organization_id,subordinate_user_id) where active;

create or replace function public.elitext_calendar_prevent_reporting_cycle()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,auth
as $cycle$
declare v_cycle boolean;
begin
 if not new.active then return new; end if;
 with recursive descendants(user_id) as (
  select l.subordinate_user_id from public.elitext_calendar_reporting_lines l
   where l.organization_id=new.organization_id and l.manager_user_id=new.subordinate_user_id and l.active
  union
  select l.subordinate_user_id from public.elitext_calendar_reporting_lines l
   join descendants d on d.user_id=l.manager_user_id
   where l.organization_id=new.organization_id and l.active
 )
 select exists(select 1 from descendants where user_id=new.manager_user_id) into v_cycle;
 if v_cycle then raise exception 'This reporting line would create a management cycle.' using errcode='23514'; end if;
 return new;
end $cycle$;
revoke all on function public.elitext_calendar_prevent_reporting_cycle() from public,anon,authenticated;
drop trigger if exists trg_calendar_prevent_reporting_cycle on public.elitext_calendar_reporting_lines;
create trigger trg_calendar_prevent_reporting_cycle before insert or update of manager_user_id,subordinate_user_id,active
 on public.elitext_calendar_reporting_lines for each row execute function public.elitext_calendar_prevent_reporting_cycle();

create or replace function public.elitext_calendar_can_manage_member(p_organization_id uuid,p_target_user_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
 with recursive reports(user_id) as (
  select l.subordinate_user_id
  from public.elitext_calendar_reporting_lines l
  where l.organization_id=p_organization_id and l.manager_user_id=auth.uid() and l.active
  union
  select l.subordinate_user_id
  from public.elitext_calendar_reporting_lines l
  join reports r on r.user_id=l.manager_user_id
  where l.organization_id=p_organization_id and l.active
 )
 select exists(
  select 1 from public.elitext_memberships m
  where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active
   and exists(select 1 from public.elitext_memberships target where target.organization_id=p_organization_id and target.user_id=p_target_user_id and target.active)
   and (m.role in ('owner','admin') or p_target_user_id=auth.uid() or exists(select 1 from reports where user_id=p_target_user_id))
 );
$$;
revoke all on function public.elitext_calendar_can_manage_member(uuid,uuid) from public, anon;
grant execute on function public.elitext_calendar_can_manage_member(uuid,uuid) to authenticated;

create or replace function public.elitext_calendar_can_link_task(p_organization_id uuid,p_task_id uuid)
returns boolean language sql stable security definer
set search_path=pg_catalog,public,auth
as $tasklink$
 select p_task_id is null or exists(
  select 1 from public.elitext_tasks t
  where t.organization_id=p_organization_id and t.id=p_task_id
   and (t.created_by=auth.uid() or (t.assignee_id is not null and public.elitext_calendar_can_manage_member(p_organization_id,t.assignee_id)))
 );
$tasklink$;
revoke all on function public.elitext_calendar_can_link_task(uuid,uuid) from public,anon;
grant execute on function public.elitext_calendar_can_link_task(uuid,uuid) to authenticated;

create table if not exists public.elitext_calendar_events (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 calendar_owner_id uuid not null,
 title text not null check(length(trim(title))>0),
 description text,
 location text,
 category text not null default 'Work' check(category in ('Work','Meeting','Focus time','Personal','Deadline','Leave','Other')),
 color text not null default 'blue' check(color in ('blue','violet','green','amber','rose','slate')),
 start_at timestamptz not null,
 end_at timestamptz not null,
 all_day boolean not null default false,
 timezone text not null default 'Africa/Nairobi',
 task_id uuid,
 recurrence_rule text,
 created_by uuid not null references auth.users(id),
 updated_by uuid not null references auth.users(id),
 version bigint not null default 1 check(version>0),
 cancelled_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (organization_id,id),
 foreign key (organization_id,calendar_owner_id) references public.elitext_memberships(organization_id,user_id) on delete cascade,
 foreign key (organization_id,task_id) references public.elitext_tasks(organization_id,id),
 check(end_at>start_at)
);
create index if not exists ix_calendar_events_owner_start on public.elitext_calendar_events(organization_id,calendar_owner_id,start_at) where cancelled_at is null;
create index if not exists ix_calendar_events_task on public.elitext_calendar_events(organization_id,task_id) where task_id is not null;

create table if not exists public.elitext_calendar_notifications (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 recipient_user_id uuid not null,
 actor_user_id uuid references auth.users(id),
 event_id uuid,
 task_id uuid,
 notification_type text not null check(notification_type in ('event_created','event_updated','event_cancelled','task_rescheduled','task_assigned')),
 title text not null,
 body text not null,
 read_at timestamptz,
 created_at timestamptz not null default now(),
 foreign key (organization_id,recipient_user_id) references public.elitext_memberships(organization_id,user_id) on delete cascade,
 foreign key (organization_id,event_id) references public.elitext_calendar_events(organization_id,id) on delete cascade,
 foreign key (organization_id,task_id) references public.elitext_tasks(organization_id,id) on delete cascade
);
create index if not exists ix_calendar_notifications_inbox on public.elitext_calendar_notifications(organization_id,recipient_user_id,created_at desc) where read_at is null;

alter table public.elitext_calendar_reporting_lines enable row level security;
alter table public.elitext_calendar_events enable row level security;
alter table public.elitext_calendar_notifications enable row level security;

drop policy if exists calendar_reporting_select on public.elitext_calendar_reporting_lines;
create policy calendar_reporting_select on public.elitext_calendar_reporting_lines for select to authenticated
 using (public.elitext_calendar_can_manage_member(organization_id,subordinate_user_id)
     or public.elitext_calendar_can_manage_member(organization_id,manager_user_id));
drop policy if exists calendar_reporting_admin_write on public.elitext_calendar_reporting_lines;
drop policy if exists calendar_reporting_admin_insert on public.elitext_calendar_reporting_lines;
drop policy if exists calendar_reporting_admin_update on public.elitext_calendar_reporting_lines;
drop policy if exists calendar_reporting_admin_delete on public.elitext_calendar_reporting_lines;
create policy calendar_reporting_admin_insert on public.elitext_calendar_reporting_lines for insert to authenticated
 with check (created_by=auth.uid() and exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_calendar_reporting_lines.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy calendar_reporting_admin_update on public.elitext_calendar_reporting_lines for update to authenticated
 using (exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_calendar_reporting_lines.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')))
 with check (exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_calendar_reporting_lines.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));
create policy calendar_reporting_admin_delete on public.elitext_calendar_reporting_lines for delete to authenticated
 using (exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_calendar_reporting_lines.organization_id and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')));

drop policy if exists calendar_tasks_manager_select on public.elitext_tasks;
create policy calendar_tasks_manager_select on public.elitext_tasks for select to authenticated
 using (assignee_id is not null and public.elitext_calendar_can_manage_member(organization_id,assignee_id));

drop policy if exists calendar_tasks_manager_update on public.elitext_tasks;
create policy calendar_tasks_manager_update on public.elitext_tasks for update to authenticated
 using (assignee_id is not null and public.elitext_calendar_can_manage_member(organization_id,assignee_id))
 with check (updated_by=auth.uid() and assignee_id is not null and public.elitext_calendar_can_manage_member(organization_id,assignee_id));

drop policy if exists calendar_events_select on public.elitext_calendar_events;
create policy calendar_events_select on public.elitext_calendar_events for select to authenticated
 using (public.elitext_calendar_can_manage_member(organization_id,calendar_owner_id));
drop policy if exists calendar_events_insert on public.elitext_calendar_events;
create policy calendar_events_insert on public.elitext_calendar_events for insert to authenticated
 with check (created_by=auth.uid() and updated_by=auth.uid() and public.elitext_calendar_can_manage_member(organization_id,calendar_owner_id) and public.elitext_calendar_can_link_task(organization_id,task_id));
drop policy if exists calendar_events_update on public.elitext_calendar_events;
create policy calendar_events_update on public.elitext_calendar_events for update to authenticated
 using (public.elitext_calendar_can_manage_member(organization_id,calendar_owner_id))
 with check (updated_by=auth.uid() and public.elitext_calendar_can_manage_member(organization_id,calendar_owner_id) and public.elitext_calendar_can_link_task(organization_id,task_id));
drop policy if exists calendar_events_delete on public.elitext_calendar_events;
create policy calendar_events_delete on public.elitext_calendar_events for delete to authenticated
 using (public.elitext_calendar_can_manage_member(organization_id,calendar_owner_id));

drop policy if exists calendar_notifications_select on public.elitext_calendar_notifications;
create policy calendar_notifications_select on public.elitext_calendar_notifications for select to authenticated
 using (recipient_user_id=auth.uid() and exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_calendar_notifications.organization_id and m.user_id=auth.uid() and m.active));
drop policy if exists calendar_notifications_update on public.elitext_calendar_notifications;
create policy calendar_notifications_update on public.elitext_calendar_notifications for update to authenticated
 using (recipient_user_id=auth.uid()) with check (recipient_user_id=auth.uid());
revoke all on public.elitext_calendar_reporting_lines,public.elitext_calendar_events,public.elitext_calendar_notifications from anon,authenticated;
grant select,insert,update(active,updated_at),delete on public.elitext_calendar_reporting_lines to authenticated;
grant select,insert,update on public.elitext_calendar_events to authenticated;
grant select,update(read_at) on public.elitext_calendar_notifications to authenticated;

create or replace function public.elitext_calendar_event_audit_notify()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare v_type text; v_title text; v_body text;
begin
 if tg_op='INSERT' then
  v_type='event_created'; v_title='New calendar event'; v_body='A calendar event was added to your calendar: '||new.title;
 elsif tg_op='UPDATE' then
  if old.title is not distinct from new.title and old.description is not distinct from new.description
   and old.location is not distinct from new.location and old.start_at is not distinct from new.start_at
   and old.end_at is not distinct from new.end_at and old.all_day is not distinct from new.all_day
   and old.calendar_owner_id is not distinct from new.calendar_owner_id and old.cancelled_at is not distinct from new.cancelled_at
   and old.category is not distinct from new.category and old.color is not distinct from new.color
   and old.timezone is not distinct from new.timezone and old.recurrence_rule is not distinct from new.recurrence_rule
   and old.task_id is not distinct from new.task_id then return new; end if;
  v_type=case when new.cancelled_at is not null and old.cancelled_at is null then 'event_cancelled' else 'event_updated' end;
  v_title=case when v_type='event_cancelled' then 'Calendar event cancelled' else 'Calendar event updated' end;
  v_body='A calendar event was changed: '||new.title;
 else return new;
 end if;
 if new.calendar_owner_id<>auth.uid() then
  insert into public.elitext_calendar_notifications(organization_id,recipient_user_id,actor_user_id,event_id,notification_type,title,body)
  values(new.organization_id,new.calendar_owner_id,auth.uid(),new.id,v_type,coalesce(v_title,'New calendar event'),v_body);
 end if;
 return new;
end $$;
revoke all on function public.elitext_calendar_event_audit_notify() from public,anon,authenticated;
drop trigger if exists trg_calendar_event_audit_notify on public.elitext_calendar_events;
create trigger trg_calendar_event_audit_notify after insert or update on public.elitext_calendar_events
 for each row execute function public.elitext_calendar_event_audit_notify();

create or replace function public.elitext_calendar_task_notify()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,auth
as $$
declare v_type text; v_title text;
begin
 if tg_op='INSERT' then
  v_type='task_assigned'; v_title='Task assigned to you';
 elsif new.assignee_id is distinct from old.assignee_id then
  v_type='task_assigned'; v_title='Task assigned to you';
 elsif new.due_date is distinct from old.due_date or new.title is distinct from old.title then
  v_type='task_rescheduled'; v_title='Task schedule updated';
 else
  return new;
 end if;
 if new.assignee_id is not null and new.assignee_id<>auth.uid() then
  insert into public.elitext_calendar_notifications(organization_id,recipient_user_id,actor_user_id,task_id,notification_type,title,body)
  values(new.organization_id,new.assignee_id,auth.uid(),new.id,v_type,v_title,
   'Task: '||new.title||case when new.due_date is not null then ' · Due '||new.due_date::text else '' end);
 end if;
 return new;
end $$;
revoke all on function public.elitext_calendar_task_notify() from public,anon,authenticated;
drop trigger if exists trg_calendar_task_notify on public.elitext_tasks;
create trigger trg_calendar_task_notify after insert or update of title,assignee_id,due_date on public.elitext_tasks
 for each row execute function public.elitext_calendar_task_notify();

-- A scheduled task and its due date stay aligned in either direction.
create or replace function public.elitext_calendar_event_sync_task_due_date()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,auth
as $calendar$
begin
 if new.task_id is not null and new.cancelled_at is null and public.elitext_calendar_can_link_task(new.organization_id,new.task_id) then
  update public.elitext_tasks t
   set due_date=(new.start_at at time zone new.timezone)::date,updated_by=auth.uid()
   where t.organization_id=new.organization_id and t.id=new.task_id
    and t.due_date is distinct from (new.start_at at time zone new.timezone)::date;
 end if;
 return new;
end $calendar$;
revoke all on function public.elitext_calendar_event_sync_task_due_date() from public,anon,authenticated;
drop trigger if exists trg_calendar_event_sync_task_due_date on public.elitext_calendar_events;
create trigger trg_calendar_event_sync_task_due_date after insert or update of start_at,task_id,cancelled_at
 on public.elitext_calendar_events for each row execute function public.elitext_calendar_event_sync_task_due_date();

create or replace function public.elitext_calendar_task_sync_event_dates()
returns trigger language plpgsql security definer
set search_path=pg_catalog,public,auth
as $calendar$
begin
 if pg_trigger_depth()>1 then return new; end if;
 if old.due_date is not null and new.due_date is not null and old.due_date is distinct from new.due_date then
  update public.elitext_calendar_events e
   set start_at=((e.start_at at time zone e.timezone)+make_interval(days => (new.due_date-old.due_date))) at time zone e.timezone,
       end_at=((e.end_at at time zone e.timezone)+make_interval(days => (new.due_date-old.due_date))) at time zone e.timezone,
       version=e.version+1,updated_by=auth.uid(),updated_at=now()
   where e.organization_id=new.organization_id and e.task_id=new.id and e.cancelled_at is null;
 end if;
 return new;
end $calendar$;
revoke all on function public.elitext_calendar_task_sync_event_dates() from public,anon,authenticated;
drop trigger if exists trg_calendar_task_sync_event_dates on public.elitext_tasks;
create trigger trg_calendar_task_sync_event_dates after update of due_date on public.elitext_tasks
 for each row execute function public.elitext_calendar_task_sync_event_dates();

-- Keep calendar tables discoverable to PostgREST even on projects with explicit API grants.
notify pgrst, 'reload schema';
