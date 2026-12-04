alter table public.elitext_order_instructions
 drop constraint if exists elitext_order_instructions_length_check;
alter table public.elitext_order_instructions
 add constraint elitext_order_instructions_length_check check(char_length(instructions)<=12000);
drop policy if exists order_instructions_read on public.elitext_order_instructions;
create policy order_instructions_read on public.elitext_order_instructions for select to authenticated using(
 public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w
  join public.elitext_memberships m on m.organization_id=w.organization_id and m.user_id=w.assigned_to and m.active
  where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 )
);
drop policy if exists order_instructions_insert on public.elitext_order_instructions;
create policy order_instructions_insert on public.elitext_order_instructions for insert to authenticated with check(
 updated_by=auth.uid() and (public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w
  join public.elitext_memberships m on m.organization_id=w.organization_id and m.user_id=w.assigned_to and m.active
  where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 ))
);
drop policy if exists order_instructions_update on public.elitext_order_instructions;
create policy order_instructions_update on public.elitext_order_instructions for update to authenticated using(
 public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w
  join public.elitext_memberships m on m.organization_id=w.organization_id and m.user_id=w.assigned_to and m.active
  where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 )
) with check(updated_by=auth.uid() and (public.elitext_is_org_admin(organization_id) or exists(
  select 1 from public.elitext_order_workflows w
  join public.elitext_memberships m on m.organization_id=w.organization_id and m.user_id=w.assigned_to and m.active
  where w.organization_id=elitext_order_instructions.organization_id
   and w.order_id=elitext_order_instructions.order_id and w.assigned_to=auth.uid()
 )));
