create or replace function public.elitext_refresh_invoice_financial_status(p_organization_id uuid,p_invoice_id uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_total bigint;v_paid bigint;v_refunded bigint;v_credited bigint;v_status text;
begin
 select total_cents,status into v_total,v_status from public.elitext_finance_invoices where organization_id=p_organization_id and id=p_invoice_id for update;
 if not found or v_status in ('Draft','Void') then return;end if;
 select coalesce(sum(amount_cents),0) into v_paid from public.elitext_finance_payments where organization_id=p_organization_id and invoice_id=p_invoice_id;
 select coalesce(sum(amount_cents),0) into v_refunded from public.elitext_finance_refunds where organization_id=p_organization_id and invoice_id=p_invoice_id;
 select coalesce(sum(total_cents),0) into v_credited from public.elitext_finance_credit_notes where organization_id=p_organization_id and invoice_id=p_invoice_id and status='Issued';
 v_paid:=greatest(0,v_paid-v_refunded);
 update public.elitext_finance_invoices set status=case when v_paid>=greatest(0,v_total-v_credited) then 'Paid' when v_paid>0 then 'Part Paid' else 'Issued' end,
  updated_at=now(),version=version+1,updated_by=p_actor
 where organization_id=p_organization_id and id=p_invoice_id and status not in ('Draft','Void');
end $$;
revoke all on function public.elitext_refresh_invoice_financial_status(uuid,uuid,uuid) from public,anon,authenticated;
