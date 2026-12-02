-- Recalculate invoice balances from payments, refunds and issued credit notes.
create or replace function public.elitext_invoice_line_before()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_status text;v_gross bigint;
begin
 select status into v_status from public.elitext_finance_invoices where organization_id=new.organization_id and id=new.invoice_id for update;
 if new.legacy then return new;end if;
 if v_status is distinct from 'Draft' then raise exception 'Invoice lines are editable only while the invoice is a draft';end if;
 v_gross:=round(new.quantity*new.unit_price_cents)::bigint;
 if new.discount_cents>v_gross then raise exception 'Line discount exceeds the line gross amount';end if;
 new.line_subtotal_cents:=v_gross-new.discount_cents;
 new.line_tax_cents:=round(new.line_subtotal_cents*new.tax_rate/100)::bigint;
 new.line_total_cents:=new.line_subtotal_cents+new.line_tax_cents;
 return new;
end $$;

create or replace function public.elitext_issue_credit_note(p_organization_id uuid,p_invoice_id uuid,p_credit_number text,p_issue_date date,p_reason text,p_lines jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;v_invoice public.elitext_finance_invoices;v_line jsonb;v_no integer:=0;v_sub bigint:=0;v_tax bigint:=0;v_total bigint:=0;v_gross bigint;v_disc bigint;v_taxrate numeric;v_q numeric;v_price bigint;v_credited bigint;
begin
 if not public.elitext_has_permission(p_organization_id,'finance.manage') then raise exception 'Permission denied: finance.manage' using errcode='42501';end if;
 select * into v_invoice from public.elitext_finance_invoices where organization_id=p_organization_id and id=p_invoice_id and status in ('Issued','Part Paid','Paid') for update;
 if not found then raise exception 'Credit notes require an issued invoice';end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'Credit note requires at least one line';end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_q:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price_cents')::bigint;v_disc:=coalesce((v_line->>'discount_cents')::bigint,0);v_taxrate:=coalesce((v_line->>'tax_rate')::numeric,0);
  if v_q<=0 or v_price<0 or v_disc<0 or v_taxrate<0 or v_taxrate>100 then raise exception 'Invalid credit note line';end if;
  v_gross:=round(v_q*v_price)::bigint-v_disc;if v_gross<0 then raise exception 'Credit line discount exceeds gross';end if;
  v_sub:=v_sub+v_gross;v_tax:=v_tax+round(v_gross*v_taxrate/100)::bigint;v_no:=v_no+1;
 end loop;
 v_total:=v_sub+v_tax;
 select coalesce(sum(total_cents),0) into v_credited from public.elitext_finance_credit_notes where organization_id=p_organization_id and invoice_id=p_invoice_id and status='Issued';
 if v_total<=0 or v_credited+v_total>v_invoice.total_cents then raise exception 'Credit note exceeds the remaining invoice value';end if;
 insert into public.elitext_finance_credit_notes(organization_id,invoice_id,credit_number,issue_date,reason,currency,subtotal_cents,tax_cents,total_cents,status,created_by,updated_by)
 values(p_organization_id,p_invoice_id,trim(p_credit_number),p_issue_date,trim(p_reason),v_invoice.currency,v_sub,v_tax,v_total,'Draft',auth.uid(),auth.uid()) returning id into v_id;
 v_no:=0;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_no:=v_no+1;v_q:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price_cents')::bigint;v_disc:=coalesce((v_line->>'discount_cents')::bigint,0);v_taxrate:=coalesce((v_line->>'tax_rate')::numeric,0);v_gross:=round(v_q*v_price)::bigint-v_disc;
  insert into public.elitext_finance_credit_note_lines(organization_id,credit_note_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_subtotal_cents,line_tax_cents,line_total_cents,created_by)
  values(p_organization_id,v_id,v_no,trim(v_line->>'description'),v_q,v_price,v_disc,v_taxrate,v_gross,round(v_gross*v_taxrate/100)::bigint,v_gross+round(v_gross*v_taxrate/100)::bigint,auth.uid());
 end loop;
 update public.elitext_finance_credit_notes set status='Issued',updated_by=auth.uid(),updated_at=now(),version=version+1 where organization_id=p_organization_id and id=v_id;
 return v_id;
end $$;
revoke all on function public.elitext_issue_credit_note(uuid,uuid,text,date,text,jsonb) from public,anon;
grant execute on function public.elitext_issue_credit_note(uuid,uuid,text,date,text,jsonb) to authenticated;

create or replace function public.elitext_refresh_invoice_financial_status(p_organization_id uuid,p_invoice_id uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_total bigint;v_paid bigint;v_credits bigint;v_status text;
begin
 select total_cents,status into v_total,v_status from public.elitext_finance_invoices where organization_id=p_organization_id and id=p_invoice_id for update;
 if not found or v_status in ('Draft','Void') then return;end if;
 select coalesce(sum(amount_cents),0) into v_paid from public.elitext_finance_payments where organization_id=p_organization_id and invoice_id=p_invoice_id;
 select coalesce(sum(amount_cents),0) into v_credits from public.elitext_finance_refunds where organization_id=p_organization_id and invoice_id=p_invoice_id;
 select v_credits+coalesce(sum(total_cents),0) into v_credits from public.elitext_finance_credit_notes where organization_id=p_organization_id and invoice_id=p_invoice_id and status='Issued';
 v_paid:=greatest(0,v_paid-v_credits);
 update public.elitext_finance_invoices set status=case when v_paid>=v_total then 'Paid' when v_paid>0 then 'Part Paid' else 'Issued' end,
  updated_at=now(),version=version+1,updated_by=p_actor
 where organization_id=p_organization_id and id=p_invoice_id and status not in ('Draft','Void');
end $$;
revoke all on function public.elitext_refresh_invoice_financial_status(uuid,uuid,uuid) from public,anon,authenticated;

create or replace function public.elitext_validate_finance_payment()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_invoice public.elitext_finance_invoices;v_paid bigint;v_refunded bigint;v_credited bigint;
begin
 select * into v_invoice from public.elitext_finance_invoices where organization_id=new.organization_id and id=new.invoice_id for update;
 if not found then raise exception 'Invoice not found';end if;
 if v_invoice.currency<>new.currency then raise exception 'Payment currency must match the invoice currency';end if;
 if v_invoice.status in ('Draft','Void') then raise exception 'Payments can only be recorded against issued invoices';end if;
 select coalesce(sum(amount_cents),0) into v_paid from public.elitext_finance_payments where organization_id=new.organization_id and invoice_id=new.invoice_id;
 select coalesce(sum(amount_cents),0) into v_refunded from public.elitext_finance_refunds where organization_id=new.organization_id and invoice_id=new.invoice_id;
 select coalesce(sum(total_cents),0) into v_credited from public.elitext_finance_credit_notes where organization_id=new.organization_id and invoice_id=new.invoice_id and status='Issued';
 if v_paid-v_refunded+new.amount_cents>v_invoice.total_cents-v_credited then raise exception 'Payment exceeds the outstanding invoice balance';end if;
 return new;
end $$;

create or replace function public.elitext_refresh_invoice_payment_status()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform public.elitext_refresh_invoice_financial_status(new.organization_id,new.invoice_id,new.recorded_by);
 insert into public.elitext_admin_audit_events(organization_id,entity_type,entity_id,action,actor_user_id,details)
 values(new.organization_id,'invoice',new.invoice_id,'payment_recorded',new.recorded_by,jsonb_build_object('payment_id',new.id,'amount_cents',new.amount_cents,'currency',new.currency,'reference',new.reference));
 return new;
end $$;

create or replace function public.elitext_refresh_invoice_refund_status()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform public.elitext_refresh_invoice_financial_status(new.organization_id,new.invoice_id,new.created_by);
 return new;
end $$;
drop trigger if exists elitext_finance_refund_status on public.elitext_finance_refunds;
create trigger elitext_finance_refund_status after insert on public.elitext_finance_refunds for each row execute function public.elitext_refresh_invoice_refund_status();

create or replace function public.elitext_refresh_invoice_credit_status()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if old.status is distinct from new.status and new.status='Issued' then
  perform public.elitext_refresh_invoice_financial_status(new.organization_id,new.invoice_id,new.updated_by);
 end if;
 return new;
end $$;
drop trigger if exists elitext_finance_credit_status on public.elitext_finance_credit_notes;
create trigger elitext_finance_credit_status after update of status on public.elitext_finance_credit_notes for each row execute function public.elitext_refresh_invoice_credit_status();

create or replace function public.elitext_guard_bank_statement_line()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_recon public.elitext_accounting_bank_reconciliations;v_jl public.elitext_accounting_journal_lines;v_j public.elitext_accounting_journals;
begin
 select * into v_recon from public.elitext_accounting_bank_reconciliations where organization_id=new.organization_id and id=new.reconciliation_id and status='Draft';
 if not found then raise exception 'Bank statement lines can only be added or matched in a draft reconciliation';end if;
 if tg_op='INSERT' then
  if new.status<>'Unmatched' or new.matched_journal_line_id is not null or new.created_by<>auth.uid() or new.statement_date>v_recon.statement_date then raise exception 'New statement lines must be unmatched and dated no later than the statement';end if;
 else
  if old.status<>'Unmatched' or new.status<>'Matched' or new.id<>old.id or new.organization_id<>old.organization_id
   or new.reconciliation_id<>old.reconciliation_id or new.statement_date<>old.statement_date or new.description<>old.description
   or new.reference is distinct from old.reference or new.amount_cents<>old.amount_cents or new.created_by<>old.created_by or new.matched_journal_line_id is null then raise exception 'Matched statement lines are immutable';end if;
  select * into v_jl from public.elitext_accounting_journal_lines where organization_id=new.organization_id and id=new.matched_journal_line_id;
  select * into v_j from public.elitext_accounting_journals where organization_id=new.organization_id and id=v_jl.journal_id and status='posted';
  if v_j.id is null or v_j.journal_date>v_recon.statement_date or v_jl.account_id<>v_recon.account_id or v_jl.currency<>v_recon.currency
   or (new.amount_cents>0 and v_jl.debit_original_cents<>new.amount_cents)
   or (new.amount_cents<0 and v_jl.credit_original_cents<>abs(new.amount_cents)) then raise exception 'Matched journal line does not agree with the statement item';end if;
 end if;
 return new;
end $$;
