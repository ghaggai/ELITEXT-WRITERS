-- V14.0 billing reports: report permission grants read-only access to the source records.
grant select on public.elitext_finance_invoices, public.elitext_finance_invoice_lines, public.elitext_finance_payments, public.elitext_finance_credit_notes, public.elitext_finance_credit_note_lines, public.elitext_finance_refunds to authenticated;

drop policy if exists elitext_finance_invoices_reports_read_v14 on public.elitext_finance_invoices;
create policy elitext_finance_invoices_reports_read_v14 on public.elitext_finance_invoices
 for select to authenticated using (public.elitext_has_permission(organization_id,'reports.view'));

drop policy if exists elitext_finance_invoice_lines_reports_read_v14 on public.elitext_finance_invoice_lines;
create policy elitext_finance_invoice_lines_reports_read_v14 on public.elitext_finance_invoice_lines
 for select to authenticated using (
  public.elitext_has_permission(organization_id,'reports.view')
  or public.elitext_has_permission(organization_id,'finance.view')
 );

drop policy if exists elitext_finance_payments_reports_read_v14 on public.elitext_finance_payments;
create policy elitext_finance_payments_reports_read_v14 on public.elitext_finance_payments
 for select to authenticated using (public.elitext_has_permission(organization_id,'reports.view'));

drop policy if exists elitext_finance_credit_notes_reports_read_v14 on public.elitext_finance_credit_notes;
create policy elitext_finance_credit_notes_reports_read_v14 on public.elitext_finance_credit_notes
 for select to authenticated using (public.elitext_has_permission(organization_id,'reports.view'));

drop policy if exists elitext_finance_credit_note_lines_reports_read_v14 on public.elitext_finance_credit_note_lines;
create policy elitext_finance_credit_note_lines_reports_read_v14 on public.elitext_finance_credit_note_lines
 for select to authenticated using (public.elitext_has_permission(organization_id,'reports.view'));

drop policy if exists elitext_finance_refunds_reports_read_v14 on public.elitext_finance_refunds;
create policy elitext_finance_refunds_reports_read_v14 on public.elitext_finance_refunds
 for select to authenticated using (public.elitext_has_permission(organization_id,'reports.view'));
