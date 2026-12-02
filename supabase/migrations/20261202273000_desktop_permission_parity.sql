-- V14.0: align Supabase access policies with the desktop permission catalogue.
-- Read permissions remain separate from create, update, approval and payment permissions.

-- Sales, client and service workspaces.
drop policy if exists elitext_clients_staff_select on public.elitext_clients;
create policy elitext_clients_permission_select_v14 on public.elitext_clients for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'clients.view')
  or public.elitext_has_permission(organization_id,'clients.contact')
  or public.elitext_has_permission(organization_id,'clients.edit')
  or public.elitext_has_permission(organization_id,'sales.view')
  or public.elitext_has_permission(organization_id,'sales.all')
 );
create policy elitext_clients_permission_insert_v14 on public.elitext_clients for insert to authenticated
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'clients.edit'));
create policy elitext_clients_permission_update_v14 on public.elitext_clients for update to authenticated
 using (public.elitext_has_permission(organization_id,'clients.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'clients.edit'));

drop policy if exists elitext_services_staff_select on public.elitext_services;
create policy elitext_services_permission_select_v14 on public.elitext_services for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'services.view')
  or public.elitext_has_permission(organization_id,'services.rates')
  or public.elitext_has_permission(organization_id,'services.edit')
  or public.elitext_has_permission(organization_id,'production.view')
 );
create policy elitext_services_permission_insert_v14 on public.elitext_services for insert to authenticated
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'services.edit'));
create policy elitext_services_permission_update_v14 on public.elitext_services for update to authenticated
 using (public.elitext_has_permission(organization_id,'services.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'services.edit'));

drop policy if exists elitext_leads_staff_select on public.elitext_leads;
create policy elitext_leads_permission_select_v14 on public.elitext_leads for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'sales.view')
  or public.elitext_has_permission(organization_id,'sales.edit')
  or public.elitext_has_permission(organization_id,'sales.all')
 );
create policy elitext_leads_permission_insert_v14 on public.elitext_leads for insert to authenticated
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'sales.edit') or public.elitext_has_permission(organization_id,'sales.all')));
create policy elitext_leads_permission_update_v14 on public.elitext_leads for update to authenticated
 using (public.elitext_has_permission(organization_id,'sales.edit') or public.elitext_has_permission(organization_id,'sales.all'))
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'sales.edit') or public.elitext_has_permission(organization_id,'sales.all')));

-- Orders and production read access for desktop permission names.
create policy elitext_orders_desktop_read_v14 on public.elitext_orders for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
  or public.elitext_has_permission(organization_id,'orders.deliver')
 );
create policy elitext_orders_desktop_insert_v14 on public.elitext_orders for insert to authenticated
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'orders.edit'));
create policy elitext_orders_desktop_update_v14 on public.elitext_orders for update to authenticated
 using (public.elitext_has_permission(organization_id,'orders.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'orders.edit'));
create policy elitext_order_workflows_desktop_read_v14 on public.elitext_order_workflows for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
 );
create policy elitext_order_workflow_events_desktop_read_v14 on public.elitext_order_workflow_events for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
 );
create policy elitext_order_events_desktop_read_v14 on public.elitext_order_events for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
 );
create policy elitext_order_activity_desktop_read_v14 on public.elitext_order_activity for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'workflow.view')
  or public.elitext_has_permission(organization_id,'production.view')
  or public.elitext_has_permission(organization_id,'production.manage')
  or public.elitext_has_permission(organization_id,'orders.view')
 );

-- Writers and earnings use the desktop permission IDs as well as the V14 cloud IDs.
create policy elitext_writers_desktop_read_v14 on public.elitext_writers for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'writers.view')
  or public.elitext_has_permission(organization_id,'writers.edit')
  or public.elitext_has_permission(organization_id,'writers.rates')
  or public.elitext_has_permission(organization_id,'talent.view')
  or public.elitext_has_permission(organization_id,'talent.manage')
 );
create policy elitext_writers_desktop_insert_v14 on public.elitext_writers for insert to authenticated
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'writers.edit') or public.elitext_has_permission(organization_id,'talent.manage')));
create policy elitext_writers_desktop_update_v14 on public.elitext_writers for update to authenticated
 using (public.elitext_has_permission(organization_id,'writers.edit') or public.elitext_has_permission(organization_id,'talent.manage'))
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'writers.edit') or public.elitext_has_permission(organization_id,'talent.manage')));

create policy elitext_writer_earnings_desktop_read_v14 on public.elitext_writer_earnings for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'earnings.view')
  or public.elitext_has_permission(organization_id,'earnings.approve')
  or public.elitext_has_permission(organization_id,'earnings.pay')
  or public.elitext_has_permission(organization_id,'earnings.approve_final')
 );
create policy elitext_writer_earnings_desktop_insert_v14 on public.elitext_writer_earnings for insert to authenticated
 with check (updated_by=auth.uid() and (
  public.elitext_has_permission(organization_id,'earnings.approve')
  or public.elitext_has_permission(organization_id,'writers.edit')
 ));
create policy elitext_writer_earnings_desktop_update_v14 on public.elitext_writer_earnings for update to authenticated
 using (
  (status='Pending approval' and (public.elitext_has_permission(organization_id,'earnings.approve') or public.elitext_has_permission(organization_id,'earnings.approve_final')))
  or (status='Approved' and public.elitext_has_permission(organization_id,'earnings.pay'))
 )
 with check (updated_by=auth.uid() and (
  public.elitext_has_permission(organization_id,'earnings.approve')
  or public.elitext_has_permission(organization_id,'earnings.approve_final')
  or public.elitext_has_permission(organization_id,'earnings.pay')
 ));
create policy elitext_writer_earning_approvals_desktop_read_v14 on public.elitext_writer_earning_approvals for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'earnings.view')
  or public.elitext_has_permission(organization_id,'earnings.approve')
  or public.elitext_has_permission(organization_id,'earnings.pay')
  or public.elitext_has_permission(organization_id,'earnings.approve_final')
 );
create policy elitext_writer_earning_approvals_desktop_insert_v14 on public.elitext_writer_earning_approvals for insert to authenticated
 with check (by_user=auth.uid() and (
  public.elitext_has_permission(organization_id,'earnings.approve')
  or public.elitext_has_permission(organization_id,'earnings.approve_final')
 ));

-- Finance reads and writes remain scoped by document type.
create policy elitext_finance_invoices_desktop_read_v14 on public.elitext_finance_invoices for select to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.view') or public.elitext_has_permission(organization_id,'invoices.edit') or public.elitext_has_permission(organization_id,'payments.view') or public.elitext_has_permission(organization_id,'payments.edit'));
create policy elitext_finance_invoices_desktop_insert_v14 on public.elitext_finance_invoices for insert to authenticated
 with check (created_by=auth.uid() and updated_by=auth.uid() and public.elitext_has_permission(organization_id,'invoices.edit'));
create policy elitext_finance_invoices_desktop_update_v14 on public.elitext_finance_invoices for update to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'invoices.edit'));

create policy elitext_finance_invoice_lines_desktop_read_v14 on public.elitext_finance_invoice_lines for select to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.view') or public.elitext_has_permission(organization_id,'invoices.edit'));
create policy elitext_finance_invoice_lines_desktop_insert_v14 on public.elitext_finance_invoice_lines for insert to authenticated
 with check (created_by=auth.uid() and public.elitext_has_permission(organization_id,'invoices.edit') and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=organization_id and i.id=invoice_id and i.status='Draft'));
create policy elitext_finance_invoice_lines_desktop_update_v14 on public.elitext_finance_invoice_lines for update to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.edit') and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=organization_id and i.id=invoice_id and i.status='Draft'))
 with check (public.elitext_has_permission(organization_id,'invoices.edit'));
create policy elitext_finance_invoice_lines_desktop_delete_v14 on public.elitext_finance_invoice_lines for delete to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.edit') and exists(select 1 from public.elitext_finance_invoices i where i.organization_id=organization_id and i.id=invoice_id and i.status='Draft'));

create policy elitext_finance_payments_desktop_read_v14 on public.elitext_finance_payments for select to authenticated
 using (public.elitext_has_permission(organization_id,'payments.view') or public.elitext_has_permission(organization_id,'payments.edit'));
create policy elitext_finance_payments_desktop_insert_v14 on public.elitext_finance_payments for insert to authenticated
 with check (recorded_by=auth.uid() and public.elitext_has_permission(organization_id,'payments.edit'));

create policy elitext_finance_credit_notes_desktop_read_v14 on public.elitext_finance_credit_notes for select to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.view') or public.elitext_has_permission(organization_id,'invoices.edit') or public.elitext_has_permission(organization_id,'payments.view') or public.elitext_has_permission(organization_id,'payments.edit'));
create policy elitext_finance_credit_notes_desktop_insert_v14 on public.elitext_finance_credit_notes for insert to authenticated
 with check (created_by=auth.uid() and updated_by=auth.uid() and public.elitext_has_permission(organization_id,'invoices.edit'));
create policy elitext_finance_credit_notes_desktop_update_v14 on public.elitext_finance_credit_notes for update to authenticated
 using (status='Draft' and public.elitext_has_permission(organization_id,'invoices.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'invoices.edit'));

create policy elitext_finance_credit_note_lines_desktop_read_v14 on public.elitext_finance_credit_note_lines for select to authenticated
 using (public.elitext_has_permission(organization_id,'invoices.view') or public.elitext_has_permission(organization_id,'invoices.edit') or public.elitext_has_permission(organization_id,'payments.view'));
create policy elitext_finance_credit_note_lines_desktop_insert_v14 on public.elitext_finance_credit_note_lines for insert to authenticated
 with check (created_by=auth.uid() and public.elitext_has_permission(organization_id,'invoices.edit') and exists(select 1 from public.elitext_finance_credit_notes c where c.organization_id=organization_id and c.id=credit_note_id and c.status='Draft'));

create policy elitext_finance_refunds_desktop_read_v14 on public.elitext_finance_refunds for select to authenticated
 using (public.elitext_has_permission(organization_id,'payments.view') or public.elitext_has_permission(organization_id,'payments.edit'));
create policy elitext_finance_refunds_desktop_insert_v14 on public.elitext_finance_refunds for insert to authenticated
 with check (created_by=auth.uid() and public.elitext_has_permission(organization_id,'payments.edit'));

create policy elitext_finance_expenses_desktop_read_v14 on public.elitext_finance_expenses for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'expenses.view')
  or public.elitext_has_permission(organization_id,'expenses.approve')
  or public.elitext_has_permission(organization_id,'expenses.approve_final')
  or public.elitext_has_permission(organization_id,'expenses.pay')
  or public.elitext_has_permission(organization_id,'expenses.configure')
  or (public.elitext_has_permission(organization_id,'expenses.submit') and created_by=auth.uid())
 );
create policy elitext_finance_expenses_desktop_insert_v14 on public.elitext_finance_expenses for insert to authenticated
 with check (created_by=auth.uid() and updated_by=auth.uid() and public.elitext_has_permission(organization_id,'expenses.submit'));
create policy elitext_finance_expenses_desktop_approve_v14 on public.elitext_finance_expenses for update to authenticated
 using (status='Recorded' and (public.elitext_has_permission(organization_id,'expenses.approve') or public.elitext_has_permission(organization_id,'expenses.approve_final')))
 with check (status in ('Approved','Rejected') and reviewed_by=auth.uid() and updated_by=auth.uid());
create policy elitext_finance_expenses_desktop_pay_v14 on public.elitext_finance_expenses for update to authenticated
 using (status='Approved' and public.elitext_has_permission(organization_id,'expenses.pay'))
 with check (status='Paid' and paid_by=auth.uid() and paid_from is not null and paid_at is not null and payment_reference is not null and updated_by=auth.uid());

create policy elitext_finance_suppliers_desktop_read_v14 on public.elitext_finance_suppliers for select to authenticated
 using (public.elitext_has_permission(organization_id,'suppliers.view') or public.elitext_has_permission(organization_id,'suppliers.edit') or public.elitext_has_permission(organization_id,'expenses.submit'));
create policy elitext_finance_suppliers_desktop_insert_v14 on public.elitext_finance_suppliers for insert to authenticated
 with check (created_by=auth.uid() and public.elitext_has_permission(organization_id,'suppliers.edit'));
create policy elitext_finance_suppliers_desktop_update_v14 on public.elitext_finance_suppliers for update to authenticated
 using (public.elitext_has_permission(organization_id,'suppliers.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'suppliers.edit'));

-- HR and leave management.
create policy elitext_hr_employees_desktop_read_v14 on public.elitext_hr_employees for select to authenticated
 using (public.elitext_has_permission(organization_id,'hr.view') or public.elitext_has_permission(organization_id,'hr.edit') or public.elitext_has_permission(organization_id,'hr.sensitive') or public.elitext_has_permission(organization_id,'hr.salary'));
create policy elitext_hr_employees_desktop_insert_v14 on public.elitext_hr_employees for insert to authenticated
 with check (created_by=auth.uid() and updated_by=auth.uid() and public.elitext_has_permission(organization_id,'hr.edit'));
create policy elitext_hr_employees_desktop_update_v14 on public.elitext_hr_employees for update to authenticated
 using (public.elitext_has_permission(organization_id,'hr.edit'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'hr.edit'));

create policy elitext_hr_leave_desktop_read_v14 on public.elitext_hr_leave_requests for select to authenticated
 using (
  public.elitext_has_permission(organization_id,'hr.view')
  or public.elitext_has_permission(organization_id,'hr.edit')
  or public.elitext_has_permission(organization_id,'hr.approve')
  or (public.elitext_has_permission(organization_id,'self.service') and requested_by=auth.uid())
 );
create policy elitext_hr_leave_desktop_insert_v14 on public.elitext_hr_leave_requests for insert to authenticated
 with check (requested_by=auth.uid() and (public.elitext_has_permission(organization_id,'self.service') or public.elitext_has_permission(organization_id,'hr.edit')));
create policy elitext_hr_leave_desktop_update_v14 on public.elitext_hr_leave_requests for update to authenticated
 using (status='Pending' and (public.elitext_has_permission(organization_id,'hr.approve') or public.elitext_has_permission(organization_id,'hr.edit')))
 with check (updated_by=auth.uid() and (public.elitext_has_permission(organization_id,'hr.approve') or public.elitext_has_permission(organization_id,'hr.edit')));

-- User administration by explicit users.manage permission.
create policy elitext_memberships_users_manage_read_v14 on public.elitext_memberships for select to authenticated
 using (public.elitext_has_permission(organization_id,'users.manage'));
create policy elitext_member_profiles_users_manage_v14 on public.elitext_member_profiles for all to authenticated
 using (public.elitext_has_permission(organization_id,'users.manage'))
 with check (updated_by=auth.uid() and public.elitext_has_permission(organization_id,'users.manage'));
create policy elitext_member_permissions_users_manage_v14 on public.elitext_member_permissions for all to authenticated
 using (public.elitext_has_permission(organization_id,'users.manage'))
 with check (granted_by=auth.uid() and public.elitext_has_permission(organization_id,'users.manage'));

-- Existing V14 workflow RPCs also accept the desktop production-stage permission.
create or replace function public.elitext_update_order_stage(
 p_organization_id uuid,p_order_id uuid,p_stage text,p_expected_version bigint
) returns public.elitext_order_workflows
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_old public.elitext_order_workflows; v_new public.elitext_order_workflows;
begin
 if p_stage is null or p_stage not in ('Not Started','Drafting','Editing','Quality Review','Revision','Ready for Delivery','Delivered','Paused') then
  raise exception 'Invalid production stage';
 end if;
 if not (public.elitext_has_permission(p_organization_id,'orders.update_stage')
  or public.elitext_has_permission(p_organization_id,'orders.status')
  or public.elitext_has_permission(p_organization_id,'production.manage')) then
  raise exception 'Permission denied: production stage update' using errcode='42501';
 end if;
 select * into v_old from public.elitext_order_workflows
  where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then raise exception 'Order has not been assigned to a production workflow'; end if;
 if p_expected_version is null or v_old.version<>p_expected_version then raise exception 'Workflow changed on another device. Refresh before updating.'; end if;
 if not (public.elitext_has_permission(p_organization_id,'orders.view_all')
  or public.elitext_has_permission(p_organization_id,'orders.status')
  or public.elitext_has_permission(p_organization_id,'production.manage')
  or v_old.assigned_to=auth.uid()) then
  raise exception 'You may only update production stages for orders assigned to you' using errcode='42501';
 end if;
 if v_old.production_stage='Delivered' then raise exception 'Delivered orders cannot be moved back into production'; end if;
 if p_stage=v_old.production_stage then raise exception 'The order is already at this production stage'; end if;
 if v_old.production_stage='Paused' then
  if p_stage is distinct from v_old.paused_from_stage then raise exception 'Resume a paused order at its previous production stage'; end if;
 elsif p_stage='Paused' then
  if v_old.production_stage='Delivered' then raise exception 'Delivered orders cannot be paused'; end if;
 elsif p_stage<>v_old.production_stage then
  if not (
   (v_old.production_stage='Not Started' and p_stage='Drafting') or
   (v_old.production_stage='Drafting' and p_stage='Editing') or
   (v_old.production_stage='Editing' and p_stage in ('Quality Review','Revision')) or
   (v_old.production_stage='Quality Review' and p_stage in ('Revision','Ready for Delivery')) or
   (v_old.production_stage='Revision' and p_stage in ('Editing','Quality Review')) or
   (v_old.production_stage='Ready for Delivery' and p_stage='Delivered')
  ) then raise exception 'Invalid production-stage transition'; end if;
 end if;
 update public.elitext_order_workflows set
  paused_from_stage=case when p_stage='Paused' then v_old.production_stage when v_old.production_stage='Paused' then null else paused_from_stage end,
  production_stage=p_stage,version=version+1,updated_at=now()
  where organization_id=p_organization_id and order_id=p_order_id returning * into v_new;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,'stage_changed',v_old.production_stage,p_stage,v_new.version,auth.uid());
 return v_new;
end;
$$;

create or replace function public.elitext_create_invoice_with_lines(
 p_organization_id uuid,p_invoice jsonb,p_lines jsonb
) returns uuid language plpgsql set search_path=public,pg_temp as $$
declare v_id uuid;v_line jsonb;v_no integer:=0;v_client uuid;v_currency text;
begin
 if not (public.elitext_has_permission(p_organization_id,'finance.manage') or public.elitext_has_permission(p_organization_id,'invoices.edit')) then
  raise exception 'Permission denied: invoices.edit' using errcode='42501';
 end if;
 if auth.uid() is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'Invoice requires at least one line item';end if;
 v_client:=(p_invoice->>'client_id')::uuid;v_currency:=p_invoice->>'currency';
 if not exists(select 1 from public.elitext_clients where organization_id=p_organization_id and id=v_client) then raise exception 'Client not found';end if;
 if v_currency not in ('KES','USD','GBP','EUR') then raise exception 'Unsupported invoice currency';end if;
 insert into public.elitext_finance_invoices(organization_id,invoice_number,client_id,issue_date,due_date,currency,description,quantity,unit_price_cents,subtotal_cents,tax_cents,total_cents,status,notes,created_by,updated_by)
 values(p_organization_id,trim(p_invoice->>'invoice_number'),v_client,(p_invoice->>'issue_date')::date,(p_invoice->>'due_date')::date,v_currency,
  coalesce(nullif(trim(p_invoice->>'description'),''),trim(p_lines->0->>'description')),1,0,0,0,0,'Draft',nullif(trim(p_invoice->>'notes'),''),auth.uid(),auth.uid())
 returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_no:=v_no+1;
  insert into public.elitext_finance_invoice_lines(organization_id,invoice_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,created_by)
  values(p_organization_id,v_id,v_no,trim(v_line->>'description'),(v_line->>'quantity')::numeric,(v_line->>'unit_price_cents')::bigint,coalesce((v_line->>'discount_cents')::bigint,0),coalesce((v_line->>'tax_rate')::numeric,0),auth.uid());
 end loop;
 return v_id;
end $$;

create or replace function public.elitext_issue_credit_note(
 p_organization_id uuid,p_invoice_id uuid,p_credit_number text,p_issue_date date,p_reason text,p_lines jsonb
) returns uuid language plpgsql set search_path=public,pg_temp as $$
declare v_id uuid;v_invoice public.elitext_finance_invoices;v_line jsonb;v_no integer:=0;v_sub bigint:=0;v_tax bigint:=0;v_total bigint:=0;v_gross bigint;v_disc bigint;v_taxrate numeric;v_q numeric;v_price bigint;v_credited bigint;
begin
 if not (public.elitext_has_permission(p_organization_id,'finance.manage') or public.elitext_has_permission(p_organization_id,'invoices.edit')) then
  raise exception 'Permission denied: invoices.edit' using errcode='42501';
 end if;
 select * into v_invoice from public.elitext_finance_invoices where organization_id=p_organization_id and id=p_invoice_id and status in ('Issued','Part Paid','Paid') for update;
 if not found then raise exception 'Credit notes require an issued invoice';end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'Credit note requires at least one line';end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_q:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price_cents')::bigint;v_disc:=coalesce((v_line->>'discount_cents')::bigint,0);v_taxrate:=coalesce((v_line->>'tax_rate')::numeric,0);
  if v_q<=0 or v_price<0 or v_disc<0 or v_taxrate<0 or v_taxrate>100 then raise exception 'Invalid credit note line';end if;
  v_gross:=round(v_q*v_price)::bigint-v_disc;if v_gross<0 then raise exception 'Credit line discount exceeds gross';end if;
  v_sub:=v_sub+v_gross;v_tax:=v_tax+round(v_gross*v_taxrate/100)::bigint;v_no:=v_no+1;
 end loop;
 v_total:=v_sub+v_tax;
 select coalesce(sum(total_cents),0) into v_credited from public.elitext_finance_credit_notes where organization_id=p_organization_id and invoice_id=p_invoice_id and status='Issued';
 if v_total<=0 or v_credited+v_total>v_invoice.total_cents then raise exception 'Credit note exceeds the remaining invoice value';end if;
 insert into public.elitext_finance_credit_notes(organization_id,invoice_id,credit_number,issue_date,reason,currency,subtotal_cents,tax_cents,total_cents,status,created_by,updated_by)
 values(p_organization_id,p_invoice_id,trim(p_credit_number),p_issue_date,trim(p_reason),v_invoice.currency,v_sub,v_tax,v_total,'Draft',auth.uid(),auth.uid()) returning id into v_id;
 v_no:=0;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_no:=v_no+1;v_q:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price_cents')::bigint;v_disc:=coalesce((v_line->>'discount_cents')::bigint,0);v_taxrate:=coalesce((v_line->>'tax_rate')::numeric,0);v_gross:=round(v_q*v_price)::bigint-v_disc;
  insert into public.elitext_finance_credit_note_lines(organization_id,credit_note_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_subtotal_cents,line_tax_cents,line_total_cents,created_by)
  values(p_organization_id,v_id,v_no,trim(v_line->>'description'),v_q,v_price,v_disc,v_taxrate,v_gross,round(v_gross*v_taxrate/100)::bigint,v_gross+round(v_gross*v_taxrate/100)::bigint,auth.uid());
 end loop;
 update public.elitext_finance_credit_notes set status='Issued',updated_by=auth.uid(),updated_at=now(),version=version+1 where organization_id=p_organization_id and id=v_id;
 return v_id;
end $$;
