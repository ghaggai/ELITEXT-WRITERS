-- V14 finance-to-ledger integration. Every source document posts inside its own transaction.
-- Source IDs are protected by the ledger's unique (organisation, source, source_id) index.

-- Dedicated KES control and revenue accounts. The existing 1100/4000/2400 accounts are USD.
create or replace function public.elitext_seed_finance_currency_accounts()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if new.code='1100' then
  insert into public.elitext_accounting_accounts(organization_id,code,name,account_type,currency,is_cash,is_system,created_by)
  values
   (new.organization_id,'1110','Accounts receivable (KES)','Asset','KES',false,true,new.created_by),
   (new.organization_id,'2410','Sales tax payable (KES)','Liability','KES',false,true,new.created_by),
   (new.organization_id,'4010','Writing services revenue (KES)','Revenue','KES',false,true,new.created_by)
  on conflict(organization_id,code) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_elitext_seed_finance_currency_accounts on public.elitext_accounting_accounts;
create trigger trg_elitext_seed_finance_currency_accounts
after insert on public.elitext_accounting_accounts
for each row execute function public.elitext_seed_finance_currency_accounts();

-- Backfill the three accounts for organisations whose chart was already seeded.
insert into public.elitext_accounting_accounts(organization_id,code,name,account_type,currency,is_cash,is_system,created_by)
select a.organization_id,v.code,v.name,v.account_type,v.currency,false,true,a.created_by
from public.elitext_accounting_accounts a
cross join (values
 ('1110','Accounts receivable (KES)','Asset','KES'),
 ('2410','Sales tax payable (KES)','Liability','KES'),
 ('4010','Writing services revenue (KES)','Revenue','KES')
) as v(code,name,account_type,currency)
where a.code='1100'
on conflict(organization_id,code) do nothing;

-- Finance managers can create journals only through the source-specific automatic workflows.
-- Manual journals still require accounting.post.
create or replace function public.elitext_post_accounting_journal(
 p_organization_id uuid,p_journal_number text,p_journal_date date,p_memo text,p_currency text,
 p_kes_per_usd numeric,p_source text,p_source_id text,p_lines jsonb
) returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;v_line jsonb;v_account public.elitext_accounting_accounts;
 v_ccy text;v_debit bigint;v_credit bigint;v_db bigint;v_cb bigint;
 v_total_debit bigint:=0;v_total_credit bigint:=0;v_count integer:=0;v_closed date;
 v_source text:=coalesce(nullif(trim(p_source),''),'manual');
begin
 if v_source in ('invoice','payment','credit_note','refund','expense','expense_payment','expense_reversal') then
  if not (public.elitext_has_permission(p_organization_id,'finance.manage') or public.elitext_has_permission(p_organization_id,'accounting.post')) then raise exception 'Permission denied: finance.manage or accounting.post' using errcode='42501';end if;
 elsif not public.elitext_has_permission(p_organization_id,'accounting.post') then
  raise exception 'Permission denied: accounting.post' using errcode='42501';
 end if;
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_journal_date is null or length(trim(coalesce(p_journal_number,'')))=0 or length(trim(coalesce(p_memo,'')))=0 then raise exception 'Journal number, date and memo are required';end if;
 if p_currency not in ('KES','USD') or p_kes_per_usd<=0 then raise exception 'Only KES and USD journals are currently supported';end if;
 if p_source_id is not null then
  select id into v_id from public.elitext_accounting_journals where organization_id=p_organization_id and source=v_source and source_id=p_source_id and reverses_id is null;
  if v_id is not null then return v_id;end if;
 end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<2 then raise exception 'A journal requires at least two lines';end if;
 select closed_through into v_closed from public.elitext_accounting_periods where organization_id=p_organization_id;
 if v_closed is not null and p_journal_date<=v_closed then raise exception 'Books are closed through %',v_closed;end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.elitext_accounting_accounts where organization_id=p_organization_id and code=v_line->>'account_code' and active for share;
  if not found then raise exception 'Unknown or inactive account %',v_line->>'account_code';end if;
  v_ccy:=coalesce(v_line->>'currency',v_account.currency,p_currency);
  if v_ccy not in ('KES','USD') then raise exception 'Only KES and USD journal lines are currently supported';end if;
  if v_account.currency is not null and v_account.currency<>v_ccy then raise exception 'Account % only accepts %',v_account.code,v_account.currency;end if;
  v_debit:=coalesce((v_line->>'debit_cents')::bigint,0);v_credit:=coalesce((v_line->>'credit_cents')::bigint,0);
  if v_debit<0 or v_credit<0 or (v_debit=0 and v_credit=0) or (v_debit>0 and v_credit>0) then raise exception 'Each journal line needs exactly one positive side';end if;
  v_db:=case when v_debit=0 then 0 when v_ccy='KES' then v_debit else round(v_debit*p_kes_per_usd)::bigint end;
  v_cb:=case when v_credit=0 then 0 when v_ccy='KES' then v_credit else round(v_credit*p_kes_per_usd)::bigint end;
  v_total_debit:=v_total_debit+v_db;v_total_credit:=v_total_credit+v_cb;v_count:=v_count+1;
 end loop;
 if v_count<2 or v_total_debit=0 or v_total_debit<>v_total_credit then raise exception 'Journal is not balanced in KES base currency (debits %, credits %)',v_total_debit,v_total_credit;end if;
 insert into public.elitext_accounting_journals(organization_id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status,created_by)
 values(p_organization_id,trim(p_journal_number),p_journal_date,trim(p_memo),p_currency,p_kes_per_usd,v_source,p_source_id,'pending',auth.uid()) returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.elitext_accounting_accounts where organization_id=p_organization_id and code=v_line->>'account_code';
  v_ccy:=coalesce(v_line->>'currency',v_account.currency,p_currency);v_debit:=coalesce((v_line->>'debit_cents')::bigint,0);v_credit:=coalesce((v_line->>'credit_cents')::bigint,0);
  v_db:=case when v_debit=0 then 0 when v_ccy='KES' then v_debit else round(v_debit*p_kes_per_usd)::bigint end;
  v_cb:=case when v_credit=0 then 0 when v_ccy='KES' then v_credit else round(v_credit*p_kes_per_usd)::bigint end;
  insert into public.elitext_accounting_journal_lines(organization_id,journal_id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo)
  values(p_organization_id,v_id,v_account.id,v_db,v_cb,v_debit,v_credit,v_ccy,nullif(v_line->>'memo',''));
 end loop;
 update public.elitext_accounting_journals set status='posted' where organization_id=p_organization_id and id=v_id;
 return v_id;
end $$;
revoke all on function public.elitext_post_accounting_journal(uuid,text,date,text,text,numeric,text,text,jsonb) from public,anon;
grant execute on function public.elitext_post_accounting_journal(uuid,text,date,text,text,numeric,text,text,jsonb) to authenticated;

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
create trigger trg_elitext_finance_invoice_ledger after update of status on public.elitext_finance_invoices for each row execute function public.elitext_finance_auto_post();
create trigger trg_elitext_finance_payment_ledger after insert on public.elitext_finance_payments for each row execute function public.elitext_finance_auto_post();
create trigger trg_elitext_finance_credit_note_ledger after update of status on public.elitext_finance_credit_notes for each row execute function public.elitext_finance_auto_post();
create trigger trg_elitext_finance_refund_ledger after insert on public.elitext_finance_refunds for each row execute function public.elitext_finance_auto_post();
create trigger trg_elitext_finance_expense_ledger after insert or update of status on public.elitext_finance_expenses for each row execute function public.elitext_finance_auto_post();
