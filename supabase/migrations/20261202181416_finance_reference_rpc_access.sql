-- Narrow reference-data access for invoice and expense forms.
drop policy if exists elitext_finance_suppliers_desktop_read_v14 on public.elitext_finance_suppliers;
create policy elitext_finance_suppliers_desktop_read_v14 on public.elitext_finance_suppliers for select to authenticated
 using (public.elitext_has_permission(organization_id,'suppliers.view') or public.elitext_has_permission(organization_id,'suppliers.edit'));

create or replace function public.elitext_invoice_client_refs(p_organization_id uuid)
returns table(id uuid,name text)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null or not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 if not (
  public.elitext_has_permission(p_organization_id,'invoices.view')
  or public.elitext_has_permission(p_organization_id,'invoices.edit')
  or public.elitext_has_permission(p_organization_id,'payments.view')
  or public.elitext_has_permission(p_organization_id,'payments.edit')
 ) then raise exception 'Permission denied: invoice client references' using errcode='42501'; end if;
 return query select c.id,c.name from public.elitext_clients c
  where c.organization_id=p_organization_id and c.deleted_at is null order by c.name;
end $$;
revoke all on function public.elitext_invoice_client_refs(uuid) from public,anon;
grant execute on function public.elitext_invoice_client_refs(uuid) to authenticated;

create or replace function public.elitext_expense_supplier_refs(p_organization_id uuid)
returns table(id uuid,name text,supplier_code text,active boolean)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null or not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 if not (
  public.elitext_has_permission(p_organization_id,'expenses.submit')
  or public.elitext_has_permission(p_organization_id,'expenses.approve')
  or public.elitext_has_permission(p_organization_id,'expenses.approve_final')
  or public.elitext_has_permission(p_organization_id,'expenses.pay')
  or public.elitext_has_permission(p_organization_id,'expenses.configure')
 ) then raise exception 'Permission denied: expense supplier references' using errcode='42501'; end if;
 return query select s.id,s.name,s.supplier_code,s.active from public.elitext_finance_suppliers s
  where s.organization_id=p_organization_id and s.active order by s.name;
end $$;
revoke all on function public.elitext_expense_supplier_refs(uuid) from public,anon;
grant execute on function public.elitext_expense_supplier_refs(uuid) to authenticated;

drop policy if exists elitext_memberships_production_read_v14 on public.elitext_memberships;
create policy elitext_memberships_production_read_v14 on public.elitext_memberships for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or public.elitext_has_permission(organization_id,'orders.assign')
 );
