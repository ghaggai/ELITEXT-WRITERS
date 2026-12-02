-- Elitext V14 live schema verification
-- Run in Supabase SQL Editor after applying migrations 00100 through 01100.
-- Read-only: this query does not insert, update, delete, or expose business records.

with required_tables(table_name, migration, required_columns) as (
  values
    ('elitext_organizations', '20261201000100', array['id','name']::text[]),
    ('elitext_memberships', '20261201000100', array['organization_id','user_id','role','active']::text[]),
    ('elitext_sync_events', '20261201000100', array['event_id','organization_id','created_at']::text[]),
    ('elitext_local_id_map', '20261201000200', array['organization_id','device_id','entity_type','local_id','cloud_id']::text[]),
    ('elitext_clients', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_services', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_leads', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_orders', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_devices', '20261201000800', array['organization_id','device_id','user_id','platform','device_name','last_seen_at','created_at']::text[]),
    ('elitext_order_events', '20261201000900', array['id','organization_id','order_id','event_type','order_version','actor_user_id','occurred_at']::text[]),
    ('elitext_member_permissions', '20261201001100', array['organization_id','user_id','permission','allowed','granted_by','updated_at']::text[]),
    ('elitext_order_workflows', '20261201001100', array['organization_id','order_id','assigned_to','assigned_by','production_stage','version','paused_from_stage','updated_at']::text[]),
    ('elitext_order_workflow_events', '20261201001100', array['id','organization_id','order_id','event_type','from_value','to_value','workflow_version','actor_user_id','occurred_at']::text[]),
    ('elitext_finance_suppliers', '20261202114530', array['id','organization_id','supplier_code','contact_name','kra_pin','currency','payment_terms_days','version','updated_by']::text[]),
    ('elitext_finance_expenses', '20261202114530', array['id','organization_id','status','paid_from','paid_at','payment_reference','paid_by','cancelled_at','cancel_reason','cancelled_by']::text[]),
    ('elitext_hr_employees', '20261202093000', array['id','organization_id','employee_number','full_name','work_email','version','updated_at']::text[]),
    ('elitext_hr_leave_requests', '20261202093000', array['id','organization_id','employee_id','leave_type','from_date','to_date','status','requested_by','decided_by','version']::text[]),
    ('elitext_payroll_compensation', '20261202100117', array['id','organization_id','employee_id','effective_from','basic_salary_cents','regular_allowances_cents']::text[]),
    ('elitext_payroll_tax_profiles', '20261202100117', array['id','organization_id','employee_id','id_number','kra_pin','nssf_number','shif_number','bank_name','bank_account','version']::text[]),
    ('elitext_payroll_parameters', '20261202100117', array['id','organization_id','effective_from','parameters','version']::text[]),
    ('elitext_payroll_runs', '20261202100117', array['id','organization_id','period','parameters_id','status','required_approvals','version','parameters_snapshot']::text[]),
    ('elitext_payroll_slips', '20261202100117', array['id','organization_id','run_id','employee_id','gross_cents','net_cents','payment_status','payment_reference']::text[]),
    ('elitext_payroll_approvals', '20261202100117', array['id','organization_id','run_id','level','decision','decided_by','decided_at']::text[]),
    ('elitext_payroll_remittances', '20261202100117', array['id','organization_id','run_id','contribution_type','amount_cents','paid_at','reference']::text[]),
    ('elitext_accounting_accounts', '20261202095523', array['id','organization_id','code','account_type','currency','active']::text[]),
    ('elitext_accounting_exchange_rates', '20261202095523', array['id','organization_id','effective_date','kes_per_usd']::text[]),
    ('elitext_accounting_journals', '20261202095523', array['id','organization_id','journal_number','journal_date','status']::text[]),
    ('elitext_accounting_journal_lines', '20261202095523', array['id','organization_id','journal_id','account_id','debit_base_cents','credit_base_cents']::text[]),
    ('elitext_finance_invoices', '20261202100956', array['id','organization_id','invoice_number','client_id','status','version']::text[]),
    ('elitext_finance_invoice_lines', '20261202100956', array['id','organization_id','invoice_id','line_no','quantity','unit_price_cents','line_total_cents']::text[]),
    ('elitext_finance_payments', '20261202100956', array['id','organization_id','invoice_id','amount_cents','currency','reference']::text[]),
    ('elitext_finance_credit_notes', '20261202100956', array['id','organization_id','invoice_id','credit_number','status','version']::text[]),
    ('elitext_finance_credit_note_lines', '20261202100956', array['id','organization_id','credit_note_id','line_no','line_total_cents']::text[]),
    ('elitext_finance_refunds', '20261202100956', array['id','organization_id','payment_id','invoice_id','amount_cents','currency','reference']::text[]),
    ('elitext_accounting_bank_reconciliations', '20261202101433', array['id','organization_id','account_id','statement_date','status','version']::text[]),
    ('elitext_accounting_bank_statement_lines', '20261202101433', array['id','organization_id','reconciliation_id','statement_date','matched_journal_line_id','status']::text[])
),
table_results as (
  select
    r.table_name,
    r.migration,
    to_regclass('public.' || r.table_name) is not null as table_exists,
    coalesce(c.relrowsecurity, false) as rls_enabled,
    array(
      select required_column
      from unnest(r.required_columns) as required_column
      where not exists (
        select 1
        from information_schema.columns ic
        where ic.table_schema = 'public'
          and ic.table_name = r.table_name
          and ic.column_name = required_column
      )
      order by required_column
    ) as missing_columns
  from required_tables r
  left join pg_class c on c.oid = to_regclass('public.' || r.table_name)
),
required_functions(function_name, signature, migration) as (
  values
    ('elitext_has_permission', 'public.elitext_has_permission(uuid,text)', '20261201001100'),
    ('elitext_is_org_admin', 'public.elitext_is_org_admin(uuid)', '20261201001100'),
    ('elitext_assign_order', 'public.elitext_assign_order(uuid,uuid,uuid,bigint)', '20261201001100'),
    ('elitext_update_order_stage', 'public.elitext_update_order_stage(uuid,uuid,text,bigint)', '20261201001100'),
    ('elitext_create_payroll_run', 'public.elitext_create_payroll_run(uuid,text,uuid,smallint,jsonb)', '20261202100117'),
    ('elitext_review_payroll_run', 'public.elitext_review_payroll_run(uuid,uuid,bigint)', '20261202100303'),
    ('elitext_approve_payroll_run', 'public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text)', '20261202100303'),
    ('elitext_mark_payroll_slip_paid', 'public.elitext_mark_payroll_slip_paid(uuid,uuid,text)', '20261202100117'),
    ('elitext_record_payroll_remittance', 'public.elitext_record_payroll_remittance(uuid,uuid,text,bigint,date,text)', '20261202100117'),
    ('elitext_post_accounting_journal', 'public.elitext_post_accounting_journal(uuid,text,date,text,text,numeric,text,text,jsonb)', '20261202095708'),
    ('elitext_match_bank_statement_line', 'public.elitext_match_bank_statement_line(uuid,uuid,uuid,uuid)', '20261202101433'),
    ('elitext_complete_bank_reconciliation', 'public.elitext_complete_bank_reconciliation(uuid,uuid)', '20261202101433'),
    ('elitext_create_invoice_with_lines', 'public.elitext_create_invoice_with_lines(uuid,jsonb,jsonb)', '20261202100956'),
    ('elitext_replace_draft_invoice_lines', 'public.elitext_replace_draft_invoice_lines(uuid,uuid,bigint,jsonb,jsonb)', '20261202122000')
)
select
  'TABLE' as object_type,
  table_name as object_name,
  migration,
  table_exists as exists,
  rls_enabled,
  missing_columns
from table_results
union all
select
  'FUNCTION' as object_type,
  function_name as object_name,
  migration,
  to_regprocedure(signature) is not null as exists,
  null::boolean as rls_enabled,
  array[]::text[] as missing_columns
from required_functions
order by object_type, object_name;
