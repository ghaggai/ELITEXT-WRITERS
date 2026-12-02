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

### Remaining web/desktop parity blocker

The browser finance workspace currently writes invoices, payments, credit notes, refunds and expense approvals to their finance tables, but does not post those events to the shared accounting ledger. A rollback-only live test confirmed that approving an expense creates no ledger journal. Its expense approval handler only updates the expense status. The desktop has a separate local automatic posting queue in `src/acct.ts`; the browser AdminWorkspace does not invoke an equivalent workflow. Consequently, the browser financial statements can omit transactions that exist in the browser finance screens. This remains a release blocker and requires a shared, idempotent finance-to-ledger posting workflow plus browser UI integration.

Additional workflow gaps confirmed by source and schema inspection:

- Browser payroll does not load approved unpaid-leave requests or pass unpaid leave days to `prorate`. Desktop payroll does calculate approved unpaid leave. The server payroll validation RPC also validates compensation and statutory deductions without independently validating unpaid leave. The web workflow can therefore calculate full pay where desktop reduces it.
- The browser invoice and payment forms offer GBP and EUR, but the live accounting journal RPC and current exchange-rate model support only KES and USD. Those currencies cannot be reliably posted into the current ledger.
- The browser expense workspace has create and approve/reject actions but no equivalent of the desktop `payExpense` action, payment details or expense-payment journal.

The full Vitest suite, TypeScript check and production build must be rerun after the latest migration and regression test commit. The prior automated-test result recorded below predates these changes.

## Required release acceptance

The code and schema are not production-sign-off until all of the following are completed:

1. Run the full Vitest suite, TypeScript check and production build on the latest V14 commit.
2. Use two separate desktop installations paired to the same test organisation. Create and edit supported records offline on each, reconnect in both orders, and verify convergence and visible conflict handling.
3. Test duplicate delivery, interrupted uploads, retry backoff, page boundaries above one batch, and the 10,000-record safety cap.
4. Test backup and restore with pending outbox events and mapped records.
5. Run signed-in role tests using separate owner, finance, HR, payroll preparer, first-level approver, final approver and ordinary employee accounts. Confirm that both local permissions and Supabase RLS deny unauthorised reads and writes.
6. Verify partial payroll payment, statutory remittance and payroll-to-ledger posting can be retried without duplicate payments, remittances or journals.
7. Verify credit note issue and refund creation across two devices, including retry after an interrupted upload and cloud-to-desktop downloads.

The corrected V14 commit `28b2b65e` passed GitHub Actions validation: 38 test files and 495 tests passed, Supabase Edge Function type-check passed, TypeScript checks passed, and the production build completed successfully. The parallel V3.10 compatibility validation also passed. This confirms automated build and unit/integration coverage for the current branch state. It does not replace the two-install offline/reconnect acceptance, live role-account tests, or backup/restore exercise listed above.