create or replace function public.elitext_finance_auto_post()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare
 v_org uuid;v_id uuid;v_currency text;v_date date;v_amount bigint;v_sub bigint;v_tax bigint;
 v_source text;v_number text;v_memo text;v_rate numeric:=1;v_ar text;v_revenue text;v_tax_account text;
 v_cash text;v_expense text;v_lines jsonb;v_payment public.elitext_finance_payments;v_original public.elitext_accounting_journals;
begin
 v_org:=new.organization_id;
 if tg_table_name='elitext_finance_invoices' then
  if tg_op<>'UPDATE' or old.status is distinct from 'Draft' or new.status<>'Issued' then return new;end if;
  v_id:=new.id;v_currency:=new.currency;v_date:=new.issue_date;v_amount:=new.total_cents;v_sub:=new.subtotal_cents;v_tax:=new.tax_cents;
  v_source:='invoice';v_number:='FIN-INV-'||substr(replace(v_id::text,'-',''),1,20);v_memo:='Invoice '||new.invoice_number;
  v_ar:=case v_currency when 'USD' then '1100' when 'KES' then '1110' else null end;
  v_revenue:=case v_currency when 'USD' then '4000' when 'KES' then '4010' else null end;
  v_tax_account:=case v_currency when 'USD' then '2400' when 'KES' then '2410' else null end;
  if v_currency not in ('USD','KES') then raise exception 'Ledger posting currently supports KES and USD invoices only';end if;
  if v_amount<=0 then raise exception 'A zero-value invoice cannot be issued to the ledger';end if;
  v_lines:=jsonb_build_array(jsonb_build_object('account_code',v_ar,'debit_cents',v_amount,'credit_cents',0,'currency',v_currency,'memo','Accounts receivable'));
  if v_sub>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code',v_revenue,'debit_cents',0,'credit_cents',v_sub,'currency',v_currency,'memo','Service revenue'));end if;
  if v_tax>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code',v_tax_account,'debit_cents',0,'credit_cents',v_tax,'currency',v_currency,'memo','Sales tax payable'));end if;
 elsif tg_table_name='elitext_finance_payments' then
  if tg_op<>'INSERT' then return new;end if;
  select * into v_payment from public.elitext_finance_payments where organization_id=v_org and id=new.id;
  select currency into v_currency from public.elitext_finance_invoices where organization_id=v_org and id=new.invoice_id;
  if v_currency not in ('USD','KES') then raise exception 'Ledger posting currently supports KES and USD payments only';end if;
  v_id:=new.id;v_amount:=new.amount_cents;v_source:='payment';v_number:='FIN-PAY-'||substr(replace(v_id::text,'-',''),1,20);
  v_memo:='Payment '||new.reference;
  if v_currency='USD' then v_cash:='1010';
  elsif lower(new.method) like '%mpesa%' or lower(new.method) like '%m-pesa%' or lower(new.method) like '%mobile%' then v_cash:='1020';
  elsif lower(new.method) like '%cash%' then v_cash:='1040';
  else v_cash:='1030';end if;
  v_ar:='1110';if v_currency='USD' then v_ar:='1100';end if;
  v_lines:=jsonb_build_array(jsonb_build_object('account_code',v_cash,'debit_cents',v_amount,'credit_cents',0,'currency',v_currency,'memo','Cash received'),
   jsonb_build_object('account_code',v_ar,'debit_cents',0,'credit_cents',v_amount,'currency',v_currency,'memo','Accounts receivable'));
  v_date:=new.paid_at;
 elsif tg_table_name='elitext_finance_credit_notes' then
  if tg_op<>'UPDATE' or old.status is distinct from 'Draft' or new.status<>'Issued' then return new;end if;
  v_id:=new.id;v_currency:=new.currency;v_date:=new.issue_date;v_amount:=new.total_cents;v_sub:=new.subtotal_cents;v_tax:=new.tax_cents;
  if v_currency not in ('USD','KES') then raise exception 'Ledger posting currently supports KES and USD credit notes only';end if;
  v_source:='credit_note';v_number:='FIN-CRN-'||substr(replace(v_id::text,'-',''),1,20);v_memo:='Credit note '||new.credit_number;
  v_ar:=case v_currency when 'USD' then '1100' else '1110' end;
  v_revenue:=case v_currency when 'USD' then '4000' else '4010' end;
  v_tax_account:=case v_currency when 'USD' then '2400' else '2410' end;
  if v_amount<=0 then raise exception 'A zero-value credit note cannot be issued to the ledger';end if;
  v_lines:='[]'::jsonb;
  if v_sub>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code',v_revenue,'debit_cents',v_sub,'credit_cents',0,'currency',v_currency,'memo','Revenue reversal'));end if;
  if v_tax>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code',v_tax_account,'debit_cents',v_tax,'credit_cents',0,'currency',v_currency,'memo','Tax reversal'));end if;
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code',v_ar,'debit_cents',0,'credit_cents',v_amount,'currency',v_currency,'memo','Accounts receivable reduction'));
 elsif tg_table_name='elitext_finance_refunds' then
  if tg_op<>'INSERT' then return new;end if;
  v_id:=new.id;v_currency:=new.currency;v_date:=new.refunded_at;v_amount:=new.amount_cents;v_source:='refund';
  v_number:='FIN-REF-'||substr(replace(v_id::text,'-',''),1,20);v_memo:='Refund '||new.reference;
  if v_currency not in ('USD','KES') then raise exception 'Ledger posting currently supports KES and USD refunds only';end if;
  select method into v_memo from public.elitext_finance_payments where organization_id=v_org and id=new.payment_id;
  if v_currency='USD' then v_cash:='1010';
  elsif lower(new.method) like '%mpesa%' or lower(new.method) like '%m-pesa%' or lower(new.method) like '%mobile%' then v_cash:='1020';
  elsif lower(new.method) like '%cash%' then v_cash:='1040';
  else v_cash:='1030';end if;
  v_ar:=case v_currency when 'USD' then '1100' else '1110' end;
  v_lines:=jsonb_build_array(jsonb_build_object('account_code',v_ar,'debit_cents',v_amount,'credit_cents',0,'currency',v_currency,'memo','Customer refund'),
   jsonb_build_object('account_code',v_cash,'debit_cents',0,'credit_cents',v_amount,'currency',v_currency,'memo','Cash refunded'));
  v_memo:='Refund '||new.reference;
 elsif tg_table_name='elitext_finance_expenses' then
  if new.status='Cancelled' and tg_op='UPDATE' and old.status in ('Approved','Paid') then
   v_id:=new.id;
   select * into v_original from public.elitext_accounting_journals where organization_id=v_org and source='expense' and source_id=v_id::text and reverses_id is null;
   if found then
    select jsonb_agg(jsonb_build_object('account_code',a.code,'debit_cents',l.credit_original_cents,'credit_cents',l.debit_original_cents,'currency',l.currency,'memo','Expense cancellation reversal'))
     into v_lines from public.elitext_accounting_journal_lines l join public.elitext_accounting_accounts a on a.organization_id=l.organization_id and a.id=l.account_id where l.organization_id=v_org and l.journal_id=v_original.id;
    perform public.elitext_post_accounting_journal(v_org,'FIN-EXP-REV-'||substr(replace(v_id::text,'-',''),1,18),current_date,'Reversal of cancelled expense '||new.description,v_original.currency,v_original.kes_per_usd,'expense_reversal',v_id::text,v_lines);
   end if;
   return new;
  end if;
  if new.status not in ('Approved','Paid') then return new;end if;
  if tg_op='UPDATE' and old.status in ('Approved','Paid') and new.status=old.status then return new;end if;
  v_id:=new.id;v_currency:=new.currency;v_date:=new.expense_date;v_amount:=new.amount_cents;v_rate:=1;
  if v_currency not in ('USD','KES') then raise exception 'Ledger posting currently supports KES and USD expenses only';end if;
  if v_currency='USD' then select kes_per_usd into v_rate from public.elitext_accounting_exchange_rates where organization_id=v_org and effective_date<=v_date order by effective_date desc limit 1; if v_rate is null then raise exception 'No USD exchange rate effective on or before %',v_date;end if;end if;
  v_source:='expense';v_number:='FIN-EXP-'||substr(replace(v_id::text,'-',''),1,20);v_memo:='Expense: '||new.description;
  v_expense:=case when new.category ~ '^[0-9]{4}$' and exists(select 1 from public.elitext_accounting_accounts a where a.organization_id=v_org and a.code=new.category and a.active and a.account_type in ('Expense','Cost of Sales') and (a.currency is null or a.currency=v_currency)) then new.category else '6950' end;
  v_lines:=jsonb_build_array(jsonb_build_object('account_code',v_expense,'debit_cents',v_amount,'credit_cents',0,'currency',v_currency,'memo',new.description),
   jsonb_build_object('account_code','2000','debit_cents',0,'credit_cents',v_amount,'currency',v_currency,'memo','Accounts payable'));
  perform public.elitext_post_accounting_journal(v_org,v_number,v_date,v_memo,v_currency,v_rate,'expense',v_id::text,v_lines);
  if new.status='Paid' then
   if v_currency='USD' then v_cash:=coalesce(nullif(new.paid_from,''),'1010');
   else v_cash:=coalesce(nullif(new.paid_from,''),'1030');end if;
   v_lines:=jsonb_build_array(jsonb_build_object('account_code','2000','debit_cents',v_amount,'credit_cents',0,'currency',v_currency,'memo','Accounts payable settlement'),
    jsonb_build_object('account_code',v_cash,'debit_cents',0,'credit_cents',v_amount,'currency',v_currency,'memo','Expense payment'));
   perform public.elitext_post_accounting_journal(v_org,'FIN-EXP-PAY-'||substr(replace(v_id::text,'-',''),1,18),new.paid_at::date,'Payment of expense '||new.description,v_currency,v_rate,'expense_payment',v_id::text,v_lines);
  end if;
  return new;
 end if;
 if v_currency='USD' then
  select kes_per_usd into v_rate from public.elitext_accounting_exchange_rates where organization_id=v_org and effective_date<=v_date order by effective_date desc limit 1;
  if v_rate is null then raise exception 'No USD exchange rate effective on or before %',v_date;end if;
 end if;
 perform public.elitext_post_accounting_journal(v_org,v_number,v_date,v_memo,v_currency,v_rate,v_source,v_id::text,v_lines);
 return new;
end $$;

revoke all on function public.elitext_finance_auto_post() from public,anon,authenticated;
