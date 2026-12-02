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
