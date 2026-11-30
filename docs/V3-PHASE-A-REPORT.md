# V3.6 report (sales, CRM, secrecy, delivery, deletion)
Verified by 166 automated tests: 15 new backend tests on a real database (rep isolation, lead rules, conversion, order requests, performance; writer cannot submit without files, staff cannot approve, editor approves, only the super admin delivers; finished-file visibility; the migration that removes client visibility from standard roles while keeping custom roles; permanent deletion and erasure for users, writers, employees, clients and leads with all safeguards) plus an extended simulated run of the real app (a salesperson sees only Sales and Tasks and only their own leads; secretary and writer see client numbers and never names; the delete dialog; all pages with data).
Limits to know: client secrecy is enforced in the app's screens and data queries, not by a separate protected layer, so keep your Mac login private and use FileVault; order titles, instructions and invoice project references are free text, so do not type client names there; file attachments live inside the database (20 MB each) and are included in backups; the email button opens your mail app and you attach the saved files yourself; the packaged macOS app and PDF display inside the app window cannot be tested here.

# V3.5 report (Phase E2)
Verified by 150 automated tests, including 9 new integration tests on a real database (budgets spread exactly and are permission-guarded; budget vs actual variances and net profit; ledger dashboard series; payables overdue flags; bank reconciliation including carry-forward, refusal to finish with a difference, and protection of finished reconciliations; task permissions; role-specific alerts; order-file permissions) and an extended simulated run of the real app (Alerts panel, Tasks, Budgets, Reconciliation, new report types, ledger dashboard, all pages with data).
Limits: budgets are annual per account, spread evenly (no seasonal monthly entry yet) and in KES; reconciliation matches by ticking (no statement import or auto-matching); alerts are live lists, not push or email notifications; tasks link to records by typed reference only; no supplier master list (supplier is free text on expenses); files are stored inside the database (5 MB limit); the packaged macOS app and PDF display inside the app window are not testable here.

# V3.4b bug-fix report
Root cause of the reported launch failure: the post-upgrade row-count check included configuration tables the upgrade fills on purpose (accounts), so a correct upgrade looked like data loss. Fixed by checking only business-data tables; repeatable upgrade steps let a previously interrupted upgrade finish. Also fixed: restoring an old backup wiped seeded configuration (accounts, approval rules, tax and payroll rates); action buttons shown to users without permission; silent failures from unhandled errors; a type-check error that would have failed the GitHub build.
Verification: 141 automated tests including a simulated run of the real app (jsdom + real database): first launch and administrator creation, every page and tab empty and with data, detail views, secretary and writer permission views, upgrade of a v2.1 database, the exact failure state from the report, crash-mid-upgrade repair, real data-loss detection, backup/restore round trips with the ledger. Not verified here: the packaged macOS app itself and PDF rendering inside the app window (PDFs were rendered and inspected separately).

# V3 status report (Phases A to E1)

## Phase E1 added (expenses, approvals, documents, withholding tax)
Tested with 125 automated tests in total; 20 new ones run the real expense and withholding code against a real SQLite database: receipt required before submission; one approval for small items and two for large; unauthorised users, own-expense approval and repeat approvers blocked; rejection needs a reason and allows resubmission; USD amounts judged by KES value; auto-approval and protected base rule; payment only from a same-currency cash account; ledger posting of accrual and payment; cancellation reversal; recurring generation without duplicates; withholding tax below/above threshold, catch-up within a month, employees exempt, non-residents 20%; net cash out and WHT liability posting and clearing on remittance; dated tax settings protected once used.
WHT rates (researched Nov 2026, secondary sources; KRA page confirms 5%/3%/20% and the KES 24,000 monthly exemption): remittance deadline conflicts between sources, so it is configurable.
Limits: withholding is applied to writer payments only (not to supplier expenses); no WHT certificates (P-forms) or iTax files; the 'professional vs contractual' classification of writing services is the business owner's/accountant's call (default: professional); approval rules cover expenses only (writer and payroll approvals keep their own fixed workflows); receipts are limited to 5 MB and stored inside the database; approval limits are by amount, not per person.

# Earlier: Phases A to D

## Phase D added (HR and payroll)
Tested: 100 automated tests, including 15 on the pure payroll engine (published KES 100,000 and 50,000 worked examples reproduced to the cent, NSSF cap, SHIF minimum, band boundaries, non-resident, insurance relief, exemption and switch-off flags) and 11 end-to-end tests on a real SQLite database (employees and salary history, per-page pay through payroll, adjustments, workflow order, ledger posting that balances, no double payment, payment reference uniqueness, remittance clearing every statutory liability, draft deletion releasing earnings, dated rate sets and audit rules, leave balance/overlap/approval rules).
Rates (as researched Nov 2026): PAYE 10% to KES 24,000, 25% to 32,333, 30% to 500,000, 32.5% to 800,000, 35% above; personal relief 2,400/month; insurance relief 15% up to 5,000/month; NSSF 6% each on pay up to 108,000 (lower limit 9,000); SHIF 2.75% (min 300); housing levy 1.5% each; NITA 50 per employee. Sources were secondary guides citing KRA/NSSF/SHA; official notices should be checked. NSSF is calculated on gross by default (switchable to basic).
Limits: no proration for part months (adjust manually); amounts rounded to the cent (KRA rounding rules not modelled); no P9/P10 or iTax return files; separation of duties relies on role design rather than forcing preparer and approver to differ; employee self-service not built; document records only (no file storage); contract expiry warnings are shown in the employee profile.

# Earlier: Phases A to C

## Phase C added (accounting)
Tested with 68 automated tests, including 12 that run the real ledger code against a real SQLite database: posting needs a rate; everything posts once and never twice; trial balance balances in KES and USD; P&L (KES 10,000.00 and USD 76.92 for the test data), balance sheet and cash flow reconcile; the database refuses edits and deletes of posted entries and duplicate postings; reversals restore balances and cannot be repeated; manual entries must balance exactly; closed periods reject posting. Two real bugs were found and fixed by these tests (profit sign, plural label) plus one launch-crash bug (hook order) found by lint.
Limits: bank/cash reconciliation, budgets (so Budget vs Actual), accounts payable for suppliers, recurring entries, year-end closing entries (profit is carried as "retained earnings to date"), and Excel .xlsx export (CSV is provided). The Financial Reports page from v2 is still the older invoice-based view; the Accounting reports are the ledger-based ones. Remitly KES amounts are estimated at the entry's rate (actual KES received can differ; a realised FX adjustment can be posted manually to 7000). Partial postings cannot occur: an entry is only counted once fully written and balanced.

# Earlier: Phases A and B

## Phase B added (orders, writers, earnings)
Tested: 45 automated tests (earnings arithmetic incl. the KES 300 vs 450 per page example, order workflow rules, permission rules, write guard); migrations 3001+3002 run on a v2-style database; all new screen queries run against sample data, including a writer-scoped query that returns only that writer's orders with the client name blanked.
Rules enforced in code: only approved earnings can be paid; reassignment blocked once earnings exist; revision and cancellation need a reason; writers can only start and submit their own orders; pay rates are only readable with the `writers.rates` permission (they are not loaded for others).
Limits: writer payments are tracked here but do not yet create accounting entries (Phase C). Contractor withholding tax and employee payroll treatment by classification arrive with the contractor and payroll phases. Approval limits and multi-level approval rules are not yet configurable. Notifications are on-screen "needs attention" lists, not push alerts. Rates are per service, not per assignment type.

# Phase A report

## Completed and tested
| Area | What exists | Verified by |
|---|---|---|
| Versioned migrations | `schema_migrations` table; migration 3001 is additive only; runs once | migration run twice on v2-style data |
| Safety backup | Full JSON backup written to the app's `backups` folder before any migration; if that fails you are asked to save one elsewhere; upgrade aborts if no backup | code path reviewed (needs your Mac for the file-system part) |
| Data preservation | Row counts of every existing table compared before and after; mismatch aborts with the backup path | Python run: 2 clients, 2 invoices, 1 payment unchanged |
| Accounts | First-run administrator setup, sign-in, PBKDF2-SHA256 (600,000 rounds, random salt), 5-failure lockout for 10 minutes, deactivation, admin password reset (forced change at next sign-in), self-service password change, 15-minute idle sign-out, sign-in history | unit tests for hashing, policy, lockout logic reviewed |
| Roles and permissions | 8 default roles, 17 permissions, custom roles, last-administrator protection | 14 unit tests |
| Enforcement | Every database write passes one guard that checks the signed-in user's permission for the table; reads of contact, price and finance data are masked or blocked by permission; search results respect permissions; exports and backup need `backup.manage` | guard mapping unit-tested; screens reviewed |
| Audit | Every audit entry records user, time, action, record, before and after values, and is hash-chained; "Verify audit trail" detects edits and deletions | chain tests: intact, edit, deletion |

## Known limits (honest)
1. **Enforcement is inside the app's front end, not in a separate Rust layer.** A technically skilled person with access to the Mac and the database file could bypass it. Full protection needs the Rust layer or the server (Option B). Use macOS user accounts and FileVault in the meantime; do not hand the secretary your Mac login.
2. The audit chain is tamper-evident, not tamper-proof: someone with raw database access could rebuild the whole chain.
3. Password and role changes take effect at the user's next sign-in.
4. I could not run the packaged app here; first launch on your Mac is the real test of the migration backup folder.

## Not built yet (later phases)
B: orders, writers, assignments, approvals, secretary and writer views. C: chart of accounts, double-entry ledger, KES and exchange rates, bank and cash, statements. D: HR, attendance, leave, Kenyan payroll (rates to be researched at build time and kept as editable configuration). E: contractor payments and withholding tax, expenses with approvals, tasks, notifications, documents, budgets, BI dashboards. Rust enforcement layer.

## Recovery
Settings > Restore backup accepts the pre-migration JSON (it contains all v2 data). Restoring rolls back automatically if it fails.
