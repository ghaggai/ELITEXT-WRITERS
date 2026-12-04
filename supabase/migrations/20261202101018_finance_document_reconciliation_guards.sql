-- Guard credit-note issue, bank reconciliation state transitions, and concurrent refunds.
create or replace function public.elitext_guard_finance_refund()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_payment public.elitext_finance_payments;v_refunded bigint;
begin
 select * into v_payment from public.elitext_finance_payments where organization_id=new.organization_id and id=new.payment_id and invoice_id=new.invoice_id for update;
 if not found or v_payment.currency<>new.currency then raise exception 'Refund payment or currency does not match';end if;
 select coalesce(sum(amount_cents),0) into v_refunded from public.elitext_finance_refunds where organization_id=new.organization_id and payment_id=new.payment_id;
 if v_refunded+new.amount_cents>v_payment.amount_cents then raise exception 'Refund exceeds the original payment balance';end if;
 return new;
end $$;

create or replace function public.elitext_guard_credit_note_issue()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_count integer;v_sub bigint;v_tax bigint;v_total bigint;v_invoice_total bigint;v_credited bigint;
begin
 if old.status='Draft' and new.status='Issued' then
  select count(*),coalesce(sum(line_subtotal_cents),0),coalesce(sum(line_tax_cents),0),coalesce(sum(line_total_cents),0)
   into v_count,v_sub,v_tax,v_total from public.elitext_finance_credit_note_lines where organization_id=old.organization_id and credit_note_id=old.id;
  if v_count=0 or v_sub<>new.subtotal_cents or v_tax<>new.tax_cents or v_total<>new.total_cents then raise exception 'Credit note cannot be issued until its line items and totals are complete';end if;
  select total_cents into v_invoice_total from public.elitext_finance_invoices where organization_id=old.organization_id and id=old.invoice_id for update;
  select coalesce(sum(total_cents),0) into v_credited from public.elitext_finance_credit_notes where organization_id=old.organization_id and invoice_id=old.invoice_id and status='Issued' and id<>old.id;
  if v_credited+new.total_cents>v_invoice_total then raise exception 'Issued credit notes exceed the invoice value';end if;
 elsif old.status<>'Draft' then
  raise exception 'Issued credit notes are immutable';
 end if;
 return new;
end $$;
drop trigger if exists elitext_guard_credit_note_issue on public.elitext_finance_credit_notes;
create trigger elitext_guard_credit_note_issue before update of status on public.elitext_finance_credit_notes for each row execute function public.elitext_guard_credit_note_issue();

create or replace function public.elitext_guard_bank_reconciliation()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_account public.elitext_accounting_accounts;v_unmatched integer;v_statement bigint;v_ledger bigint;
begin
 if tg_op='INSERT' then
  select * into v_account from public.elitext_accounting_accounts where organization_id=new.organization_id and id=new.account_id and active;
  if not found or v_account.is_cash is not true or (v_account.currency is not null and v_account.currency<>new.currency) then raise exception 'Reconciliation requires an active cash or bank account in the selected currency';end if;
  return new;
 end if;
 if old.status<>'Draft' or new.status<>'Completed' or new.id<>old.id or new.organization_id<>old.organization_id
  or new.account_id<>old.account_id or new.statement_date<>old.statement_date or new.opening_balance_cents<>old.opening_balance_cents
  or new.closing_balance_cents<>old.closing_balance_cents or new.currency<>old.currency or new.created_by<>old.created_by
  or new.created_at<>old.created_at or new.version<>old.version+1 or new.completed_by<>auth.uid() or new.completed_at is null then
  raise exception 'Reconciliation records are immutable after completion';
 end if;
 select count(*) filter(where status<>'Matched'),coalesce(sum(amount_cents),0) into v_unmatched,v_statement
 from public.elitext_accounting_bank_statement_lines where organization_id=old.organization_id and reconciliation_id=old.id;
 if v_unmatched>0 or old.opening_balance_cents+v_statement<>old.closing_balance_cents then raise exception 'All statement lines must be matched and statement totals must agree';end if;
 select coalesce(sum(case when l.currency=old.currency then l.debit_original_cents-l.credit_original_cents else 0 end),0)
 into v_ledger from public.elitext_accounting_journal_lines l join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id
 where l.organization_id=old.organization_id and l.account_id=old.account_id and j.status='posted' and j.journal_date<=old.statement_date;
 if v_ledger<>old.closing_balance_cents then raise exception 'Statement closing balance does not match the ledger';end if;
 return new;
end $$;
drop trigger if exists elitext_guard_bank_reconciliation on public.elitext_accounting_bank_reconciliations;
create trigger elitext_guard_bank_reconciliation before insert or update on public.elitext_accounting_bank_reconciliations for each row execute function public.elitext_guard_bank_reconciliation();

create or replace function public.elitext_guard_bank_statement_line()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_recon public.elitext_accounting_bank_reconciliations;v_jl public.elitext_accounting_journal_lines;v_j public.elitext_accounting_journals;
begin
 select * into v_recon from public.elitext_accounting_bank_reconciliations where organization_id=new.organization_id and id=new.reconciliation_id and status='Draft';
 if not found then raise exception 'Bank statement lines can only be added or matched in a draft reconciliation';end if;
 if tg_op='INSERT' then
  if new.status<>'Unmatched' or new.matched_journal_line_id is not null or new.created_by<>auth.uid() then raise exception 'New statement lines must start unmatched';end if;
 else
  if old.status<>'Unmatched' or new.status<>'Matched' or new.id<>old.id or new.organization_id<>old.organization_id
   or new.reconciliation_id<>old.reconciliation_id or new.statement_date<>old.statement_date or new.description<>old.description
   or new.reference is distinct from old.reference or new.amount_cents<>old.amount_cents or new.created_by<>old.created_by
   or new.matched_journal_line_id is null then raise exception 'Matched statement lines are immutable';end if;
  select * into v_jl from public.elitext_accounting_journal_lines where organization_id=new.organization_id and id=new.matched_journal_line_id;
  select * into v_j from public.elitext_accounting_journals where organization_id=new.organization_id and id=v_jl.journal_id and status='posted';
  if v_j.id is null or v_jl.account_id<>v_recon.account_id or v_jl.currency<>v_recon.currency
   or (new.amount_cents>0 and v_jl.debit_original_cents<>new.amount_cents)
   or (new.amount_cents<0 and v_jl.credit_original_cents<>abs(new.amount_cents)) then raise exception 'Matched journal line does not agree with the statement item';end if;
 end if;
 return new;
end $$;
drop trigger if exists elitext_guard_bank_statement_line on public.elitext_accounting_bank_statement_lines;
create trigger elitext_guard_bank_statement_line before insert or update on public.elitext_accounting_bank_statement_lines for each row execute function public.elitext_guard_bank_statement_line();
revoke all on function public.elitext_guard_credit_note_issue() from public,anon,authenticated;
revoke all on function public.elitext_guard_bank_reconciliation() from public,anon,authenticated;
revoke all on function public.elitext_guard_bank_statement_line() from public,anon,authenticated;
