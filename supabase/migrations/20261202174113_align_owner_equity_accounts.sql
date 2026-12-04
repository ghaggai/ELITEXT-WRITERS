insert into public.elitext_accounting_accounts(organization_id,code,name,account_type,currency,is_cash,is_system,active,created_by)
select o.id,'3210','Dividends distributed','Equity',null,false,true,true,
 (select m.user_id from public.elitext_memberships m where m.organization_id=o.id and m.active and m.role='owner' order by m.created_at limit 1)
from public.elitext_organizations o
where not exists(select 1 from public.elitext_accounting_accounts a where a.organization_id=o.id and a.code='3210');
insert into public.elitext_accounting_accounts(organization_id,code,name,account_type,currency,is_cash,is_system,active,created_by)
select o.id,'2280','Dividend withholding tax payable','Liability',null,false,true,true,
 (select m.user_id from public.elitext_memberships m where m.organization_id=o.id and m.active and m.role='owner' order by m.created_at limit 1)
from public.elitext_organizations o
where not exists(select 1 from public.elitext_accounting_accounts a where a.organization_id=o.id and a.code='2280');

create or replace function public.elitext_record_owner_distribution(
 p_organization_id uuid,p_date date,p_gross_cents bigint,p_wht_cents bigint,p_currency text,
 p_paid_from text,p_reference text,p_note text
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_account public.elitext_accounting_accounts;v_drawings public.elitext_accounting_accounts;v_wht public.elitext_accounting_accounts;
 v_rate numeric;v_closed date;v_balance bigint;v_net bigint;v_id uuid;v_journal uuid;v_journal_no text;
 v_gross_base bigint;v_net_base bigint;v_wht_base bigint;v_owner public.elitext_owner_profiles;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';end if;
 if not public.elitext_has_permission(p_organization_id,'owner.manage') then raise exception 'Permission denied: owner.manage' using errcode='42501';end if;
 select * into v_owner from public.elitext_owner_profiles where organization_id=p_organization_id and user_id=auth.uid();
 if not found then raise exception 'Configure the owner identity before recording a distribution';end if;
 if p_date is null or p_date>current_date then raise exception 'Enter a valid payment date that is not in the future';end if;
 select closed_through into v_closed from public.elitext_accounting_periods where organization_id=p_organization_id;
 if v_closed is not null and p_date<=v_closed then raise exception 'The accounting books are closed through %',v_closed;end if;
 if p_currency not in ('KES','USD') then raise exception 'Choose KES or USD';end if;
 if p_gross_cents is null or p_gross_cents<=0 or p_wht_cents<0 or p_wht_cents>p_gross_cents then raise exception 'Invalid gross or withholding amount';end if;
 v_net:=p_gross_cents-p_wht_cents;if v_net<=0 then raise exception 'Net distribution must be greater than zero';end if;
 if nullif(trim(coalesce(p_reference,'')),'') is null then raise exception 'Payment reference is required';end if;
 select * into v_account from public.elitext_accounting_accounts where organization_id=p_organization_id and code=p_paid_from and active and is_cash;
 if not found then raise exception 'Choose an active cash or bank account';end if;
 if v_account.currency is not null and v_account.currency<>p_currency then raise exception 'Selected account only accepts %',v_account.currency;end if;
 select kes_per_usd into v_rate from public.elitext_accounting_exchange_rates where organization_id=p_organization_id and effective_date<=p_date order by effective_date desc limit 1;
 if v_rate is null or v_rate<=0 then raise exception 'Add an exchange rate on or before the payment date';end if;
 select coalesce(sum(l.debit_original_cents-l.credit_original_cents),0) into v_balance
 from public.elitext_accounting_journal_lines l join public.elitext_accounting_journals j
 on j.organization_id=l.organization_id and j.id=l.journal_id
 where l.organization_id=p_organization_id and l.account_id=v_account.id and l.currency=p_currency and j.status='posted';
 if v_balance<v_net then raise exception 'Ledger balance is insufficient. Available: % cents',v_balance;end if;
 select * into v_drawings from public.elitext_accounting_accounts where organization_id=p_organization_id and code='3210' and active;
 select * into v_wht from public.elitext_accounting_accounts where organization_id=p_organization_id and code='2280' and active;
 if v_drawings.id is null or (p_wht_cents>0 and v_wht.id is null) then raise exception 'Owner distribution ledger accounts are not configured';end if;
 insert into public.elitext_owner_distributions(organization_id,owner_user_id,distribution_date,gross_cents,wht_cents,net_cents,currency,paid_from,reference,note,recorded_by)
 values(p_organization_id,auth.uid(),p_date,p_gross_cents,p_wht_cents,v_net,p_currency,p_paid_from,trim(p_reference),nullif(trim(coalesce(p_note,'')),''),auth.uid())
 returning id into v_id;
 v_journal_no:='OWN-'||to_char(p_date,'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 v_gross_base:=case when p_currency='KES' then p_gross_cents else round(p_gross_cents*v_rate)::bigint end;
 v_net_base:=case when p_currency='KES' then v_net else round(v_net*v_rate)::bigint end;
 v_wht_base:=v_gross_base-v_net_base;
 insert into public.elitext_accounting_journals(organization_id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status,created_by)
 values(p_organization_id,v_journal_no,p_date,'Owner distribution · '||trim(p_reference),p_currency,v_rate,'owner_distribution',v_id::text,'posted',auth.uid()) returning id into v_journal;
 insert into public.elitext_accounting_journal_lines(organization_id,journal_id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo)
 values(p_organization_id,v_journal,v_drawings.id,v_gross_base,0,p_gross_cents,0,p_currency,'Owner drawings');
 insert into public.elitext_accounting_journal_lines(organization_id,journal_id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo)
 values(p_organization_id,v_journal,v_account.id,0,v_net_base,0,v_net,p_currency,'Owner distribution paid from '||p_paid_from);
 if p_wht_cents>0 then
  insert into public.elitext_accounting_journal_lines(organization_id,journal_id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo)
  values(p_organization_id,v_journal,v_wht.id,0,v_wht_base,0,p_wht_cents,p_currency,'Owner distribution withholding payable');
 end if;
 update public.elitext_owner_distributions set journal_id=v_journal where organization_id=p_organization_id and id=v_id;
 return jsonb_build_object('distribution_id',v_id,'journal_id',v_journal,'gross_cents',p_gross_cents,'wht_cents',p_wht_cents,'net_cents',v_net,'kes_per_usd',v_rate);
end;
$$;
revoke all on function public.elitext_record_owner_distribution(uuid,date,bigint,bigint,text,text,text,text) from public,anon;
grant execute on function public.elitext_record_owner_distribution(uuid,date,bigint,bigint,text,text,text,text) to authenticated;
