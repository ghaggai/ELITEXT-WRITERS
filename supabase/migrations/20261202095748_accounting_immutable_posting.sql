-- Keep journal posting SECURITY INVOKER. The database itself enforces the pending -> posted transition and balancing.
alter table public.elitext_accounting_journals drop constraint if exists elitext_accounting_journals_status_check;
alter table public.elitext_accounting_journals add constraint elitext_accounting_journals_status_check check(status in ('pending','posted','reversed'));
drop policy if exists accounting_journals_insert on public.elitext_accounting_journals;
create policy accounting_journals_insert on public.elitext_accounting_journals for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.post') and created_by=auth.uid() and status='pending');
drop policy if exists accounting_journals_update on public.elitext_accounting_journals;
create policy accounting_journals_update on public.elitext_accounting_journals for update to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.post') and created_by=auth.uid() and status='pending')
 with check(public.elitext_has_permission(organization_id,'accounting.post') and created_by=auth.uid() and status='posted');
drop policy if exists accounting_lines_insert on public.elitext_accounting_journal_lines;
create policy accounting_lines_insert on public.elitext_accounting_journal_lines for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.post') and exists(
  select 1 from public.elitext_accounting_journals j where j.organization_id=elitext_accounting_journal_lines.organization_id
   and j.id=elitext_accounting_journal_lines.journal_id and j.created_by=auth.uid() and j.status='pending'));
grant insert,update(status) on public.elitext_accounting_journals to authenticated;
grant insert on public.elitext_accounting_journal_lines to authenticated;
revoke update,delete on public.elitext_accounting_journal_lines from authenticated;
revoke delete on public.elitext_accounting_journals from authenticated;

create or replace function public.elitext_guard_accounting_journal_line()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_j public.elitext_accounting_journals; v_a public.elitext_accounting_accounts; v_expected_debit bigint; v_expected_credit bigint;
begin
 select * into v_j from public.elitext_accounting_journals where organization_id=new.organization_id and id=new.journal_id;
 if not found or v_j.status<>'pending' or v_j.created_by<>auth.uid() then raise exception 'Journal lines can only be added to your own pending journal'; end if;
 select * into v_a from public.elitext_accounting_accounts where organization_id=new.organization_id and id=new.account_id and active;
 if not found then raise exception 'Account not found or inactive'; end if;
 if v_a.currency is not null and v_a.currency<>new.currency then raise exception 'Account currency mismatch'; end if;
 v_expected_debit:=case when new.debit_original_cents=0 then 0 when new.currency='KES' then new.debit_original_cents else round(new.debit_original_cents*v_j.kes_per_usd)::bigint end;
 v_expected_credit:=case when new.credit_original_cents=0 then 0 when new.currency='KES' then new.credit_original_cents else round(new.credit_original_cents*v_j.kes_per_usd)::bigint end;
 if new.debit_base_cents<>v_expected_debit or new.credit_base_cents<>v_expected_credit then raise exception 'Base currency amount does not match the original amount and journal exchange rate'; end if;
 return new;
end $$;
drop trigger if exists elitext_guard_accounting_journal_line on public.elitext_accounting_journal_lines;
create trigger elitext_guard_accounting_journal_line before insert on public.elitext_accounting_journal_lines
for each row execute function public.elitext_guard_accounting_journal_line();

create or replace function public.elitext_guard_accounting_journal_update()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_count integer; v_debit bigint; v_credit bigint;
begin
 if old.status<>'pending' or new.status<>'posted'
  or new.id<>old.id or new.organization_id<>old.organization_id or new.journal_number<>old.journal_number
  or new.journal_date<>old.journal_date or new.memo<>old.memo or new.currency<>old.currency
  or new.kes_per_usd<>old.kes_per_usd or new.source<>old.source or new.source_id is distinct from old.source_id
  or new.reverses_id is distinct from old.reverses_id or new.created_by<>old.created_by or new.created_at<>old.created_at then
  raise exception 'Posted journals are immutable; create a correcting journal instead';
 end if;
 select count(*),coalesce(sum(debit_base_cents),0),coalesce(sum(credit_base_cents),0)
 into v_count,v_debit,v_credit from public.elitext_accounting_journal_lines
 where organization_id=old.organization_id and journal_id=old.id;
 if v_count<2 or v_debit=0 or v_debit<>v_credit then raise exception 'A journal must contain at least two lines and balance exactly in KES'; end if;
 return new;
end $$;
drop trigger if exists elitext_guard_accounting_journal_update on public.elitext_accounting_journals;
create trigger elitext_guard_accounting_journal_update before update on public.elitext_accounting_journals
for each row execute function public.elitext_guard_accounting_journal_update();

create or replace function public.elitext_post_accounting_journal(
 p_organization_id uuid,p_journal_number text,p_journal_date date,p_memo text,
 p_currency text,p_kes_per_usd numeric,p_source text,p_source_id text,p_lines jsonb
) returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid; v_line jsonb; v_account public.elitext_accounting_accounts;
 v_ccy text; v_debit bigint; v_credit bigint; v_db bigint; v_cb bigint;
 v_total_debit bigint:=0; v_total_credit bigint:=0; v_count integer:=0; v_closed date;
begin
 if not public.elitext_has_permission(p_organization_id,'accounting.post') then raise exception 'Permission denied: accounting.post' using errcode='42501'; end if;
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_journal_date is null or length(trim(coalesce(p_journal_number,'')))=0 or length(trim(coalesce(p_memo,'')))=0 then raise exception 'Journal number, date and memo are required'; end if;
 if p_currency not in ('KES','USD') or p_kes_per_usd<=0 then raise exception 'Only KES and USD journals are currently supported'; end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<2 then raise exception 'A journal requires at least two lines'; end if;
 select closed_through into v_closed from public.elitext_accounting_periods where organization_id=p_organization_id;
 if v_closed is not null and p_journal_date<=v_closed then raise exception 'Books are closed through %',v_closed; end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.elitext_accounting_accounts where organization_id=p_organization_id and code=v_line->>'account_code' and active for share;
  if not found then raise exception 'Unknown or inactive account %',v_line->>'account_code'; end if;
  v_ccy:=coalesce(v_line->>'currency',v_account.currency,p_currency);
  if v_ccy not in ('KES','USD') then raise exception 'Only KES and USD journal lines are currently supported'; end if;
  if v_account.currency is not null and v_account.currency<>v_ccy then raise exception 'Account % only accepts %',v_account.code,v_account.currency; end if;
  v_debit:=coalesce((v_line->>'debit_cents')::bigint,0);v_credit:=coalesce((v_line->>'credit_cents')::bigint,0);
  if v_debit<0 or v_credit<0 or (v_debit=0 and v_credit=0) or (v_debit>0 and v_credit>0) then raise exception 'Each journal line needs exactly one positive side'; end if;
  v_db:=case when v_debit=0 then 0 when v_ccy='KES' then v_debit else round(v_debit*p_kes_per_usd)::bigint end;
  v_cb:=case when v_credit=0 then 0 when v_ccy='KES' then v_credit else round(v_credit*p_kes_per_usd)::bigint end;
  v_total_debit:=v_total_debit+v_db;v_total_credit:=v_total_credit+v_cb;v_count:=v_count+1;
 end loop;
 if v_count<2 or v_total_debit=0 or v_total_debit<>v_total_credit then raise exception 'Journal is not balanced in KES base currency (debits %, credits %)',v_total_debit,v_total_credit; end if;
 insert into public.elitext_accounting_journals(organization_id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status,created_by)
 values(p_organization_id,trim(p_journal_number),p_journal_date,trim(p_memo),p_currency,p_kes_per_usd,coalesce(nullif(trim(p_source),''),'manual'),p_source_id,'pending',auth.uid()) returning id into v_id;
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
revoke all on function public.elitext_guard_accounting_journal_line() from public,anon,authenticated;
revoke all on function public.elitext_guard_accounting_journal_update() from public,anon,authenticated;
