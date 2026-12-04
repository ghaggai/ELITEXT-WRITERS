-- Allow finance managers to read the ledger and post only journals generated from finance source records.
-- Manual journals and chart administration remain restricted to accounting permissions.

alter policy accounting_accounts_read on public.elitext_accounting_accounts
 using (public.elitext_has_permission(organization_id,'accounting.view')
     or public.elitext_has_permission(organization_id,'accounting.post')
     or public.elitext_has_permission(organization_id,'accounting.manage')
     or public.elitext_has_permission(organization_id,'finance.manage'));

alter policy accounting_rates_read on public.elitext_accounting_exchange_rates
 using (public.elitext_has_permission(organization_id,'accounting.view')
     or public.elitext_has_permission(organization_id,'accounting.post')
     or public.elitext_has_permission(organization_id,'accounting.manage')
     or public.elitext_has_permission(organization_id,'finance.manage'));

alter policy accounting_periods_read on public.elitext_accounting_periods
 using (public.elitext_has_permission(organization_id,'accounting.view')
     or public.elitext_has_permission(organization_id,'accounting.post')
     or public.elitext_has_permission(organization_id,'accounting.manage')
     or public.elitext_has_permission(organization_id,'finance.manage'));

alter policy accounting_journals_read on public.elitext_accounting_journals
 using (public.elitext_has_permission(organization_id,'accounting.view')
     or public.elitext_has_permission(organization_id,'accounting.post')
     or public.elitext_has_permission(organization_id,'accounting.manage')
     or public.elitext_has_permission(organization_id,'finance.manage'));

alter policy accounting_lines_read on public.elitext_accounting_journal_lines
 using (
  exists(select 1 from public.elitext_accounting_journals j
   where j.organization_id=elitext_accounting_journal_lines.organization_id
     and j.id=elitext_accounting_journal_lines.journal_id)
  and (public.elitext_has_permission(organization_id,'accounting.view')
    or public.elitext_has_permission(organization_id,'accounting.post')
    or public.elitext_has_permission(organization_id,'accounting.manage')
    or public.elitext_has_permission(organization_id,'finance.manage'))
 );

alter policy accounting_journals_insert on public.elitext_accounting_journals
 with check (
  (public.elitext_has_permission(organization_id,'accounting.post')
   or (source in ('invoice','payment','credit_note','refund','expense','expense_payment','expense_reversal')
       and public.elitext_has_permission(organization_id,'finance.manage')))
  and created_by=auth.uid() and status='pending'
 );

alter policy accounting_journals_update on public.elitext_accounting_journals
 using (
  (public.elitext_has_permission(organization_id,'accounting.post')
   or (source in ('invoice','payment','credit_note','refund','expense','expense_payment','expense_reversal')
       and public.elitext_has_permission(organization_id,'finance.manage')))
  and created_by=auth.uid() and status='pending'
 )
 with check (
  (public.elitext_has_permission(organization_id,'accounting.post')
   or (source in ('invoice','payment','credit_note','refund','expense','expense_payment','expense_reversal')
       and public.elitext_has_permission(organization_id,'finance.manage')))
  and created_by=auth.uid() and status='posted'
 );

alter policy accounting_lines_insert on public.elitext_accounting_journal_lines
 with check (
  exists(select 1 from public.elitext_accounting_journals j
   where j.organization_id=elitext_accounting_journal_lines.organization_id
     and j.id=elitext_accounting_journal_lines.journal_id
     and j.created_by=auth.uid() and j.status='pending'
     and (public.elitext_has_permission(j.organization_id,'accounting.post')
       or (j.source in ('invoice','payment','credit_note','refund','expense','expense_payment','expense_reversal')
           and public.elitext_has_permission(j.organization_id,'finance.manage'))))
 );
