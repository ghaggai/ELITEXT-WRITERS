drop policy if exists bank_recon_read on public.elitext_accounting_bank_reconciliations;
create policy bank_recon_read on public.elitext_accounting_bank_reconciliations for select to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage'));
drop policy if exists bank_lines_read on public.elitext_accounting_bank_statement_lines;
create policy bank_lines_read on public.elitext_accounting_bank_statement_lines for select to authenticated
 using(public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post') or public.elitext_has_permission(organization_id,'accounting.manage'));
