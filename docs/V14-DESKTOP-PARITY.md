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

## Required release acceptance

The code and schema are not production-sign-off until all of the following are completed:

1. Run the full Vitest suite, TypeScript check and production build on the latest V14 commit.
2. Use two separate desktop installations paired to the same test organisation. Create and edit supported records offline on each, reconnect in both orders, and verify convergence and visible conflict handling.
3. Test duplicate delivery, interrupted uploads, retry backoff, page boundaries above one batch, and the 10,000-record safety cap.
4. Test backup and restore with pending outbox events and mapped records.
5. Run signed-in role tests using separate owner, finance, HR, payroll preparer, first-level approver, final approver and ordinary employee accounts. Confirm that both local permissions and Supabase RLS deny unauthorised reads and writes.
6. Verify partial payroll payment, statutory remittance and payroll-to-ledger posting can be retried without duplicate payments, remittances or journals.
7. Verify credit note issue and refund creation across two devices, including retry after an interrupted upload and cloud-to-desktop downloads.

The previously documented green baseline was 36 test files and 484 tests on commit `2df3facb`. A later CI run on the pre-navigation-fix V14 commit executed 38 test files and 494 tests: 491 passed and three navigation parity assertions failed because the two new finance pages had not yet been added to the navigation expectation matrix. The navigation rules and tests have since been corrected in V14. The CI run stopped before TypeScript/build validation; the corrected latest branch still requires a fresh full run. Do not report the latest branch as fully validated until that run and the live acceptance tests pass.