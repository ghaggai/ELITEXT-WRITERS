WITH required(table_name,policy_name,qual_pattern,check_pattern) AS (
 VALUES
 ('elitext_hr_leave_requests','hr_leave_read','payroll.prepare',NULL),
 ('elitext_payroll_runs','payroll_runs_update','payroll.approve_l1','payroll.approve_l1'),
 ('elitext_payroll_approvals','payroll_approvals_insert',NULL,'payroll.approve_l1'),
 ('elitext_finance_expenses','finance_expenses_cancel_update','Approved','cancelled_by'),
 ('elitext_finance_expenses','finance_expenses_payment_update','finance.manage','paid_by'),
 ('elitext_finance_invoices','finance_invoices_update','finance.manage','updated_by'),
 ('elitext_finance_invoice_lines','invoice_lines_insert',NULL,'%finance.manage%created_by%Draft%'),
 ('elitext_finance_invoice_lines','invoice_lines_delete','%finance.manage%Draft%',NULL),
 ('elitext_accounting_journals','accounting_journals_read','finance.manage',NULL),
 ('elitext_accounting_journals','accounting_journals_insert',NULL,'finance.manage'),
 ('elitext_accounting_journals','accounting_journals_update','finance.manage','finance.manage'),
 ('elitext_accounting_journal_lines','accounting_lines_read','finance.manage',NULL),
 ('elitext_accounting_journal_lines','accounting_lines_insert',NULL,'finance.manage'),
 ('elitext_accounting_accounts','accounting_accounts_read','finance.manage',NULL),
 ('elitext_accounting_exchange_rates','accounting_rates_read','finance.manage',NULL),
 ('elitext_accounting_periods','accounting_periods_read','finance.manage',NULL),
 ('elitext_accounting_bank_reconciliations','bank_recon_read','accounting.view',NULL)
)
SELECT r.table_name,r.policy_name,
       p.cmd,
       coalesce(p.qual,'') AS using_expression,
       coalesce(p.with_check,'') AS check_expression,
       (p.policyname IS NOT NULL
        AND (r.qual_pattern IS NULL OR coalesce(p.qual,'') ILIKE '%'||r.qual_pattern||'%')
        AND (r.check_pattern IS NULL OR coalesce(p.with_check,'') ILIKE '%'||r.check_pattern||'%')) AS passed
FROM required r
LEFT JOIN pg_policies p ON p.schemaname='public' AND p.tablename=r.table_name AND p.policyname=r.policy_name
ORDER BY r.table_name,r.policy_name;

SELECT p.proname,
       p.prosecdef AS security_definer,
       (NOT p.prosecdef) AS invoker_rights,
       coalesce(p.proacl::text,'') AS acl
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
  AND p.proname IN ('elitext_replace_draft_invoice_lines','elitext_approve_payroll_run','elitext_post_accounting_journal','elitext_finance_auto_post','elitext_seed_finance_currency_accounts','elitext_log_consent_event')
ORDER BY p.proname;
