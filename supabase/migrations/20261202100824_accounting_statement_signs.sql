-- Financial statement sign conventions and inclusion of unclosed earnings on the balance sheet.
create or replace view public.elitext_accounting_trial_balance with (security_invoker=true) as
select a.organization_id,a.id account_id,a.code,a.name,a.account_type,a.currency,
 coalesce(sum(case when j.id is not null then l.debit_base_cents else 0 end),0)::bigint debit_base_cents,
 coalesce(sum(case when j.id is not null then l.credit_base_cents else 0 end),0)::bigint credit_base_cents,
 (coalesce(sum(case when j.id is not null then l.debit_base_cents else 0 end),0)-coalesce(sum(case when j.id is not null then l.credit_base_cents else 0 end),0))::bigint net_debit_base_cents
from public.elitext_accounting_accounts a
left join public.elitext_accounting_journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
left join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id and j.status='posted'
where a.active group by a.organization_id,a.id,a.code,a.name,a.account_type,a.currency;

create or replace view public.elitext_accounting_profit_loss with (security_invoker=true) as
select a.organization_id,a.id account_id,a.code,a.name,a.account_type,
 (case when a.account_type='Revenue' then coalesce(sum(l.credit_base_cents),0)-coalesce(sum(l.debit_base_cents),0)
       else coalesce(sum(l.debit_base_cents),0)-coalesce(sum(l.credit_base_cents),0) end)::bigint amount_base_cents
from public.elitext_accounting_accounts a
join public.elitext_accounting_journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id and j.status='posted'
where a.account_type in ('Revenue','Cost of Sales','Expense')
group by a.organization_id,a.id,a.code,a.name,a.account_type;

create or replace view public.elitext_accounting_balance_sheet with (security_invoker=true) as
with balances as (
 select a.organization_id,a.id account_id,a.code,a.name,a.account_type,
  (case when a.account_type='Asset' then sum(l.debit_base_cents)-sum(l.credit_base_cents)
        else sum(l.credit_base_cents)-sum(l.debit_base_cents) end)::bigint balance_base_cents
 from public.elitext_accounting_accounts a
 join public.elitext_accounting_journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
 join public.elitext_accounting_journals j on j.organization_id=l.organization_id and j.id=l.journal_id and j.status='posted'
 where a.account_type in ('Asset','Liability','Equity')
 group by a.organization_id,a.id,a.code,a.name,a.account_type
), earnings as (
 select j.organization_id,
  (coalesce(sum(case when a.account_type='Revenue' then l.credit_base_cents-l.debit_base_cents else 0 end),0)
   -coalesce(sum(case when a.account_type in ('Cost of Sales','Expense') then l.debit_base_cents-l.credit_base_cents else 0 end),0))::bigint net_earnings_cents
 from public.elitext_accounting_journals j
 join public.elitext_accounting_journal_lines l on l.organization_id=j.organization_id and l.journal_id=j.id
 join public.elitext_accounting_accounts a on a.organization_id=l.organization_id and a.id=l.account_id
 where j.status='posted' group by j.organization_id
)
select organization_id,account_id,code,name,account_type,balance_base_cents from balances
union all
select e.organization_id,null::uuid,'3200','Unclosed earnings','Equity',e.net_earnings_cents from earnings e where e.net_earnings_cents<>0;
