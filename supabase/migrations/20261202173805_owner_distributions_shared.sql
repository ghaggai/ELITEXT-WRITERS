-- V14.0 owner identity and distributions are shared organisation records.
create table if not exists public.elitext_owner_profiles(
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete restrict,
 employee_id uuid,
 writer_id uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(organization_id,user_id),
 foreign key(organization_id,employee_id) references public.elitext_hr_employees(organization_id,id) on delete set null,
 foreign key(organization_id,writer_id) references public.elitext_writers(organization_id,id) on delete set null
);
create table if not exists public.elitext_owner_distributions(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 owner_user_id uuid not null references auth.users(id) on delete restrict,
 distribution_date date not null,
 gross_cents bigint not null check(gross_cents>0),
 wht_cents bigint not null default 0 check(wht_cents>=0),
 net_cents bigint not null check(net_cents>0),
 currency text not null check(currency in ('KES','USD')),
 paid_from text not null,
 reference text not null,
 note text,
 recorded_by uuid not null references auth.users(id),
 journal_id uuid,
 version bigint not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(gross_cents=wht_cents+net_cents),
 foreign key(organization_id,owner_user_id) references public.elitext_owner_profiles(organization_id,user_id) on delete restrict,
 foreign key(organization_id,journal_id) references public.elitext_accounting_journals(organization_id,id) on delete restrict
);
create unique index if not exists ux_elitext_owner_distribution_reference on public.elitext_owner_distributions(organization_id,reference);
create index if not exists ix_elitext_owner_distributions_date on public.elitext_owner_distributions(organization_id,distribution_date desc);

insert into public.elitext_accounting_accounts(organization_id,code,name,account_type,currency,is_cash,is_system,active,created_by)
select o.id,'2270','Owner distribution withholding payable','Liability',null,false,true,true,
 (select m.user_id from public.elitext_memberships m where m.organization_id=o.id and m.active and m.role='owner' order by m.created_at limit 1)
from public.elitext_organizations o
where not exists(select 1 from public.elitext_accounting_accounts a where a.organization_id=o.id and a.code='2270');

alter table public.elitext_owner_profiles enable row level security;
alter table public.elitext_owner_distributions enable row level security;
drop policy if exists elitext_owner_profiles_select_v14 on public.elitext_owner_profiles;
create policy elitext_owner_profiles_select_v14 on public.elitext_owner_profiles for select to authenticated
 using(public.elitext_has_permission(organization_id,'owner.view') or public.elitext_has_permission(organization_id,'owner.manage'));
drop policy if exists elitext_owner_profiles_manage_v14 on public.elitext_owner_profiles;
create policy elitext_owner_profiles_manage_v14 on public.elitext_owner_profiles for all to authenticated
 using(public.elitext_has_permission(organization_id,'owner.manage'))
 with check(public.elitext_has_permission(organization_id,'owner.manage'));
drop policy if exists elitext_owner_distributions_select_v14 on public.elitext_owner_distributions;
create policy elitext_owner_distributions_select_v14 on public.elitext_owner_distributions for select to authenticated
 using(public.elitext_has_permission(organization_id,'owner.view') or public.elitext_has_permission(organization_id,'owner.manage'));
revoke all on public.elitext_owner_distributions from anon,authenticated;
grant select on public.elitext_owner_distributions to authenticated;
revoke all on public.elitext_owner_profiles from anon,authenticated;
grant select,insert,update on public.elitext_owner_profiles to authenticated;

create or replace function public.elitext_stamp_owner_distribution()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin new.version:=old.version+1;new.updated_at:=now();return new;end;$$;
drop trigger if exists elitext_owner_distribution_stamp_v14 on public.elitext_owner_distributions;
create trigger elitext_owner_distribution_stamp_v14 before update on public.elitext_owner_distributions
 for each row execute function public.elitext_stamp_owner_distribution();
revoke all on function public.elitext_stamp_owner_distribution() from public,anon,authenticated;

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
 select * into v_drawings from public.elitext_accounting_accounts where organization_id=p_organization_id and code='3100' and active;
 select * into v_wht from public.elitext_accounting_accounts where organization_id=p_organization_id and code='2270' and active;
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
