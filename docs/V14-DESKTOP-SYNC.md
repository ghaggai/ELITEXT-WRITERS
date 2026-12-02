# V14 desktop synchronisation

## Architecture

V14 keeps SQLite as the desktop system of record while offline and synchronises through the authenticated Supabase user. Desktop sync never uses a service-role key.

- `sync_shared_record_map` maps local keys to cloud UUIDs per organisation and device, retaining the last acknowledged remote version and fingerprint.
- `sync_shared_outbox` captures local changes in the same SQLite transaction as the business write.
- Migration 3024 scopes every outbox event to the bound organisation and device. Legacy unscoped events are bound when the installation is paired.
- Local-domain failures record an error and exponential retry time (30 seconds up to one hour). Conflict events are not retried as ordinary writes.
- Cloud permission checks are combined with local permission checks. Read-only members can download supported records without receiving write access.
- Settings > Cloud sync lists blocked finance, HR, accounting and payroll events without exposing their queued payloads. Transient failures can be returned to the retry queue; data conflicts remain held for record-specific review.
- Cloud pulls are applied with sync triggers suppressed, so a pull does not create a second upload event.
- Backups include record mappings and queued events. Restore suspends shared triggers while restoring and then reinstalls them.

The existing operational protocol continues to synchronise clients, services, leads and order headers. Order instructions have bidirectional version-checked sync and explicit Keep local / Use cloud resolution in Settings > Cloud sync.

## Current domain coverage

| Domain | Current desktop sync behaviour | Remaining limitation |
|---|---|---|
| Employees | Bidirectional employee master-data sync; payroll preparers can download employee data without editing it | Full live role testing still required |
| Leave | Bidirectional leave-request sync; employee self-service is restricted to the current employee identity | Legacy requests without a recorded requester are held; local approvals by another user are uploaded as Pending for cloud re-approval |
| Compensation | Effective-dated compensation history sync | Conflicting histories require manual review |
| Payroll profiles | Separate permission-gated sync for tax identifiers, bank details, statutory exemptions and deductions | Requires payroll.prepare and live privacy/RLS testing |
| Suppliers | Bidirectional sync for supplier code, contact, email, phone, KRA PIN, currency, payment terms, notes and active state | Concurrent edits and identity collisions require manual review |
| Expenses | Bidirectional sync for submitted, approved, rejected, paid and cancelled states, including payment account, reference, date, cancellation reason and actor | Terminal payment/cancellation and final approval sync require the original local actor to match the signed-in cloud identity; otherwise they are held as conflicts |
| Invoices | Multi-line invoice push and pull; server-side total validation; version-guarded draft-to-issued transition; duplicate-safe first upload | Post-sync draft line edits are conflicts until safe line reconciliation is implemented; voiding uses the cloud workflow |
| Payments | Immutable payment push and pull with unique references and invoice-currency validation | A payment without a reference is held for review |
| Credit notes | Credit note header and line push/pull; issue transition uses a remote version guard | Desktop authoring UI is not yet available |
| Refunds | Immutable refund push/pull, requiring mapped original payment and invoice | Desktop authoring UI is not yet available |
| Chart of accounts | Bidirectional account sync | Concurrent edits are conflicts |
| Exchange rates | Effective-dated sync; existing dates are append-only | Corrections require a new effective date |
| Journals | Posted journals upload through the server-side balanced-journal RPC; cloud journals and lines download transactionally | Posted entries remain immutable; reversal linking needs further validation |
| Bank reconciliation | Reconciliation headers and statement lines sync through mapped cash accounts and posted journal lines; matching/completion use server RPCs | Complex ignored-line and cross-device cases still need live testing |
| Payroll parameters | Effective-dated parameter sets sync as versioned records | Conflicting statutory settings require manual review |
| Payroll runs and payslips | Server-side payroll preparation, review, one-level approval, individual salary payments (including partial runs) and statutory remittance RPCs; mapped cloud run status and paid slip refresh | Multi-level/system approvals are not replayed as another user; full two-person testing remains |

## Important safety rules

- The server revalidates payroll calculations. A desktop calculation rejected by the cloud is surfaced; the adapter does not bypass the validation.
- Payroll approval identities are not impersonated. Each local approval level is sent only when the original local approver is signed in; prior cloud approvals are treated as authoritative, and a missing approver identity is held for review. First-level permission now matches the desktop rule: payroll.approve or payroll.approve_l1 may approve level one, while the final level requires payroll.approve. Approval-only devices can download the minimum employee identity data needed to map existing payslips and approve an already-prepared run; they cannot create runs or download compensation and tax profiles.
- Posted journals, payments and refunds are immutable. Corrections require new correcting records.
- Invoice and credit-note totals are checked against line calculations before upload.
- A first-upload collision with different content becomes a conflict. The adapter does not overwrite the other device's record.
- Sensitive employee payroll fields are never included in the ordinary employee payload.
- Permission failures do not crash the rest of the sync cycle. Each domain adapter reports its own error.

## Delivered draft invoice line reconciliation\n\nDraft invoice line edits now move in both directions. Local changes are sent through the version-checked `elitext_replace_draft_invoice_lines` RPC, which validates the invoice is still Draft, checks all lines and recalculates totals in one transaction. Cloud draft edits are downloaded transactionally, replacing local lines and rebuilding their mappings. Issued invoices remain immutable.\n\n## Remaining work before Step 1 can be declared complete

1. Add the missing supplier fields to the cloud schema and sync them in both directions.
2. Add controlled cloud payment/cancellation support for expenses, including verified actor identity and audit fields.
3. Complete safe draft-invoice line reconciliation and cloud-to-desktop status refresh for mapped payroll runs.
4. Add a general conflict review and resolution experience for finance, HR, accounting and payroll. The current Keep local / Use cloud UI is still limited to order instructions; non-instruction conflicts are preserved and reported but are not yet generally resolvable in the UI.
5. Validate pagination against real datasets larger than one batch, including exact page-boundary sizes and datasets approaching the 10,000-record safety cap.
6. Run real two-device tests for offline edits, concurrent changes, duplicate delivery, backoff/retry, reconnect, backup/restore and conflict resolution.
7. Test RLS with owner, finance, HR, payroll preparer, payroll approver and ordinary employee accounts. Automated CI tests alone do not prove production RLS behaviour.

## Live Supabase verification

The expanded read-only schema diagnostic was executed against the connected Supabase project. All 49 required table/column and workflow-function checks passed; every checked finance, HR, accounting and payroll table has RLS enabled. The database policy audit also identified and corrected the missing `payroll.approve_l1` update permission on payroll runs. A trigger-only consent audit function had unnecessary direct API execution rights; these have been revoked from `PUBLIC`, `anon` and `authenticated` without removing the trigger. The correction is recorded in migration history as `payroll_first_approver_update_access` and its deployed policy was re-queried successfully. A second live RLS review aligned expense cancellation with the desktop workflow: finance managers can now cancel approved but unpaid expenses, with cancellation actor and update actor still required to match the signed-in user. Payroll preparers also receive read-only access to leave requests, which the desktop payroll calculator needs to prorate unpaid leave; this does not grant HR write access. HR viewers can download employee and leave records without receiving HR management permissions.

This validates deployed schema presence and policy definitions. It does not substitute for signed-in tests using separate accounts with different permissions.

The focused live RLS diagnostic also passes 10/10 policy checks, including payroll approval, expense payment/cancellation and draft invoice line guards. The three financial/workflow RPCs used by desktop sync are `SECURITY INVOKER`. The consent audit trigger function is no longer directly executable by API roles. Supabase's remaining security advisor warnings are four authenticated security-definer helpers used by existing permission/assignment workflows, plus the project-level leaked-password protection setting; these are documented for the hosting security review.

## Validation boundary

The branch has automated migration, security, adapter and build tests. Those checks do not replace live multi-account, multi-device acceptance testing. Step 1 is not ready to be signed off until the remaining items above are completed and validated.
