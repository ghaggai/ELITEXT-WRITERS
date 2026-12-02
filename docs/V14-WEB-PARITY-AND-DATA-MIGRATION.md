# V14.0 web parity and data convergence tracker

## Target architecture

Elitext desktop and Elitext web are two clients of one organisation data model.

- Supabase is the canonical shared record store whenever a device is online.
- Desktop SQLite remains the durable offline cache and write queue.
- Every local mutation must be captured in the desktop outbox in the same transaction as the local write.
- Every cloud mutation must be organisation-scoped, authenticated, permission-checked by RLS, versioned and attributable to the signed-in member.
- Desktop pulls cloud changes into SQLite without creating a second outbox event.
- Browser workspaces read and write the same Supabase rows used by desktop sync.
- Conflicting concurrent edits are held for review; neither side silently overwrites the other.
- No public client may contain a Supabase service-role or secret key.

The desktop client currently runs its cloud sync cycle every 30 seconds while signed in. Browser operational, finance, HR, accounting and payroll workspaces poll their shared records on a 15-second interval (dashboard data refreshes every 30 seconds). This provides eventual cross-platform convergence; it is not a push-based Realtime subscription yet.

## Browser work delivered in this parity tranche

- Replaced the placeholder letter-mark with the supplied elitext-ui.png and donga-ui.png brand assets already used by desktop.
- Matched the desktop light palette, blue accent, white sidebar, typography, navigation spacing and active-state treatment.
- Reorganised browser navigation to follow the desktop group hierarchy for the currently implemented browser workspaces.
- Added desktop-aligned direct navigation to invoices, payments, credit notes, refunds, expenses, suppliers, accounting, employees, attendance/leave, payroll, billing reports and user/role management. These routes open the corresponding functional workspace and tab, rather than a decorative placeholder.
- Staff navigation now checks the matching permission grants. When a grant is revoked, the browser returns the user to an authorised workspace; Supabase RLS remains the data access enforcement boundary.
- Added periodic cloud refresh to finance, HR, accounting and payroll workspaces while edit forms are closed.

## Existing shared desktop sync coverage

The existing V14 desktop adapters already synchronise these domains to the organisation's Supabase project:

- Clients, services, leads and order headers.
- Order instructions and shared production workflow assignment/stage events.
- Employees, leave requests and effective-dated compensation.
- Sensitive employee payroll profiles through payroll-specific permissions.
- Suppliers and expenses, including approvals, payment and cancellation state.
- Invoices and invoice lines, payments, credit notes and refunds.
- Chart of accounts, exchange rates, posted journals and journal lines.
- Bank reconciliations and statement lines.
- Payroll parameters, runs, payslips, approval steps, payments, remittances and payroll ledger posting.
- Writers, effective-dated writer rates, writer earnings, approval decisions and payment status.
- Tasks and append-only task comments, with version-aware task updates and conflict preservation.
- Owner profiles and owner distributions, preserving owner/recorder attribution and linking posted distribution journals.

See docs/V14-DESKTOP-SYNC.md for the detailed protocol, permission rules and outstanding live acceptance tests.

## Local SQLite domains not yet covered by the shared cloud adapters

A full inventory of the desktop migration definitions identifies additional local tables that are not currently represented by a complete bidirectional Supabase adapter. These must not be treated as migrated merely because the desktop account is connected.

### Production, talent and quality
- contractor_documents
- editorial_reviews, editorial_staff_profiles, editorial_stage_events, editorial_versions, editorial_workflows
- talent_profiles, talent_performance_events, talent_performance_plans, talent_training

### Tasks, HR history and attendance
- attendance, performance_reviews
- employee_contracts, employee_docs, employment_history, leave_types, public_holidays, recruitment_candidates

### CRM and client journey
- client_billing_details, client_custom_rates, client_proposals, proposal_items
- client_interactions, client_followups, client_followup_sequences, client_followup_steps, client_followup_enrollments
- client_referrals, client_acquisition_costs, client_segments, client_revision_requests, lead_activities, sales_commissions

### Accounting, assets and owner operations
- assets, asset_dep, budgets, recurring_journals, recurring_journal_lines, fiscal_years
- wht_certificates, wht_remit, tax_params, hr_settings, approval_policy, approval_rules, approval_steps, order_approval_rules, order_action_requests, order_reviews, order_service_templates, project_instruction_templates, workflow_events, workflow_state, recon_items, recurring_expenses, payment_reminder_log, documents

Some of these tables contain sensitive employee, contractor, tax, payroll or financial information. They need domain-specific schemas, permission rules, immutable workflow handling and reference mapping. A generic JSON dump into a public table would not be a safe migration.

## Local database migration boundary

The desktop SQLite file is stored on the user's Mac. GitHub and Supabase connectors cannot read that local file directly. The safe migration path is therefore an authenticated migration/sync operation executed by the desktop app itself, where the local database is available.

The migration must:
1. Take and verify a full local backup before starting.
2. Pair the local installation with the same Supabase user and organisation.
3. Upload existing records in dependency order (clients/services/employees/writers before dependent orders, invoices, payroll and accounting records).
4. Preserve original business identifiers in per-device mappings; never assume local integer IDs equal cloud UUIDs.
5. Use idempotency keys and optimistic versions so retries cannot duplicate payments, payroll, journals or other immutable records.
6. Validate record counts, monetary totals, relationships and checksums before marking a domain migrated.
7. Keep unresolved duplicates and concurrent edits in a conflict queue.
8. Pull the canonical cloud result back to the desktop and verify both directions.
9. Retain the backup until the owner confirms the migration acceptance report.

No destructive SQLite cleanup or replacement of existing cloud data is part of this process.

## Remaining acceptance requirements

- Complete adapters and browser workspaces for every local domain listed above.
- Replace polling with Supabase Realtime where supported, while retaining polling/reconnect recovery.
- Run two real desktop installations and at least one browser session against the same organisation.
- Verify offline create/update/delete, reconnect, duplicate delivery, interrupted upload, conflict resolution, backup/restore and cross-device visibility.
- Verify owner, admin, finance, HR, payroll preparer, approver, employee and writer permissions using separate authenticated accounts.
- Verify sensitive employee and financial fields are never exposed outside their explicit permissions.
- Validate all records and financial totals against the source SQLite database before migration sign-off.

**Status:** V14.0 web parity is in progress. This document intentionally distinguishes existing shared-sync coverage from the remaining local-only domains. Full parity and complete data migration are not yet signed off.
