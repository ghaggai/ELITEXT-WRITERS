-- V14.0 shared production, writer, earnings and task foundation.
-- This is the canonical cloud model for desktop and browser adapters.
-- All relationships are tenant-scoped; local SQLite remains an offline cache.

create table if not exists public.elitext_writers (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 user_id uuid,
 full_name text not null check (length(trim(full_name)) > 0),
 email text,
 phone text,
 classification text not null default 'Freelance writer',
 status text not null default 'Active' check (status in ('Active','Inactive','Suspended')),
 notes text,
 version bigint not null default 1 check (version > 0),
 updated_at timestamptz not null default now(),
 updated_by uuid not null references auth.users(id),
 deleted_at timestamptz,
 created_at timestamptz not null default now(),
 unique (organization_id,id),
 unique (organization_id,user_id),
 foreign key (organization_id,user_id)
   references public.elitext_memberships(organization_id,user_id)
);
create index if not exists ix_elitext_writers_org_status
 on public.elitext_writers(organization_id,status,full_name);

create table if not exists public.elitext_writer_rates (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 writer_id uuid not null,
 service_id uuid,
 rate_cents bigint not null check (rate_cents >= 0),
 currency text not null default 'KES' check(currency in ('KES','USD')),
 effective_from date not null default current_date,
 effective_to date,
 version bigint not null default 1 check(version > 0),
 updated_at timestamptz not null default now(),
 updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 unique (organization_id,id),
 foreign key (organization_id,writer_id)
   references public.elitext_writers(organization_id,id) on delete cascade,
 foreign key (organization_id,service_id)
   references public.elitext_services(organization_id,id),
 check (effective_to is null or effective_to >= effective_from)
);
create index if not exists ix_elitext_writer_rates_lookup
 on public.elitext_writer_rates(organization_id,writer_id,service_id,effective_from desc);

create table if not exists public.elitext_writer_earnings (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 writer_id uuid not null,
 order_id uuid not null,
 pages numeric(12,2) not null check(pages > 0),
 rate_cents bigint not null check(rate_cents >= 0),
 gross_cents bigint not null check(gross_cents >= 0),
 bonus_cents bigint not null default 0 check(bonus_cents >= 0),
 currency text not null default 'KES' check(currency in ('KES','USD')),
 status text not null default 'Pending approval'
  check(status in ('Pending approval','Approved','Paid','Rejected')),
 required_levels smallint not null default 1 check(required_levels between 1 and 2),
 current_level smallint not null default 0 check(current_level between 0 and 2),
 decided_by uuid references auth.users(id),
 decided_at timestamptz,
 reject_reason text,
 paid_at timestamptz,
 pay_ref text,
 version bigint not null default 1 check(version > 0),
 updated_at timestamptz not null default now(),
 updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 unique (organization_id,id),
 unique (organization_id,order_id),
 foreign key (organization_id,writer_id)
  references public.elitext_writers(organization_id,id),
 foreign key (organization_id,order_id)
  references public.elitext_orders(organization_id,id),
 check ((status <> 'Paid') or paid_at is not null)
);
create unique index if not exists ux_elitext_writer_earnings_pay_ref
 on public.elitext_writer_earnings(organization_id,pay_ref) where pay_ref is not null;
create index if not exists ix_elitext_writer_earnings_writer_status
 on public.elitext_writer_earnings(organization_id,writer_id,status,created_at desc);

create table if not exists public.elitext_tasks (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 title text not null check(length(trim(title)) > 0),
 description text,
 assignee_id uuid,
 created_by uuid not null references auth.users(id),
 priority text not null default 'Normal' check(priority in ('Low','Normal','High','Urgent')),
 status text not null default 'Open' check(status in ('Open','In progress','Done','Cancelled')),
 due_date date,
 link_type text check(link_type is null or link_type in ('Client','Lead','Order','Employee','Expense','Invoice','Other')),
 link_ref text,
 done_at timestamptz,
 version bigint not null default 1 check(version > 0),
 updated_at timestamptz not null default now(),
 updated_by uuid not null references auth.users(id),
 deleted_at timestamptz,
 created_at timestamptz not null default now(),
 unique (organization_id,id),
 foreign key (organization_id,assignee_id)
  references public.elitext_memberships(organization_id,user_id)
);
create index if not exists ix_elitext_tasks_assignee_status
 on public.elitext_tasks(organization_id,assignee_id,status,due_date);
create index if not exists ix_elitext_tasks_updated
 on public.elitext_tasks(organization_id,updated_at,id);

create table if not exists public.elitext_task_comments (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 task_id uuid not null,
 by_user uuid not null references auth.users(id),
 text text not null check(length(trim(text)) > 0),
 created_at timestamptz not null default now(),
 foreign key (organization_id,task_id)
  references public.elitext_tasks(organization_id,id) on delete cascade
);
create index if not exists ix_elitext_task_comments_task
 on public.elitext_task_comments(organization_id,task_id,created_at,id);

create table if not exists public.elitext_writer_earning_approvals (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 earning_id uuid not null,
 level smallint not null check(level between 1 and 2),
 decision text not null check(decision in ('Approved','Rejected')),
 by_user uuid not null references auth.users(id),
 note text,
 created_at timestamptz not null default now(),
 foreign key (organization_id,earning_id)
  references public.elitext_writer_earnings(organization_id,id) on delete cascade,
 unique (organization_id,earning_id,level)
);

-- One common timestamp/version policy for mutable records.
create or replace function public.elitext_stamp_v14_record()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='INSERT' then
  new.version:=1;
  new.created_at:=coalesce(new.created_at,now());
 else
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id then
   raise exception 'Record identity and organisation are immutable';
  end if;
  new.version:=old.version+1;
 end if;
 new.updated_at:=now();
 new.updated_by:=auth.uid();
 return new;
end $$;
drop trigger if exists elitext_writers_stamp on public.elitext_writers;
create trigger elitext_writers_stamp before insert or update on public.elitext_writers
 for each row execute function public.elitext_stamp_v14_record();
drop trigger if exists elitext_writer_rates_stamp on public.elitext_writer_rates;
create trigger elitext_writer_rates_stamp before insert or update on public.elitext_writer_rates
 for each row execute function public.elitext_stamp_v14_record();
drop trigger if exists elitext_writer_earnings_stamp on public.elitext_writer_earnings;
create trigger elitext_writer_earnings_stamp before insert or update on public.elitext_writer_earnings
 for each row execute function public.elitext_stamp_v14_record();
drop trigger if exists elitext_tasks_stamp on public.elitext_tasks;
create trigger elitext_tasks_stamp before insert or update on public.elitext_tasks
 for each row execute function public.elitext_stamp_v14_record();

-- Prevent users from bypassing the earning approval/payment lifecycle with table updates.
create or replace function public.elitext_guard_writer_earning_transition()
returns trigger language plpgsql set search_path=public,pg_temp as $v14_guard$
begin
 if tg_op='UPDATE' then
  if old.status in ('Paid','Rejected') then
   raise exception 'Paid or rejected writer earnings are immutable';
  end if;
  if new.status is distinct from old.status and not (
   (old.status='Pending approval' and new.status in ('Approved','Rejected')) or
   (old.status='Approved' and new.status='Paid')
  ) then raise exception 'Invalid writer earning status transition'; end if;
  if new.status='Approved' and new.current_level < new.required_levels then
   raise exception 'All required approval levels must be completed before approval';
  end if;
  if new.status='Approved' and not public.elitext_has_permission(new.organization_id,'writer_earnings.approve') then
   raise exception 'Permission denied: writer_earnings.approve' using errcode='42501';
  end if;
  if new.status='Paid' and not public.elitext_has_permission(new.organization_id,'writer_earnings.pay') then
   raise exception 'Permission denied: writer_earnings.pay' using errcode='42501';
  end if;
  if new.status='Rejected' and not public.elitext_has_permission(new.organization_id,'writer_earnings.approve') then
   raise exception 'Permission denied: writer_earnings.approve' using errcode='42501';
  end if;
 end if;
 return new;
end $v14_guard$;
drop trigger if exists elitext_writer_earnings_guard on public.elitext_writer_earnings;
create trigger elitext_writer_earnings_guard before update on public.elitext_writer_earnings
 for each row execute function public.elitext_guard_writer_earning_transition();

alter table public.elitext_writers enable row level security;
alter table public.elitext_writer_rates enable row level security;
alter table public.elitext_writer_earnings enable row level security;
alter table public.elitext_tasks enable row level security;
alter table public.elitext_task_comments enable row level security;
alter table public.elitext_writer_earning_approvals enable row level security;

-- Writers: self-read plus explicitly permitted management; mutations require writers.manage.
drop policy if exists elitext_writers_select_v14 on public.elitext_writers;
create policy elitext_writers_select_v14 on public.elitext_writers for select to authenticated
 using (public.elitext_has_permission(organization_id,'writers.view') or user_id=auth.uid());
drop policy if exists elitext_writers_insert_v14 on public.elitext_writers;
create policy elitext_writers_insert_v14 on public.elitext_writers for insert to authenticated
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'writers.manage'));
drop policy if exists elitext_writers_update_v14 on public.elitext_writers;
create policy elitext_writers_update_v14 on public.elitext_writers for update to authenticated
 using (public.elitext_has_permission(organization_id,'writers.manage'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'writers.manage'));

drop policy if exists elitext_writer_rates_select_v14 on public.elitext_writer_rates;
create policy elitext_writer_rates_select_v14 on public.elitext_writer_rates for select to authenticated
 using (public.elitext_has_permission(organization_id,'writers.view') or exists(
  select 1 from public.elitext_writers w where w.organization_id=elitext_writer_rates.organization_id
   and w.id=elitext_writer_rates.writer_id and w.user_id=auth.uid()));
drop policy if exists elitext_writer_rates_manage_v14 on public.elitext_writer_rates;
create policy elitext_writer_rates_manage_v14 on public.elitext_writer_rates for all to authenticated
 using (public.elitext_has_permission(organization_id,'writers.manage'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'writers.manage'));

drop policy if exists elitext_writer_earnings_select_v14 on public.elitext_writer_earnings;
create policy elitext_writer_earnings_select_v14 on public.elitext_writer_earnings for select to authenticated
 using (public.elitext_has_permission(organization_id,'writer_earnings.view') or exists(
  select 1 from public.elitext_writers w where w.organization_id=elitext_writer_earnings.organization_id
   and w.id=elitext_writer_earnings.writer_id and w.user_id=auth.uid()));
drop policy if exists elitext_writer_earnings_insert_v14 on public.elitext_writer_earnings;
create policy elitext_writer_earnings_insert_v14 on public.elitext_writer_earnings for insert to authenticated
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'writer_earnings.manage'));
drop policy if exists elitext_writer_earnings_update_v14 on public.elitext_writer_earnings;
create policy elitext_writer_earnings_update_v14 on public.elitext_writer_earnings for update to authenticated
 using (public.elitext_has_permission(organization_id,'writer_earnings.manage') or
  (status='Pending approval' and public.elitext_has_permission(organization_id,'writer_earnings.approve')))
 with check (updated_by=auth.uid() and (
  public.elitext_has_permission(organization_id,'writer_earnings.manage') or
  public.elitext_has_permission(organization_id,'writer_earnings.approve') or
  public.elitext_has_permission(organization_id,'writer_earnings.pay')));

drop policy if exists elitext_tasks_select_v14 on public.elitext_tasks;
create policy elitext_tasks_select_v14 on public.elitext_tasks for select to authenticated
 using (public.elitext_has_permission(organization_id,'tasks.view_all') or
  assignee_id=auth.uid() or created_by=auth.uid());
drop policy if exists elitext_tasks_insert_v14 on public.elitext_tasks;
create policy elitext_tasks_insert_v14 on public.elitext_tasks for insert to authenticated
 with check (created_by=auth.uid() and updated_by=auth.uid() and
  (assignee_id=auth.uid() or public.elitext_has_permission(organization_id,'tasks.manage')));
drop policy if exists elitext_tasks_update_v14 on public.elitext_tasks;
create policy elitext_tasks_update_v14 on public.elitext_tasks for update to authenticated
 using (public.elitext_has_permission(organization_id,'tasks.manage') or assignee_id=auth.uid() or created_by=auth.uid())
 with check (updated_by=auth.uid() and
  (public.elitext_has_permission(organization_id,'tasks.manage') or assignee_id=auth.uid() or created_by=auth.uid()));

drop policy if exists elitext_task_comments_select_v14 on public.elitext_task_comments;
create policy elitext_task_comments_select_v14 on public.elitext_task_comments for select to authenticated
 using (exists(select 1 from public.elitext_tasks t where t.organization_id=elitext_task_comments.organization_id
  and t.id=elitext_task_comments.task_id));
drop policy if exists elitext_task_comments_insert_v14 on public.elitext_task_comments;
create policy elitext_task_comments_insert_v14 on public.elitext_task_comments for insert to authenticated
 with check (by_user=auth.uid() and exists(select 1 from public.elitext_tasks t
  where t.organization_id=elitext_task_comments.organization_id and t.id=elitext_task_comments.task_id
   and (public.elitext_has_permission(t.organization_id,'tasks.manage') or t.assignee_id=auth.uid() or t.created_by=auth.uid())));

drop policy if exists elitext_writer_earning_approvals_select_v14 on public.elitext_writer_earning_approvals;
create policy elitext_writer_earning_approvals_select_v14 on public.elitext_writer_earning_approvals for select to authenticated
 using (public.elitext_has_permission(organization_id,'writer_earnings.view') or by_user=auth.uid());
drop policy if exists elitext_writer_earning_approvals_insert_v14 on public.elitext_writer_earning_approvals;
create policy elitext_writer_earning_approvals_insert_v14 on public.elitext_writer_earning_approvals for insert to authenticated
 with check (by_user=auth.uid() and public.elitext_has_permission(organization_id,'writer_earnings.approve'));

revoke all on public.elitext_writers,public.elitext_writer_rates,public.elitext_writer_earnings,
 public.elitext_tasks,public.elitext_task_comments,public.elitext_writer_earning_approvals
 from anon,authenticated;
grant select,insert,update on public.elitext_writers,public.elitext_writer_rates,
 public.elitext_writer_earnings,public.elitext_tasks to authenticated;
grant select,insert on public.elitext_task_comments,public.elitext_writer_earning_approvals to authenticated;


-- Approval is a single optimistic, atomic operation. The caller cannot skip levels
-- or approve a stale copy from another device.
create or replace function public.elitext_decide_writer_earning(
 p_organization_id uuid,
 p_earning_id uuid,
 p_decision text,
 p_note text,
 p_expected_version bigint
) returns public.elitext_writer_earnings
language plpgsql
set search_path=public,pg_temp
as $$
declare
 v_old public.elitext_writer_earnings;
 v_new public.elitext_writer_earnings;
 v_level smallint;
begin
 if p_decision not in ('Approved','Rejected') then
  raise exception 'Decision must be Approved or Rejected';
 end if;
 if not public.elitext_has_permission(p_organization_id,'writer_earnings.approve') then
  raise exception 'Permission denied: writer_earnings.approve' using errcode='42501';
 end if;
 select * into v_old from public.elitext_writer_earnings
  where organization_id=p_organization_id and id=p_earning_id for update;
 if not found then raise exception 'Writer earning not found'; end if;
 if p_expected_version is null or v_old.version<>p_expected_version then
  raise exception 'Writer earning changed on another device. Refresh before deciding.';
 end if;
 if v_old.status<>'Pending approval' then
  raise exception 'Only pending writer earnings can be decided';
 end if;
 if p_decision='Rejected' then
  update public.elitext_writer_earnings
   set status='Rejected',reject_reason=nullif(trim(coalesce(p_note,'')), ''),
       decided_by=auth.uid(),decided_at=now()
   where organization_id=p_organization_id and id=p_earning_id
   returning * into v_new;
  v_level:=greatest(1,v_old.current_level+1);
 else
  v_level:=v_old.current_level+1;
  if v_level>v_old.required_levels then raise exception 'All approval levels have already been completed'; end if;
  insert into public.elitext_writer_earning_approvals
   (organization_id,earning_id,level,decision,by_user,note)
   values(p_organization_id,p_earning_id,v_level,'Approved',auth.uid(),nullif(trim(coalesce(p_note,'')), ''));
  update public.elitext_writer_earnings
   set current_level=v_level,
       status=case when v_level>=required_levels then 'Approved' else 'Pending approval' end,
       decided_by=case when v_level>=required_levels then auth.uid() else decided_by end,
       decided_at=case when v_level>=required_levels then now() else decided_at end
   where organization_id=p_organization_id and id=p_earning_id
   returning * into v_new;
 end if;
 if p_decision='Rejected' then
  insert into public.elitext_writer_earning_approvals
   (organization_id,earning_id,level,decision,by_user,note)
   values(p_organization_id,p_earning_id,v_level,'Rejected',auth.uid(),nullif(trim(coalesce(p_note,'')), ''));
 end if;
 return v_new;
end;
$$;
revoke all on function public.elitext_decide_writer_earning(uuid,uuid,text,text,bigint) from public,anon;
grant execute on function public.elitext_decide_writer_earning(uuid,uuid,text,text,bigint) to authenticated;
