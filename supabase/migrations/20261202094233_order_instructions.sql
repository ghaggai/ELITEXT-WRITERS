create table if not exists public.elitext_order_instructions (
 organization_id uuid not null,
 order_id uuid not null,
 instructions text not null default '',
 version bigint not null default 1 check(version>0),
 updated_by uuid not null references auth.users(id),
 updated_at timestamptz not null default now(),
 primary key(organization_id,order_id),
 foreign key(organization_id,order_id) references public.elitext_orders(organization_id,id) on delete cascade
);
alter table public.elitext_order_instructions enable row level security;
create policy order_instructions_read on public.elitext_order_instructions for select to authenticated using(
 public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 )
);
create policy order_instructions_insert on public.elitext_order_instructions for insert to authenticated with check(
 updated_by=auth.uid() and (public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 ))
);
create policy order_instructions_update on public.elitext_order_instructions for update to authenticated using(
 public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 )
) with check(updated_by=auth.uid() and (public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 )));
create or replace function public.elitext_stamp_order_instructions()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='INSERT' then new.version:=1;
 else
  if new.organization_id is distinct from old.organization_id or new.order_id is distinct from old.order_id then
   raise exception 'Instruction identity is immutable';
  end if;
  new.version:=old.version+1;
 end if;
 new.updated_by:=auth.uid();new.updated_at:=now();return new;
end; $$;
drop trigger if exists elitext_order_instructions_stamp on public.elitext_order_instructions;
create trigger elitext_order_instructions_stamp before insert or update on public.elitext_order_instructions
for each row execute function public.elitext_stamp_order_instructions();
revoke all on function public.elitext_stamp_order_instructions() from public,anon,authenticated;
revoke all on public.elitext_order_instructions from anon,authenticated;
grant select,insert,update on public.elitext_order_instructions to authenticated;
