-- V14.3 finance documents and bank reconciliation.
create table if not exists public.elitext_finance_invoice_lines (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,invoice_id uuid not null,line_no integer not null check(line_no>0),
 description text not null check(length(trim(description)) between 1 and 500),quantity numeric(12,3) not null check(quantity>0),
 unit_price_cents bigint not null check(unit_price_cents>=0),discount_cents bigint not null default 0 check(discount_cents>=0),
 tax_rate numeric(5,2) not null default 0 check(tax_rate between 0 and 100),
 line_subtotal_cents bigint not null default 0,line_tax_cents bigint not null default 0,line_total_cents bigint not null default 0,
 legacy boolean not null default false,created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,invoice_id,line_no),
 foreign key(organization_id,invoice_id) references public.elitext_finance_invoices(organization_id,id) on delete restrict
);
create index if not exists ix_elitext_invoice_lines_invoice on public.elitext_finance_invoice_lines(organization_id,invoice_id,line_no);
alter table public.elitext_finance_invoice_lines enable row level security;
create policy invoice_lines_read on public.elitext_finance_invoice_lines for select to authenticated
 using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy invoice_lines_insert on public.elitext_finance_invoice_lines for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid() and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft'));
create policy invoice_lines_update on public.elitext_finance_invoice_lines for update to authenticated
 using(public.elitext_has_permission(organization_id,'finance.manage') and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft'))
 with check(public.elitext_has_permission(organization_id,'finance.manage') and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft'));
create policy invoice_lines_delete on public.elitext_finance_invoice_lines for delete to authenticated
 using(public.elitext_has_permission(organization_id,'finance.manage') and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft'));
revoke all on public.elitext_finance_invoice_lines from anon,authenticated;
grant select,insert,update,delete on public.elitext_finance_invoice_lines to authenticated;

create or replace function public.elitext_invoice_line_before()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_status text;v_gross bigint;
begin
 select status into v_status from public.elitext_finance_invoices where organization_id=new.organization_id and id=new.invoice_id;
 if v_status is distinct from 'Draft' then raise exception 'Invoice lines are editable only while the invoice is a draft';end if;
 if new.legacy then return new;end if;
 v_gross:=round(new.quantity*new.unit_price_cents)::bigint;
 if new.discount_cents>v_gross then raise exception 'Line discount exceeds the line gross amount';end if;
 new.line_subtotal_cents:=v_gross-new.discount_cents;
 new.line_tax_cents:=round(new.line_subtotal_cents*new.tax_rate/100)::bigint;
 new.line_total_cents:=new.line_subtotal_cents+new.line_tax_cents;
 return new;
end $$;
create or replace function public.elitext_invoice_lines_rollup()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_org uuid;v_invoice uuid;v_sub bigint;v_tax bigint;v_total bigint;
begin
 v_org:=coalesce(new.organization_id,old.organization_id);v_invoice:=coalesce(new.invoice_id,old.invoice_id);
 if coalesce(new.legacy,false) or coalesce(old.legacy,false) then return coalesce(new,old);end if;
 select coalesce(sum(line_subtotal_cents),0),coalesce(sum(line_tax_cents),0),coalesce(sum(line_total_cents),0)
 into v_sub,v_tax,v_total from public.elitext_finance_invoice_lines where organization_id=v_org and invoice_id=v_invoice;
 update public.elitext_finance_invoices set subtotal_cents=v_sub,tax_cents=v_tax,total_cents=v_total,
  version=version+1,updated_at=now(),updated_by=auth.uid()
 where organization_id=v_org and id=v_invoice and status='Draft';
 return coalesce(new,old);
end $$;
drop trigger if exists elitext_invoice_line_before on public.elitext_finance_invoice_lines;
create trigger elitext_invoice_line_before before insert or update on public.elitext_finance_invoice_lines for each row execute function public.elitext_invoice_line_before();
drop trigger if exists elitext_invoice_lines_rollup on public.elitext_finance_invoice_lines;
create trigger elitext_invoice_lines_rollup after insert or update or delete on public.elitext_finance_invoice_lines for each row execute function public.elitext_invoice_lines_rollup();

-- Preserve existing single-line invoices as immutable legacy lines.
insert into public.elitext_finance_invoice_lines(organization_id,invoice_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_subtotal_cents,line_tax_cents,line_total_cents,legacy,created_by)
select i.organization_id,i.id,1,coalesce(nullif(i.description,''),'Legacy invoice line'),greatest(i.quantity,0.001),i.unit_price_cents,0,
 case when i.subtotal_cents>0 then least(100,round(i.tax_cents::numeric/i.subtotal_cents*100,2)) else 0 end,
 i.subtotal_cents,i.tax_cents,i.total_cents,true,i.created_by
from public.elitext_finance_invoices i
where not exists(select 1 from public.elitext_finance_invoice_lines l where l.organization_id=i.organization_id and l.invoice_id=i.id);

create or replace function public.elitext_guard_invoice_issue()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_count integer;v_sub bigint;v_tax bigint;v_total bigint;
begin
 if old.status='Draft' and new.status='Issued' then
  select count(*),coalesce(sum(line_subtotal_cents),0),coalesce(sum(line_tax_cents),0),coalesce(sum(line_total_cents),0)
  into v_count,v_sub,v_tax,v_total from public.elitext_finance_invoice_lines where organization_id=old.organization_id and invoice_id=old.id;
  if v_count=0 or v_sub<>new.subtotal_cents or v_tax<>new.tax_cents or v_total<>new.total_cents then raise exception 'Invoice cannot be issued until its line items and totals are complete';end if;
 end if;
 return new;
end $$;
drop trigger if exists elitext_guard_invoice_issue on public.elitext_finance_invoices;
create trigger elitext_guard_invoice_issue before update of status on public.elitext_finance_invoices for each row execute function public.elitext_guard_invoice_issue();

create or replace function public.elitext_create_invoice_with_lines(p_organization_id uuid,p_invoice jsonb,p_lines jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;v_line jsonb;v_no integer:=0;v_client uuid;v_currency text;
begin
 if not public.elitext_has_permission(p_organization_id,'finance.manage') then raise exception 'Permission denied: finance.manage' using errcode='42501';end if;
 if auth.uid() is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'Invoice requires at least one line item';end if;
 v_client:=(p_invoice->>'client_id')::uuid;v_currency:=p_invoice->>'currency';
 if not exists(select 1 from public.elitext_clients where organization_id=p_organization_id and id=v_client) then raise exception 'Client not found';end if;
 if v_currency not in ('KES','USD','GBP','EUR') then raise exception 'Unsupported invoice currency';end if;
 insert into public.elitext_finance_invoices(organization_id,invoice_number,client_id,issue_date,due_date,currency,description,quantity,unit_price_cents,subtotal_cents,tax_cents,total_cents,status,notes,created_by,updated_by)
 values(p_organization_id,trim(p_invoice->>'invoice_number'),v_client,(p_invoice->>'issue_date')::date,(p_invoice->>'due_date')::date,v_currency,
  coalesce(nullif(trim(p_invoice->>'description'),''),trim(p_lines->0->>'description')),1,0,0,0,0,'Draft',nullif(trim(p_invoice->>'notes'),''),auth.uid(),auth.uid())
 returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_no:=v_no+1;
  insert into public.elitext_finance_invoice_lines(organization_id,invoice_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,created_by)
  values(p_organization_id,v_id,v_no,trim(v_line->>'description'),(v_line->>'quantity')::numeric,(v_line->>'unit_price_cents')::bigint,coalesce((v_line->>'discount_cents')::bigint,0),coalesce((v_line->>'tax_rate')::numeric,0),auth.uid());
 end loop;
 return v_id;
end $$;
revoke all on function public.elitext_create_invoice_with_lines(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.elitext_create_invoice_with_lines(uuid,jsonb,jsonb) to authenticated;

create table if not exists public.elitext_finance_credit_notes (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,invoice_id uuid not null,credit_number text not null,
 issue_date date not null,reason text not null,currency text not null check(currency in ('KES','USD','GBP','EUR')),
 subtotal_cents bigint not null default 0,tax_cents bigint not null default 0,total_cents bigint not null default 0,
 status text not null default 'Draft' check(status in ('Draft','Issued','Void')),version bigint not null default 1,
 created_by uuid not null references auth.users(id),updated_by uuid not null references auth.users(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,credit_number),
 foreign key(organization_id,invoice_id) references public.elitext_finance_invoices(organization_id,id) on delete restrict
);
create table if not exists public.elitext_finance_credit_note_lines (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,credit_note_id uuid not null,line_no integer not null,
 description text not null,quantity numeric(12,3) not null check(quantity>0),unit_price_cents bigint not null check(unit_price_cents>=0),
 discount_cents bigint not null default 0 check(discount_cents>=0),tax_rate numeric(5,2) not null default 0 check(tax_rate between 0 and 100),
 line_subtotal_cents bigint not null default 0,line_tax_cents bigint not null default 0,line_total_cents bigint not null default 0,
 created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,credit_note_id,line_no),
 foreign key(organization_id,credit_note_id) references public.elitext_finance_credit_notes(organization_id,id) on delete restrict
);
alter table public.elitext_finance_credit_notes enable row level security;
alter table public.elitext_finance_credit_note_lines enable row level security;
create policy credit_notes_read on public.elitext_finance_credit_notes for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy credit_notes_insert on public.elitext_finance_credit_notes for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid() and updated_by=auth.uid());
create policy credit_notes_update on public.elitext_finance_credit_notes for update to authenticated using(public.elitext_has_permission(organization_id,'finance.manage') and status='Draft') with check(public.elitext_has_permission(organization_id,'finance.manage') and updated_by=auth.uid());
create policy credit_note_lines_read on public.elitext_finance_credit_note_lines for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy credit_note_lines_insert on public.elitext_finance_credit_note_lines for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid() and exists(select 1 from public.elitext_finance_credit_notes c where c.organization_id=elitext_finance_credit_note_lines.organization_id and c.id=elitext_finance_credit_note_lines.credit_note_id and c.status='Draft'));
revoke all on public.elitext_finance_credit_notes,public.elitext_finance_credit_note_lines from anon,authenticated;
grant select,insert,update on public.elitext_finance_credit_notes to authenticated;
grant select,insert on public.elitext_finance_credit_note_lines to authenticated;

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

create table if not exists public.elitext_finance_refunds (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,payment_id uuid not null,invoice_id uuid not null,
 amount_cents bigint not null check(amount_cents>0),currency text not null check(currency in ('KES','USD','GBP','EUR')),
 refunded_at date not null,method text not null,reference text not null,notes text,created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(organization_id,id),unique(organization_id,reference),
 foreign key(organization_id,payment_id) references public.elitext_finance_payments(organization_id,id) on delete restrict,
 foreign key(organization_id,invoice_id) references public.elitext_finance_invoices(organization_id,id) on delete restrict
);
alter table public.elitext_finance_refunds enable row level security;
create policy refunds_read on public.elitext_finance_refunds for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy refunds_insert on public.elitext_finance_refunds for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid());
revoke all on public.elitext_finance_refunds from anon,authenticated;
grant select,insert on public.elitext_finance_refunds to authenticated;
create or replace function public.elitext_guard_finance_refund()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_payment public.elitext_finance_payments;v_refunded bigint;
begin
 select * into v_payment from public.elitext_finance_payments where organization_id=new.organization_id and id=new.payment_id and invoice_id=new.invoice_id;
 if not found or v_payment.currency<>new.currency then raise exception 'Refund payment or currency does not match';end if;
 select coalesce(sum(amount_cents),0) into v_refunded from public.elitext_finance_refunds where organization_id=new.organization_id and payment_id=new.payment_id;
 if v_refunded+new.amount_cents>v_payment.amount_cents then raise exception 'Refund exceeds the original payment balance';end if;
 return new;
end $$;
drop trigger if exists elitext_guard_finance_refund on public.elitext_finance_refunds;
create trigger elitext_guard_finance_refund before insert on public.elitext_finance_refunds for each row execute function public.elitext_guard_finance_refund();

create table if not exists public.elitext_accounting_bank_reconciliations (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,account_id uuid not null,statement_date date not null,
 opening_balance_cents bigint not null,closing_balance_cents bigint not null,currency text not null check(currency in ('KES','USD')),
 status text not null default 'Draft' check(status in ('Draft','Completed')),version bigint not null default 1,
 created_by uuid not null references auth.users(id),completed_by uuid references auth.users(id),completed_at timestamptz,created_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,account_id) references public.elitext_accounting_accounts(organization_id,id) on delete restrict
);
create table if not exists public.elitext_accounting_bank_statement_lines (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,reconciliation_id uuid not null,statement_date date not null,
 description text not null,reference text,amount_cents bigint not null check(amount_cents<>0),matched_journal_line_id uuid,
 status text not null default 'Unmatched' check(status in ('Unmatched','Matched','Excluded')),created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,reconciliation_id) references public.elitext_accounting_bank_reconciliations(organization_id,id) on delete restrict,
 foreign key(matched_journal_line_id) references public.elitext_accounting_journal_lines(id) on delete restrict
);
create unique index if not exists ix_elitext_bank_matched_line on public.elitext_accounting_bank_statement_lines(organization_id,matched_journal_line_id) where matched_journal_line_id is not null;
create index if not exists ix_elitext_bank_recon_lines on public.elitext_accounting_bank_statement_lines(organization_id,reconciliation_id,statement_date);
alter table public.elitext_accounting_bank_reconciliations enable row level security;
alter table public.elitext_accounting_bank_statement_lines enable row level security;
create policy bank_recon_read on public.elitext_accounting_bank_reconciliations for select to authenticated using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.manage'));
create policy bank_recon_insert on public.elitext_accounting_bank_reconciliations for insert to authenticated with check(public.elitext_has_permission(organization_id,'accounting.manage') and created_by=auth.uid());
create policy bank_recon_update on public.elitext_accounting_bank_reconciliations for update to authenticated using(public.elitext_has_permission(organization_id,'accounting.manage') and status='Draft') with check(public.elitext_has_permission(organization_id,'accounting.manage'));
create policy bank_lines_read on public.elitext_accounting_bank_statement_lines for select to authenticated using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.manage'));
create policy bank_lines_insert on public.elitext_accounting_bank_statement_lines for insert to authenticated with check(public.elitext_has_permission(organization_id,'accounting.manage') and created_by=auth.uid() and exists(select 1 from public.elitext_accounting_bank_reconciliations r where r.organization_id=elitext_accounting_bank_statement_lines.organization_id and r.id=elitext_accounting_bank_statement_lines.reconciliation_id and r.status='Draft'));
create policy bank_lines_update on public.elitext_accounting_bank_statement_lines for update to authenticated using(public.elitext_has_permission(organization_id,'accounting.manage') and status='Unmatched') with check(public.elitext_has_permission(organization_id,'accounting.manage'));
revoke all on public.elitext_accounting_bank_reconciliations,public.elitext_accounting_bank_statement_lines from anon,authenticated;
grant select,insert,update on public.elitext_accounting_bank_reconciliations to authenticated;
grant select,insert,update on public.elitext_accounting_bank_statement_lines to authenticated;

create or replace function public.elitext_match_bank_statement_line(p_organization_id uuid,p_reconciliation_id uuid,p_statement_line_id uuid,p_journal_line_id uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_recon public.elitext_accounting_bank_reconciliations;v_line public.elitext_accounting_bank_statement_lines;v_jl public.elitext_accounting_journal_lines;v_j public.elitext_accounting_journals;v_account public.elitext_accounting_accounts;
begin
 if not public.elitext_has_permission(p_organization_id,'accounting.manage') then raise exception 'Permission denied: accounting.manage' using errcode='42501';end if;
 select * into v_recon from public.elitext_accounting_bank_reconciliations where organization_id=p_organization_id and id=p_reconciliation_id and status='Draft';
 select * into v_line from public.elitext_accounting_bank_statement_lines where organization_id=p_organization_id and id=p_statement_line_id and reconciliation_id=p_reconciliation_id and status='Unmatched';
 select * into v_jl from public.elitext_accounting_journal_lines where organization_id=p_organization_id and id=p_journal_line_id;
 if v_recon.id is null or v_line.id is null or v_jl.id is null then raise exception 'Reconciliation, statement line or journal line not found';end if;
 select * into v_j from public.elitext_accounting_journals where organization_id=p_organization_id and id=v_jl.journal_id and status='posted';
 select * into v_account from public.elitext_accounting_accounts where organization_id=p_organization_id and id=v_recon.account_id;
 if v_j.id is null or v_jl.account_id<>v_recon.account_id or v_jl.currency<>v_recon.currency or v_account.is_cash is not true or (v_account.currency is not null and v_account.currency<>v_recon.currency) then raise exception 'Journal line does not belong to the selected cash or bank account';end if;
 if (v_line.amount_cents>0 and v_jl.debit_original_cents<>v_line.amount_cents) or (v_line.amount_cents<0 and v_jl.credit_original_cents<>abs(v_line.amount_cents)) then raise exception 'Statement amount does not match the journal line';end if;
 update public.elitext_accounting_bank_statement_lines set status='Matched',matched_journal_line_id=p_journal_line_id where organization_id=p_organization_id and id=p_statement_line_id;
end $$;
revoke all on function public.elitext_match_bank_statement_line(uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.elitext_match_bank_statement_line(uuid,uuid,uuid,uuid) to authenticated;

create or replace function public.elitext_complete_bank_reconciliation(p_organization_id uuid,p_reconciliation_id uuid)
returns public.elitext_accounting_bank_reconciliations language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.elitext_accounting_bank_reconciliations;v_count integer;v_statement bigint;v_ledger bigint;
begin
 if not public.elitext_has_permission(p_organization_id,'accounting.manage') then raise exception 'Permission denied: accounting.manage' using errcode='42501';end if;
 select * into v from public.elitext_accounting_bank_reconciliations where organization_id=p_organization_id and id=p_reconciliation_id and status='Draft' for update;
 if not found then raise exception 'Draft reconciliation not found';end if;
 select count(*) filter(where status<>'Matched'),coalesce(sum(amount_cents),0) into v_count,v_statement from public.elitext_accounting_bank_statement_lines where organization_id=p_organization_id and reconciliation_id=p_reconciliation_id;
 if v_count>0 then raise exception 'Every bank statement line must be matched before completing reconciliation';end if;
 if v.opening_balance_cents+v_statement<>v.closing_balance_cents then raise exception 'Statement opening balance plus transactions does not equal closing balance';end if;
 select coalesce(sum(case when l.currency=v.currency then l.debit_original_cents-l.credit_original_cents else 0 end),0)
 into v_ledger from public.elitext_accounting_journal_lines l join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id
 where l.organization_id=p_organization_id and l.account_id=v.account_id and j.status='posted' and j.journal_date<=v.statement_date;
 if v_ledger<>v.closing_balance_cents then raise exception 'Bank statement closing balance does not match the ledger balance. Ledger %, statement %',v_ledger,v.closing_balance_cents;end if;
 update public.elitext_accounting_bank_reconciliations set status='Completed',completed_by=auth.uid(),completed_at=now(),version=version+1 where organization_id=p_organization_id and id=p_reconciliation_id returning * into v;
 return v;
end $$;
revoke all on function public.elitext_complete_bank_reconciliation(uuid,uuid) from public,anon;
grant execute on function public.elitext_complete_bank_reconciliation(uuid,uuid) to authenticated;
