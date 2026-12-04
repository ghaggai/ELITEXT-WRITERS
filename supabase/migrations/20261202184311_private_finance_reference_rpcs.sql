alter function public.elitext_expense_supplier_refs(uuid) set schema private;
alter function public.elitext_invoice_client_refs(uuid) set schema private;
alter function private.elitext_expense_supplier_refs(uuid) set search_path=pg_catalog,public,pg_temp;
alter function private.elitext_invoice_client_refs(uuid) set search_path=pg_catalog,public,pg_temp;

create function public.elitext_expense_supplier_refs(p_organization_id uuid)
returns table(id uuid,name text,supplier_code text,active boolean)
language sql security invoker set search_path=pg_catalog,public,private,pg_temp
as $$ select * from private.elitext_expense_supplier_refs(p_organization_id) $$;

create function public.elitext_invoice_client_refs(p_organization_id uuid)
returns table(id uuid,name text)
language sql security invoker set search_path=pg_catalog,public,private,pg_temp
as $$ select * from private.elitext_invoice_client_refs(p_organization_id) $$;

revoke all on function public.elitext_expense_supplier_refs(uuid) from public,anon;
revoke all on function public.elitext_invoice_client_refs(uuid) from public,anon;
grant execute on function public.elitext_expense_supplier_refs(uuid) to authenticated;
grant execute on function public.elitext_invoice_client_refs(uuid) to authenticated;
notify pgrst, 'reload schema';