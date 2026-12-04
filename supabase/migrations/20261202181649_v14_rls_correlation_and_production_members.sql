-- Tighten cross-tenant correlation in V14 row policies and expose staff names to production viewers.
drop policy if exists elitext_finance_invoice_lines_desktop_insert_v14 on public.elitext_finance_invoice_lines;
create policy elitext_finance_invoice_lines_desktop_insert_v14 on public.elitext_finance_invoice_lines for insert to authenticated
 with check (
  created_by=auth.uid()
  and public.elitext_has_permission(organization_id,'invoices.edit')
  and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft')
 );

drop policy if exists elitext_finance_invoice_lines_desktop_update_v14 on public.elitext_finance_invoice_lines;
create policy elitext_finance_invoice_lines_desktop_update_v14 on public.elitext_finance_invoice_lines for update to authenticated
 using (
  public.elitext_has_permission(organization_id,'invoices.edit')
  and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft')
 )
 with check (public.elitext_has_permission(organization_id,'invoices.edit'));

drop policy if exists elitext_finance_invoice_lines_desktop_delete_v14 on public.elitext_finance_invoice_lines;
create policy elitext_finance_invoice_lines_desktop_delete_v14 on public.elitext_finance_invoice_lines for delete to authenticated
 using (
  public.elitext_has_permission(organization_id,'invoices.edit')
  and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=elitext_finance_invoice_lines.organization_id and i.id=elitext_finance_invoice_lines.invoice_id and i.status='Draft')
 );

drop policy if exists elitext_finance_credit_note_lines_desktop_insert_v14 on public.elitext_finance_credit_note_lines;
create policy elitext_finance_credit_note_lines_desktop_insert_v14 on public.elitext_finance_credit_note_lines for insert to authenticated
 with check (
  created_by=auth.uid()
  and public.elitext_has_permission(organization_id,'invoices.edit')
  and exists(select 1 from public.elitext_finance_credit_notes c where c.organization_id=elitext_finance_credit_note_lines.organization_id and c.id=elitext_finance_credit_note_lines.credit_note_id and c.status='Draft')
 );

drop policy if exists elitext_task_comments_production_insert_v14 on public.elitext_task_comments;
create policy elitext_task_comments_production_insert_v14 on public.elitext_task_comments for insert to authenticated
 with check (by_user=auth.uid() and (
  public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or exists(select 1 from public.elitext_tasks t where t.organization_id=elitext_task_comments.organization_id and t.id=elitext_task_comments.task_id and (t.assignee_id=auth.uid() or t.created_by=auth.uid()))
 ));

drop policy if exists elitext_memberships_production_read_v14 on public.elitext_memberships;
create policy elitext_memberships_production_read_v14 on public.elitext_memberships for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or public.elitext_has_permission(organization_id,'orders.assign')
 );
