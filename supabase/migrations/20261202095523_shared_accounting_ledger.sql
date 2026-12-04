-- V14.1 shared double-entry accounting foundation.
-- All posted journals are append-only. Amounts are integer minor units; base currency is KES.
alter table public.elitext_member_permissions
  drop constraint if exists elitext_member_permissions_permission_check;
alter table public.elitext_member_permissions
  add constraint elitext_member_permissions_permission_check
  check (permission in (
    'orders.view_all','orders.assign','orders.update_stage',
    'finance.view','finance.manage','hr.view','hr.manage',
    'accounting.view','accounting.post','accounting.manage',
    'payroll.view','payroll.prepare','payroll.approve','payroll.pay','payroll.config'
  ));

create table if not exists public.elitext_accounting_accounts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 code text not null check(code ~ '^[0-9]{4}$'),
 name text not null check(length(trim(name)) between 1 and 180),
 account_type text not null check(account_type in ('Asset','Liability','Equity','Revenue','Cost of Sales','Expense')),
 currency text check(currency in ('KES','USD','GBP','EUR')),
 is_cash boolean not null default false,
 is_system boolean not null default false,
 active boolean not null default true,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id),
 unique(organization_id,code),
 unique(organization_id,name)
);
create table if not exists public.elitext_accounting_exchange_rates (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 effective_date date not null,
 kes_per_usd numeric(18,6) not null check(kes_per_usd>0),
 note text,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 unique(organization_id,effective_date)
);
create table if not exists public.elitext_accounting_periods (
 organization_id uuid primary key references public.elitext_organizations(id) on delete cascade,
 closed_through date,
 updated_by uuid references auth.users(id),
 updated_at timestamptz not null default now()
);
create table if not exists public.elitext_accounting_journals (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 journal_number text not null check(length(trim(journal_number)) between 1 and 60),
 journal_date date not null,
 memo text not null check(length(trim(memo)) between 1 and 500),
 currency text not null check(currency in ('KES','USD','GBP','EUR')),
 kes_per_usd numeric(18,6) not null check(kes_per_usd>0),
 source text not null default 'manual',
 source_id text,
 status text not null default 'posted' check(status in ('posted','reversed')),
 reverses_id uuid,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 unique(organization_id,id),
 unique(organization_id,journal_number),
 foreign key(organization_id,reverses_id) references public.elitext_accounting_journals(organization_id,id)
);
create unique index if not exists ix_elitext_accounting_journal_source
 on public.elitext_accounting_journals(organization_id,source,source_id)
 where source_id is not null and reverses_id is null;
create table if not exists public.elitext_accounting_journal_lines (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 journal_id uuid not null,
 account_id uuid not null,
 debit_base_cents bigint not null default 0 check(debit_base_cents>=0),
 credit_base_cents bigint not null default 0 check(credit_base_cents>=0),
 debit_original_cents bigint not null default 0 check(debit_original_cents>=0),
 credit_original_cents bigint not null default 0 check(credit_original_cents>=0),
 currency text not null check(currency in ('KES','USD','GBP','EUR')),
 memo text,
 created_at timestamptz not null default now(),
 foreign key(organization_id,journal_id) references public.elitext_accounting_journals(organization_id,id) on delete restrict,
 foreign key(organization_id,account_id) references public.elitext_accounting_accounts(organization_id,id) on delete restrict,
 check((debit_base_cents>0 and credit_base_cents=0 and debit_original_cents>0 and credit_original_cents=0)
    or (credit_base_cents>0 and debit_base_cents=0 and credit_original_cents>0 and debit_original_cents=0))
);
create index if not exists ix_elitext_accounting_journal_date
 on public.elitext_accounting_journals(organization_id,journal_date desc);
create index if not exists ix_elitext_accounting_lines_account
 on public.elitext_accounting_journal_lines(organization_id,account_id,journal_id);

alter table public.elitext_accounting_accounts enable row level security;
alter table public.elitext_accounting_exchange_rates enable row level security;
alter table public.elitext_accounting_periods enable row level security;
alter table public.elitext_accounting_journals enable row level security;
alter table public.elitext_accounting_journal_lines enable row level security;

create policy accounting_accounts_read on public.elitext_accounting_accounts for select to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage'));
create policy accounting_accounts_insert on public.elitext_accounting_accounts for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.manage') and created_by=auth.uid());
create policy accounting_accounts_update on public.elitext_accounting_accounts for update to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.manage'))
 with check(public.elitext_has_permission(organization_id,'accounting.manage'));
create policy accounting_rates_read on public.elitext_accounting_exchange_rates for select to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage'));
create policy accounting_rates_insert on public.elitext_accounting_exchange_rates for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.manage') and created_by=auth.uid());
create policy accounting_periods_read on public.elitext_accounting_periods for select to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage'));
create policy accounting_periods_manage on public.elitext_accounting_periods for all to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.manage'))
 with check(public.elitext_has_permission(organization_id,'accounting.manage') and updated_by=auth.uid());
create policy accounting_journals_read on public.elitext_accounting_journals for select to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage'));
create policy accounting_journals_insert on public.elitext_accounting_journals for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.post') and created_by=auth.uid());
create policy accounting_lines_read on public.elitext_accounting_journal_lines for select to authenticated
 using(exists(select 1 from public.elitext_accounting_journals j where j.organization_id=elitext_accounting_journal_lines.organization_id and j.id=elitext_accounting_journal_lines.journal_id)
  and (public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage')));
create policy accounting_lines_insert on public.elitext_accounting_journal_lines for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.post') and exists(
  select 1 from public.elitext_accounting_journals j where j.organization_id=elitext_accounting_journal_lines.organization_id
   and j.id=elitext_accounting_journal_lines.journal_id and j.created_by=auth.uid()));
revoke all on public.elitext_accounting_accounts,public.elitext_accounting_exchange_rates,public.elitext_accounting_periods,
 public.elitext_accounting_journals,public.elitext_accounting_journal_lines from anon,authenticated;
grant select,insert,update on public.elitext_accounting_accounts to authenticated;
grant select,insert on public.elitext_accounting_exchange_rates to authenticated;
grant select,insert,update on public.elitext_accounting_periods to authenticated;
grant select,insert on public.elitext_accounting_journals,public.elitext_accounting_journal_lines to authenticated;

create or replace function public.elitext_seed_accounting_chart(p_organization_id uuid)
returns integer language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_count integer;
begin
 if not public.elitext_has_permission(p_organization_id,'accounting.manage') then
  raise exception 'Permission denied: accounting.manage' using errcode='42501';
 end if;
 insert into public.elitext_accounting_accounts(organization_id,code,name,account_type,currency,is_cash,is_system,created_by)
 values
 (p_organization_id,'1010','Wise USD account','Asset','USD',true,true,auth.uid()),
 (p_organization_id,'1020','Mobile money (KES)','Asset','KES',true,true,auth.uid()),
 (p_organization_id,'1030','Bank account (KES)','Asset','KES',true,false,auth.uid()),
 (p_organization_id,'1040','Cash on hand (KES)','Asset','KES',true,false,auth.uid()),
 (p_organization_id,'1100','Accounts receivable','Asset','USD',false,true,auth.uid()),
 (p_organization_id,'1500','Equipment and assets','Asset',null,false,false,auth.uid()),
 (p_organization_id,'2000','Accounts payable','Liability',null,false,false,auth.uid()),
 (p_organization_id,'2100','Writer earnings payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2210','Net salaries payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2220','PAYE payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2230','NSSF payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2240','SHIF payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2250','Housing levy payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2260','NITA payable','Liability','KES',false,true,auth.uid()),
 (p_organization_id,'2300','Client credits and overpayments','Liability','USD',false,true,auth.uid()),
 (p_organization_id,'2400','Sales tax payable','Liability','USD',false,true,auth.uid()),
 (p_organization_id,'3000','Owner capital','Equity',null,false,false,auth.uid()),
 (p_organization_id,'3100','Owner drawings','Equity',null,false,false,auth.uid()),
 (p_organization_id,'4000','Writing services revenue','Revenue','USD',false,true,auth.uid()),
 (p_organization_id,'4900','Other income','Revenue',null,false,false,auth.uid()),
 (p_organization_id,'5000','Writer costs','Cost of Sales','KES',false,true,auth.uid()),
 (p_organization_id,'5100','Contractor costs','Cost of Sales',null,false,false,auth.uid()),
 (p_organization_id,'6000','Salaries and wages','Expense','KES',false,true,auth.uid()),
 (p_organization_id,'6010','Employer statutory contributions','Expense','KES',false,true,auth.uid()),
 (p_organization_id,'6100','Software and subscriptions','Expense',null,false,false,auth.uid()),
 (p_organization_id,'6200','Marketing','Expense',null,false,false,auth.uid()),
 (p_organization_id,'6300','Transport','Expense',null,false,false,auth.uid()),
 (p_organization_id,'6400','Office and utilities','Expense',null,false,false,auth.uid()),
 (p_organization_id,'6500','Bank and transfer fees','Expense',null,false,false,auth.uid()),
 (p_organization_id,'6900','Bad debts','Expense','USD',false,true,auth.uid()),
 (p_organization_id,'6950','Other expenses','Expense',null,false,false,auth.uid()),
 (p_organization_id,'7000','Foreign exchange gain or loss','Expense',null,false,true,auth.uid())
 on conflict(organization_id,code) do nothing;
 get diagnostics v_count=row_count;
 return v_count;
end $$;
revoke all on function public.elitext_seed_accounting_chart(uuid) from public,anon;
grant execute on function public.elitext_seed_accounting_chart(uuid) to authenticated;

create or replace function public.elitext_post_accounting_journal(
 p_organization_id uuid,p_journal_number text,p_journal_date date,p_memo text,
 p_currency text,p_kes_per_usd numeric,p_source text,p_source_id text,p_lines jsonb
) returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare
 v_id uuid; v_line jsonb; v_account public.elitext_accounting_accounts;
 v_ccy text; v_debit bigint; v_credit bigint; v_db bigint; v_cb bigint;
 v_total_debit bigint:=0; v_total_credit bigint:=0; v_count integer:=0; v_closed date;
begin
 if not public.elitext_has_permission(p_organization_id,'accounting.post') then
  raise exception 'Permission denied: accounting.post' using errcode='42501';
 end if;
 if p_journal_date is null or length(trim(coalesce(p_journal_number,'')))=0 or length(trim(coalesce(p_memo,'')))=0 then
  raise exception 'Journal number, date and memo are required';
 end if;
 if p_currency not in ('KES','USD','GBP','EUR') or p_kes_per_usd<=0 then raise exception 'Invalid journal currency or exchange rate'; end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<2 then raise exception 'A journal requires at least two lines'; end if;
 select closed_through into v_closed from public.elitext_accounting_periods where organization_id=p_organization_id;
 if v_closed is not null and p_journal_date<=v_closed then raise exception 'Books are closed through %',v_closed; end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.elitext_accounting_accounts
   where organization_id=p_organization_id and code=v_line->>'account_code' and active for share;
  if not found then raise exception 'Unknown or inactive account %',v_line->>'account_code'; end if;
  v_ccy:=coalesce(v_line->>'currency',v_account.currency,p_currency);
  if v_ccy not in ('KES','USD','GBP','EUR') then raise exception 'Unsupported line currency'; end if;
  if v_account.currency is not null and v_account.currency<>v_ccy then raise exception 'Account % only accepts %',v_account.code,v_account.currency; end if;
  v_debit:=coalesce((v_line->>'debit_cents')::bigint,0);
  v_credit:=coalesce((v_line->>'credit_cents')::bigint,0);
  if v_debit<0 or v_credit<0 or (v_debit=0 and v_credit=0) or (v_debit>0 and v_credit>0) then raise exception 'Each journal line needs exactly one positive side'; end if;
  v_db:=case when v_debit=0 then 0 else case when v_ccy='KES' then v_debit else round(v_debit*p_kes_per_usd)::bigint end end;
  v_cb:=case when v_credit=0 then 0 else case when v_ccy='KES' then v_credit else round(v_credit*p_kes_per_usd)::bigint end end;
  v_total_debit:=v_total_debit+v_db;v_total_credit:=v_total_credit+v_cb;v_count:=v_count+1;
 end loop;
 if v_count<2 or v_total_debit<>v_total_credit then raise exception 'Journal is not balanced in KES base currency (debits %, credits %)',v_total_debit,v_total_credit; end if;
 insert into public.elitext_accounting_journals(organization_id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,created_by)
 values(p_organization_id,trim(p_journal_number),p_journal_date,trim(p_memo),p_currency,p_kes_per_usd,coalesce(nullif(trim(p_source),''),'manual'),p_source_id,auth.uid())
 returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.elitext_accounting_accounts where organization_id=p_organization_id and code=v_line->>'account_code';
  v_ccy:=coalesce(v_line->>'currency',v_account.currency,p_currency);
  v_debit:=coalesce((v_line->>'debit_cents')::bigint,0);v_credit:=coalesce((v_line->>'credit_cents')::bigint,0);
  v_db:=case when v_debit=0 then 0 else case when v_ccy='KES' then v_debit else round(v_debit*p_kes_per_usd)::bigint end end;
  v_cb:=case when v_credit=0 then 0 else case when v_ccy='KES' then v_credit else round(v_credit*p_kes_per_usd)::bigint end end;
  insert into public.elitext_accounting_journal_lines(organization_id,journal_id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo)
  values(p_organization_id,v_id,v_account.id,v_db,v_cb,v_debit,v_credit,v_ccy,nullif(v_line->>'memo',''));
 end loop;
 return v_id;
end $$;
revoke all on function public.elitext_post_accounting_journal(uuid,text,date,text,text,numeric,text,text,jsonb) from public,anon;
grant execute on function public.elitext_post_accounting_journal(uuid,text,date,text,text,numeric,text,text,jsonb) to authenticated;

create or replace view public.elitext_accounting_trial_balance with (security_invoker=true) as
select a.organization_id,a.id account_id,a.code,a.name,a.account_type,a.currency,
 coalesce(sum(l.debit_base_cents),0)::bigint debit_base_cents,
 coalesce(sum(l.credit_base_cents),0)::bigint credit_base_cents,
 (coalesce(sum(l.debit_base_cents),0)-coalesce(sum(l.credit_base_cents),0))::bigint net_debit_base_cents
from public.elitext_accounting_accounts a
left join public.elitext_accounting_journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
left join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id and j.status in ('posted','reversed')
where a.active
group by a.organization_id,a.id,a.code,a.name,a.account_type,a.currency;
create or replace view public.elitext_accounting_profit_loss with (security_invoker=true) as
select a.organization_id,a.id account_id,a.code,a.name,a.account_type,
 (coalesce(sum(l.credit_base_cents),0)-coalesce(sum(l.debit_base_cents),0))::bigint amount_base_cents
from public.elitext_accounting_accounts a
join public.elitext_accounting_journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id and j.status in ('posted','reversed')
where a.account_type in ('Revenue','Cost of Sales','Expense')
group by a.organization_id,a.id,a.code,a.name,a.account_type;
create or replace view public.elitext_accounting_balance_sheet with (security_invoker=true) as
select a.organization_id,a.id account_id,a.code,a.name,a.account_type,
 (case when a.account_type='Asset' then sum(l.debit_base_cents)-sum(l.credit_base_cents)
       else sum(l.credit_base_cents)-sum(l.debit_base_cents) end)::bigint balance_base_cents
from public.elitext_accounting_accounts a
join public.elitext_accounting_journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id and j.status in ('posted','reversed')
where a.account_type in ('Asset','Liability','Equity')
group by a.organization_id,a.id,a.code,a.name,a.account_type;
revoke all on public.elitext_accounting_trial_balance,public.elitext_accounting_profit_loss,public.elitext_accounting_balance_sheet from anon,authenticated;
grant select on public.elitext_accounting_trial_balance,public.elitext_accounting_profit_loss,public.elitext_accounting_balance_sheet to authenticated;
