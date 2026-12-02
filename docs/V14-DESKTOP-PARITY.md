# V14 desktop parity and offline operation

## Scope

The desktop application remains a local-first SQLite application. Its business workflows must continue to work when the network is unavailable. Supabase is the organisation-scoped shared copy and synchronisation target, not a replacement for the local working database.

## Functional coverage

| Capability | Desktop implementation | V14 shared-data coverage |
|---|---|---|
| Accounting and financial statements | Existing chart of accounts, journals, exchange rates, ledger reports and financial statements | Accounts, exchange rates and posted journals synchronise; statements are derived from the ledger |
| Invoices, credit notes, refunds and payments | Existing invoice/payment workflows plus the V14 credit-note and refund screens | Invoice headers/lines, payments, credit-note headers/lines and refunds synchronise |
| Bank reconciliation | Existing statement import, matching and reconciliation workflow | Reconciliation headers/lines and controlled match/complete RPCs synchronise |
| Employee management and leave | Existing employee, compensation, attendance and leave workflows | Employee, compensation and leave records synchronise with separate HR permissions |
| Payroll | Existing Kenyan payroll calculation, statutory parameters, review, tiered approvals, payslips, payment, remittance and reports | Payroll parameters, runs, payslips, approvals, remittances and ledger posting synchronise through validated cloud workflows |
| Internal instructions and order management | Existing order lifecycle, assignments, production workflow and private instructions | Order headers use the operational sync protocol; instructions and shared workflow records use version-aware cloud adapters |
| Roles and administration | Existing local permission matrix, user/role administration and page-level permission checks | Organisation memberships, RLS and cloud permission checks apply to shared records |

## V14 desktop additions

- Added `src/CreditRefund.tsx` with draft/issue credit-note authoring and immutable refund recording.
- Credit notes are tied to issued invoices, calculate line discounts and tax, prevent quantities above the original invoice quantities, and enforce the remaining invoice credit allowance.
- Refunds are tied to an original payment and invoice, require a unique refund reference, and cannot exceed the remaining refundable payment amount.
- Added dedicated Finance navigation entries for Credit notes and Refunds.
- Added unit coverage in `src/credit-refund.test.ts` and `src/accounting-adjustments.test.ts`.
- Issued credit notes and refunds post idempotent journal entries to the local ledger. Credit notes reduce revenue, tax liability and receivables; refunds reverse receivables or customer advances against the selected cash account.
- Invoice balances, outstanding receivables and payment history account for issued credits and refunds.
- Serialized shared desktop sync cycles so timer, reconnect and manual refresh triggers cannot run overlapping V14 shared sync operations.
- Refresh desktop query views after a completed cloud sync so cloud-originated finance, HR, accounting and payroll updates become visible without requiring an unrelated manual edit.

## Offline and synchronisation guarantees implemented

- SQLite remains the desktop source of truth while offline.
- Shared-record changes are written to a durable local outbox in the same transaction as the local business write.
- Outbox records are scoped to the paired organisation and device.
- Cloud record mappings preserve the remote UUID, acknowledged version and last-synced fingerprint.
- Version/fingerprint checks preserve independently edited records as conflicts instead of silently overwriting either copy.
- First-time credit-note uploads use the atomic `elitext_issue_credit_note` RPC; local drafts remain on-device until issuance. Refund balance checks lock the original cloud payment row to serialize concurrent refund attempts.
- Transient failures use bounded exponential retry; conflict records remain held for manual reconciliation.
- Cloud-originated writes suppress local sync triggers to prevent echo uploads.
- Backup and restore include shared record mappings and queued events.
- Sensitive employee payroll details use a separate permission-gated entity and are excluded from ordinary employee sync.
- Payroll approval identities are never impersonated during replay.

## Live Supabase verification

Checked against project `tcccvqwwpyecnoasoqmg` on 2 December 2026:

- Project status is healthy.
- All 49 public tables have row-level security enabled; no public table was found with RLS disabled.
- The live refund guard locks the original payment row before checking cumulative refunds.
- The live credit-note RPC permits Issued, Part Paid and Paid invoices and locks the invoice while checking the remaining credit allowance.
- The Supabase security linter still reports leaked-password protection disabled and four callable SECURITY DEFINER functions. These are separate security-hardening items; they do not indicate that the 25 checked tables lack RLS and should be reviewed before production sign-off.

## Live end-to-end workflow tests — 2 December 2026

All live workflow tests below used temporary rows inside explicit transactions and rolled back the transactions. No test clients, invoices, payments, employees, payroll runs, journals or bank reconciliations were retained.

- Invoice lines → issue invoice → partial payment → credit note → refund: passed after applying `20261202195000_multiline_invoice_header_totals.sql`. The test verified invoice totals, payment balance, credit-adjusted paid status and refund-adjusted part-paid status.
- Paid invoice → credit note: passed against the live RPC. The two earlier branch migrations that replace this RPC were also corrected to retain support for Issued, Part Paid and Paid invoices, with a regression test added.
- Employee → compensation → approved leave → payroll preparation → review → approval → payslip payment → payroll journal → PAYE remittance: passed for one employee and one approval level. The resulting payroll journal balanced.
- Posted journal → bank statement line → match → complete reconciliation: passed.

### Finance and payroll parity update — 2 December 2026

The previous browser-to-ledger and unpaid-leave gaps have been addressed in V14 and deployed to the connected Supabase project.

- Finance migrations `20261202210000_finance_auto_ledger_posting.sql`, `20261202211500_finance_auto_post_payment_fix.sql`, `20261202214500_finance_sync_post_permission.sql`, `20261202220000_finance_mobile_money_account_mapping.sql` and `20261202223000_finance_auto_post_rls.sql` and `20261202225000_finance_account_read_lock.sql` complete source-triggered, idempotent ledger postings for issued invoices, payments, issued credit notes, refunds, approved expenses and expense payments. Finance managers and accounting posters can sync source journals; manual journals still require `accounting.post`.
- KES and USD have separate receivable/revenue/tax accounts. The browser finance workspace now seeds the accounting chart before finance operations for owners/administrators and exposes an expense payment action. USD entries require an effective exchange rate. Browser currency choices are restricted to KES and USD because the current ledger does not support GBP/EUR.
- Approved expenses debit the selected/default expense account and credit accounts payable. Marking an expense paid settles payables against the selected bank/cash account. Cancelling an approved unpaid expense creates a dated reversing journal.
- Payroll now stores `prorationBasis` and `deductUnpaidLeave` in effective-dated shared parameters. Both desktop and browser use the same payroll engine; approved leave with type `Unpaid` reduces basic salary and allowances by the weekday proportion. The browser loads approved leave, and the server independently recalculates the deduction before accepting a payroll run. Terminated employees with an end date are included for final pay.
- Browser payroll uses local calendar dates for payroll periods and remittance dates to avoid timezone drift.

### Live finance and payroll validation — 2 December 2026

All temporary workflow rows were created inside explicit transactions and rolled back.

- Invoice issue → partial payment → credit note against a paid/part-paid invoice → refund: passed. Each source generated a posted journal.
- Expense record → approval → payment: passed. Both accrual and settlement journals were created.
- All six finance journals (invoice, payment, credit note, refund, expense and expense payment) balanced in base KES currency. Invoice balance/status returned to Part Paid after the refund.
- KES invoice/payment and USD expense/payment postings passed with effective FX conversion. M-Pesa receipts and refunds mapped to the KES mobile-money account.
- The first finance test exposed a bad payment-trigger invoice lookup. A follow-up migration corrected it; the complete workflow then passed.
- Payroll test with five approved unpaid weekdays: the server rejected full salary, accepted the correctly prorated basic salary and allowances, and persisted the expected net pay. The test was rolled back.
- Focused live RLS policy diagnostic passed 17/17 checks, including source-scoped ledger insert/update/read permissions. A transaction temporarily converted the test membership to a staff role with `finance.manage` but no `accounting.post`: invoice issue successfully posted through RLS, while manual journal posting was denied. All test changes were rolled back.

The following release acceptance remains open:

- A real two-install desktop ↔ browser test on separate devices has not been performed from this connected development environment. A local SQLite two-device simulation now covers device-scoped offline queues, concurrent-edit conflict decisions and backup restoration, but it is not a substitute for two real desktop installations.
- Finance-only and accounting-only posting paths were exercised under the `authenticated` database role with temporary staff permissions: finance-only can auto-post finance documents but cannot post manual journals; accounting-only can post/sync source journals. Separate live sessions for HR, payroll preparer, approver and employee roles remain unverified.
- Pagination and retry acceptance with real large datasets, interrupted network uploads, and partial payroll payment/remittance replay remain to be exercised.
- Backup/restore now runs in a single SQLite transaction, so a failed restore rolls back data and trigger changes atomically. Automated round-trip and failure-recovery tests are in the suite; a real user backup/restore on a desktop installation remains outstanding.

The branch is not production-signed-off until the remaining external acceptance checks below pass.
 
## Required release acceptance

The code and schema are not production-sign-off until all of the following are completed:

1. **Completed:** GitHub Actions on `e13ac07f237acf08f33d2bdd081e3f5353d5b964` passed all 42 test files / 509 tests, Supabase Edge Function type-check, TypeScript check and production web build. The parallel V3.10 compatibility workflow also passed.
2. Use two separate desktop installations paired to the same test organisation. Create and edit supported records offline on each, reconnect in both orders, and verify convergence and visible conflict handling.
3. Test duplicate delivery, interrupted uploads, retry backoff, page boundaries above one batch, and the 10,000-record safety cap.
4. Test backup and restore with pending outbox events and mapped records.
5. Run signed-in role tests using separate owner, finance, HR, payroll preparer, first-level approver, final approver and ordinary employee accounts. Confirm that both local permissions and Supabase RLS deny unauthorised reads and writes.
6. Verify partial payroll payment, statutory remittance and payroll-to-ledger posting can be retried without duplicate payments, remittances or journals.
7. Verify credit note issue and refund creation across two devices, including retry after an interrupted upload and cloud-to-desktop downloads.

Latest CI is green on `84aa2c871fa13a40cd383136bedd202166fdc5e9`: 42 test files and 510 tests passed; Supabase Edge Function type-check, TypeScript check and production web build passed. V3.10 compatibility validation passed as well. Automated validation does not replace real two-install, signed-in role and user backup/restore acceptance.