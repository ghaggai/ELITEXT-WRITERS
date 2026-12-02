# V14 desktop synchronisation

## Architecture

V14 keeps SQLite as the desktop system of record while offline and synchronises through the authenticated Supabase user. Desktop sync never uses a service-role key.

- `sync_shared_record_map` maps local keys to cloud UUIDs per organisation and device, retaining the last acknowledged remote version and fingerprint.
- `sync_shared_outbox` captures local changes in the same SQLite transaction as the business write.
- Migration 3024 scopes every outbox event to the bound organisation and device. Legacy unscoped events are bound when the installation is paired.
- Local-domain failures record an error and exponential retry time (30 seconds up to one hour). Conflict events are not retried as ordinary writes.
- Cloud permission checks are combined with local permission checks at entity level. Outbox acknowledgement uses the same per-entity permission boundaries, so a member cannot accidentally clear queued edits for a module they cannot manage. Read-only members can download supported records without receiving write access.
- Settings > Cloud sync lists blocked finance, HR, accounting and payroll events without exposing their queued payloads. Transient failures can be returned to the retry queue; data conflicts remain held for record-specific review; after manually reconciling both copies, an explicit Recheck action re-runs the comparison and leaves unresolved differences blocked.
- Cloud pulls are applied with sync triggers suppressed, so a pull does not create a second upload event.
- Backups include record mappings and queued events. Restore suspends shared triggers while restoring and then reinstalls them.

The existing operational protocol continues to synchronise clients, services, leads and order headers. Order instructions have bidirectional version-checked sync and explicit Keep local / Use cloud resolution in Settings > Cloud sync.

## Current domain coverage

| Domain | Current desktop sync behaviour | Remaining limitation |
|---|---|---|
| Employees | Bidirectional employee master-data sync; mapped records refresh for read-only HR/payroll users | Live role and privacy/RLS testing still required |
| Leave | Bidirectional leave-request sync, requester identity checks, idempotent first upload and cloud decision refresh | Legacy requests without a recorded requester are held; local decisions by another user are not impersonated |
| Compensation | Effective-dated compensation history sync | Conflicting histories require manual review |
| Payroll profiles | Separate permission-gated sync for tax identifiers, bank details, statutory exemptions and deductions | Requires payroll.prepare; live privacy/RLS testing remains |
| Suppliers | Bidirectional sync for supplier code, contact, email, phone, KRA PIN, currency, payment terms, notes and active state; read-only mapped refresh | Concurrent edits and identity collisions require manual review |
| Expenses | Bidirectional sync for submitted, approved, rejected, paid and cancelled states, including payment account, reference, date, cancellation reason and actor; reference-based retry recovery | Terminal payment/cancellation and final approval sync require the original local actor to match the signed-in cloud identity |
| Invoices | Multi-line invoice push/pull, version-checked draft line replacement, mapped draft refresh, status refresh and duplicate-safe first upload | Issued invoice lines remain immutable; voiding must use the cloud workflow |
| Payments | Immutable payment push/pull with unique references and invoice-currency validation | A payment without a reference is held for review |
| Credit notes | Credit note header/line push/pull; mapped cloud issue/void status refresh after content verification | Desktop authoring UI is now implemented; controlled cloud voiding and live acceptance remain |
| Refunds | Immutable refund push/pull, requiring mapped original payment and invoice | Desktop authoring UI is now implemented; live cross-device and retry acceptance remain |
| Chart of accounts | Bidirectional account sync, including mapped read-only refresh | Posted journal references prevent unsafe account deletion |
| Exchange rates | Effective-dated sync; existing dates are append-only | Corrections require a new effective date |
| Journals | Posted journals upload through the server-side balanced-journal RPC; cloud journals and lines download transactionally | Posted entries remain immutable; reversal linking needs further validation |
| Bank reconciliation | Resumable header/line upload, retry-safe identity matching, cloud matching/completion RPCs and mapped cross-device refresh | Complex ignored-line and live cross-device cases still need acceptance testing |
| Payroll parameters | Effective-dated versioned sync; mapped parameters refresh for read-only payroll preparers | Conflicting statutory settings require manual review |
| Payroll runs and payslips | Idempotent run creation by period/content; server-side preparation, review, tiered approvals, individual salary payments, remittances and payroll-to-ledger posting; mapped run/slip status refresh | Approvals are replayed only by the original approver; multi-user live acceptance testing remains |
| Writers and rates | Bidirectional writer profiles and effective-dated writer rates; identity mapping prevents duplicate writer profiles | Name collisions require manual identity resolution |
| Writer earnings | Bidirectional earning records, approval-step history, withholding and payment state; cloud decisions are replayed through permission-checked RPCs | Original approver identity is required; live multi-approver acceptance remains |
| Tasks and comments | Versioned bidirectional task sync with conflict preservation; append-only comments use stable local/cloud maps and idempotent retry | Task assignee and creator must map to active cloud members |
| Owner profiles and distributions | Bidirectional owner profile/distribution sync; original owner and recorder attribution is preserved; posted distribution journals are linked through the cloud RPC | Identity mapping and journal availability are required before distribution upload; live cross-device acceptance remains |

## Important safety rules

- The server revalidates payroll calculations. A desktop calculation rejected by the cloud is surfaced; the adapter does not bypass the validation.
- Payroll approval identities are not impersonated. Each local approval level is sent only when the original local approver is signed in; prior cloud approvals are treated as authoritative, and a missing approver identity is held for review. For a two-level run, level one requires `payroll.approve_l1`; final approval requires `payroll.approve`. Single-level runs require `payroll.approve`. Approval-only devices can download the minimum employee identity data needed to map existing payslips and approve an already-prepared run; they cannot create runs or download compensation and tax profiles.
- Posted journals, payments and refunds are immutable. Corrections require new correcting records.
- Invoice and credit-note totals are checked against line calculations before upload.
- A first-upload collision with different content becomes a conflict. The adapter does not overwrite the other device's record.
- Sensitive employee payroll fields are never included in the ordinary employee payload.
- Permission failures do not crash the rest of the sync cycle. Each domain adapter reports its own error.

## Remaining acceptance before production sign-off

The desktop sync adapters, permission boundaries, retry handling and conflict preservation have automated coverage. A new local two-device simulation verifies device-scoped offline queues, concurrent-edit conflict decisions and restoring pending events/mappings. This simulation does not exercise two real desktop installations or the live Supabase network path. These external acceptance checks remain before production use:

1. Run two independent desktop installations against the same organisation and verify offline edits, reconnect in both orders, concurrent edits, duplicate delivery, interrupted uploads, exponential retry, backup/restore and conflict recheck. This is still an outstanding real-device acceptance test.
2. Run signed-in RLS tests with separate owner, finance, HR, payroll preparer, first-level approver, final approver and ordinary employee accounts. The current live policy-definition diagnostic passes 10/10 checks, but it is not a substitute for requests authenticated as each separate role.
3. Exercise pagination with real datasets larger than one batch, exact page boundaries and data approaching the configured safety cap.
4. Verify partial payroll payment, remittance and payroll journal posting end-to-end using real test accounts and confirm that a failed step can be safely retried without duplicate financial records.

The Settings Recheck action safely retries a conflict only after the user has reconciled the local and cloud records; unresolved differences are detected again and remain blocked. One-click per-entity Keep local / Use cloud choices beyond order instructions are a possible usability enhancement, not an automatic conflict policy. Credit-note and refund authoring screens are implemented in `src/CreditRefund.tsx`; the screens use the existing local SQLite tables and outbox triggers. Credit notes are created as drafts and issued as immutable records; refunds are immutable and cannot exceed the unrefunded amount of the original payment. The UI and sync changes still require the validation and live acceptance listed above.

## Live Supabase verification

The expanded read-only schema diagnostic was executed against the connected Supabase project. All 49 required table/column and workflow-function checks passed; every checked finance, HR, accounting and payroll table has RLS enabled. The database policy audit also identified and corrected the missing `payroll.approve_l1` update permission on payroll runs. A trigger-only consent audit function had unnecessary direct API execution rights; these have been revoked from `PUBLIC`, `anon` and `authenticated` without removing the trigger. The correction is recorded in migration history as `payroll_first_approver_update_access` and its deployed policy was re-queried successfully. A second live RLS review aligned expense cancellation with the desktop workflow: finance managers can now cancel approved but unpaid expenses, with cancellation actor and update actor still required to match the signed-in user. Payroll preparers also receive read-only access to leave requests, which the desktop payroll calculator needs to prorate unpaid leave; this does not grant HR write access. HR viewers can download employee and leave records without receiving HR management permissions.

This validates deployed schema presence and policy definitions. It does not substitute for signed-in tests using separate accounts with different permissions.

The focused live RLS diagnostic passes 17/17 policy checks, including payroll approval, expense payment/cancellation and draft invoice line guards. The focused policy diagnostic verifies the key financial/workflow RPCs used by desktop sync use `SECURITY INVOKER` where required and enforce the signed-in member's permissions. The consent audit trigger function is no longer directly executable by API roles. Supabase's remaining security advisor warnings are four authenticated security-definer helpers used by existing permission/assignment workflows, plus the project-level leaked-password protection setting; these are documented for the hosting security review.

## Validation boundary

Latest successful CI on `84aa2c871fa13a40cd383136bedd202166fdc5e9` passed all 42 test files and 510 tests; Supabase Edge Function type-check, TypeScript validation and the production web build also passed. The parallel V3.10 compatibility workflow passed. The branch has automated migration, security, adapter and build tests. Those checks do not replace live multi-account, multi-device acceptance testing. Step 1 is not ready to be signed off until the remaining items above are completed and validated.
