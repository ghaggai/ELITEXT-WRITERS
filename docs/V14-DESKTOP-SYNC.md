# V14 desktop synchronisation

## Current implementation boundary

V14 extends the existing offline-first desktop sync without changing the local SQLite business tables. The local database remains usable while disconnected. Supabase requests run only after a local user has paired the installation with the same organisation and cloud identity.

### Existing operational sync

The existing protocol synchronises clients, services, leads and order headers. It uses durable local-to-cloud mappings, remote version checks, local fingerprints, conflict states and explicit owner/admin conflict resolution.

### Shared-record local queue

Migration 3020 adds:

- `sync_shared_record_map`: per-organisation, per-device local keys, cloud UUIDs, last acknowledged remote versions, fingerprints and conflict state.
- `sync_shared_outbox`: durable local snapshots, retry schedule, attempt count and last error.
- SQLite triggers that queue changes to supplier, expense, employee, compensation, leave, invoice, invoice-line, payment, account, exchange-rate, journal, payroll parameter, payroll-run and payslip records.
- A dedicated instruction trigger for order creation and instruction edits.
- A one-time backfill of existing non-empty order instructions.

Queue triggers run in the same SQLite statement as the business write. No network call is made from a SQLite trigger.

### Implemented shared-record network adapter

Order instructions are now bidirectional:

1. The desktop order must already have a confirmed cloud order mapping.
2. New instruction records are inserted only when no cloud record exists.
3. Updates use the cloud instruction version as an optimistic concurrency guard.
4. Cloud-originated edits are applied locally only if the local fingerprint is unchanged and no local edit is pending.
5. Simultaneous edits, stale versions and first-upload collisions are preserved as conflicts. Neither copy is silently overwritten.
6. Conflict resolution is explicit in Settings > Cloud sync.
7. The order-instruction table's Supabase RLS policies remain the final permission boundary; desktop sync does not use a service-role key.

The desktop runs this adapter during its normal cloud sync cycle, when the user requests a manual sync, and after the browser/device comes online.

### Backup and restore

The new mapping and queue tables are included in JSON backups. Restore suspends shared sync triggers while replacing domain rows, then restores the saved queue and mappings. This prevents a restore from manufacturing duplicate upload events.

## Delivered HR sync tranche\n\nThe current V14 branch now includes bidirectional employee master-data sync, leave-request sync, append-only compensation-history sync, and a separate restricted employee payroll-profile adapter. Employee identifiers, bank details, statutory exemptions and payroll deductions are excluded from the general employee payload. Payroll profiles and compensation use the `payroll.prepare` permission; employee and leave records use `hr.manage`. Updates compare local fingerprints and remote versions, and conflicting edits are retained for review.\n\nThis tranche is implemented in the desktop sync cycle, but still requires live two-device role testing. The current conflict UI is still limited to order instructions, so non-instruction conflicts are surfaced as sync errors and must not be considered fully resolved.\n\n## Delivered supplier and expense sync tranche\n\nThe desktop sync cycle now includes finance-managed supplier and expense adapters. Supplier and expense changes use `updated_at` compare-and-swap because these remote tables do not expose numeric versions. Expenses require their supplier mapping first. The adapter supports Submitted/Recorded, Approved and Rejected states. Draft expenses are not uploaded, and Paid/Cancelled local states are deliberately not downgraded because the current cloud expense schema does not represent them. The current supplier cloud schema also does not carry every desktop-only field (such as supplier code, contact person, KRA PIN, currency and terms), so those fields still need a schema-level parity decision.\n\n## Delivered accounting master-data sync tranche\n\nThe desktop now synchronises chart-of-account records and effective-dated exchange rates under `accounting.manage`. Account updates use remote `updated_at` compare-and-swap; exchange-rate history is append-only and differing values for an existing effective date are conflicts rather than overwrites. Journal entries and lines are not yet synchronised: those must use the server-side posting RPC so balanced, posted journals remain immutable.\n\n## Delivered posted-journal sync tranche\n\nPosted local journals now upload through the `elitext_post_accounting_journal` RPC. The server revalidates balanced totals, account availability and period controls before posting. Cloud posted journals can be downloaded with their lines; local imports are applied as a single SQLite transaction with outbox triggers suppressed. Posted journal records are treated as immutable; changes are conflicts, not updates. Journal line ordering is canonicalised for stable fingerprints.\n\nThis does not yet cover bank statement/reconciliation data, journal reversal linking, and role-specific multi-device acceptance testing.\n\n## Delivered statutory payroll parameter sync tranche\n\nEffective-dated payroll parameter sets now synchronise as one versioned record per effective date. Configuration writes require `payroll.config`; read/download access is separately gated by `payroll.prepare` or `payroll.config`. Updates use remote versions, and independently changed statutory parameters are retained as conflicts rather than silently merged.\n\nPayroll runs, approvals, payslips, payments and remittances still require their server-side payroll RPC workflows and are not yet synchronised.\n\n## Delivered bank reconciliation sync tranche\n\nBank reconciliation headers and statement lines now synchronise using mapped cash/bank accounts and mapped posted journal lines. Matching is performed through `elitext_match_bank_statement_line`, and completed reconciliations use `elitext_complete_bank_reconciliation`; the desktop does not directly mark a cloud reconciliation complete. The adapter derives the opening balance from the local closing balance and signed statement transactions. A local reconciliation marked Done with ignored or unmatched lines is not promoted to Completed in the cloud and is reported for review.\n\n## Delivered payroll run and payslip sync tranche\n\nPayroll runs now use the server-side `elitext_create_payroll_run` workflow, which revalidates the statutory calculation and effective-dated employee data before creating cloud payslips. Review, approval, payment and statutory remittance operations use their dedicated RPCs. Payroll approvals are never impersonated: the adapter checks whether the local reviewer/approver identity matches the currently authenticated cloud user. Multi-level or system approvals that cannot be faithfully attributed are retained as conflicts for approval in the cloud. Cloud payroll runs, approvals, paid payslip states and statutory remittance references can be imported to the desktop.\n\nThis still needs full role-based live testing, especially two-person approvals, terminated employees, prorated/unpaid-leave runs, and the exact interaction between local and server statutory calculations. A server rejection is surfaced rather than bypassed.\n\n## Delivered invoice, payment, credit note and refund sync tranche\n\nDesktop invoices now upload through the server-side multi-line invoice RPC, with local totals checked against the computed line items before upload. Draft-to-issued transitions use the remote version guard and invoice issue validation. Invoice creation is idempotent across retries by checking the invoice number before creating a new cloud record. Payment uploads require unique references and use the invoice currency; cloud credit notes and refunds are downloaded only after their parent invoice/payment mappings exist. Local credit note and refund records can also be pushed: credit notes upload their lines and use the version-guarded issue transition; refunds are immutable and require mapped original payment and invoice records.\n\nThe current desktop model does not yet provide full credit-note/refund authoring workflows. These records are stored locally for synchronisation and visibility, but creating and managing them from the desktop remains part of desktop feature parity. Invoice edits after first sync are treated as conflicts pending a safe draft-line reconciliation workflow.\n\n## Leave request actor integrity\n\nA new local migration records the username that submitted each leave request. New requests now preserve that actor. Legacy requests without requester identity are not uploaded under the sync operator's account. Employee self-service users can download their own employee mapping and synchronise only leave requests submitted under their own local identity. Payroll preparers can download employee master records without gaining permission to edit those records. If a desktop request was already approved or rejected locally, it is uploaded as Pending and flagged for cloud re-approval rather than impersonating the original approver.\n\n## Organisation and device isolation for the offline queue\n\nMigration 3024 adds organisation and device ownership to every shared outbox event. All finance, HR, payroll and instruction triggers now capture the active cloud organisation and installation identity. Existing unscoped offline events are assigned to the bound organisation on first authenticated sync. Queue retries, conflict updates, acknowledgements and pending counts are scoped to that same organisation and device. Employee master-data and restricted payroll-profile triggers now have distinct trigger identities, preventing the sensitive-profile trigger from being shadowed by the ordinary employee trigger.\n\n## Remaining adapter work

The SQLite triggers intentionally capture changes for the other listed domains, but those event types are not yet uploaded or downloaded by the shared-record network adapter. The manual sync screen reports them as **Other queued** rather than pretending they have synchronised.

The remaining adapters must be implemented with table-specific relationships and permission checks:

- Suppliers and expenses, including approval and payment state.
- Employees, compensation, leave, and restricted payroll tax/bank profiles.
- Multi-line invoices, payments, credit notes and refunds.
- Chart of accounts, journals, reconciliation records and statement lines.
- Payroll parameters, prepared runs, approvals, payslips, payment status and remittances.

Payroll uploads must go through the server-side payroll validation workflow, not direct table writes. Posted journals and payment/refund records must remain append-only. Cloud-to-desktop pulls must preserve local edits and never downgrade immutable accounting or payroll states.

## Validation requirements before declaring parity

- Fresh install and upgrade migration tests, including existing-record backfill.
- Backup/restore tests with queued events and mapping state.
- TypeScript and production build.
- Automated adapter tests for each entity, relationship and permission.
- Two-device tests for offline edits, concurrent updates, retry after network loss, duplicate delivery and conflict resolution.
- Owner, finance, HR, payroll preparer, approver and assigned-staff account tests.
