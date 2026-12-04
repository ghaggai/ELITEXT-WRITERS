# Elitext

**Version 1.0.0** is the first completed release of Elitext Writers Manager. Version labels used before it (V2 to V3.12, V14, V15) are development history.

Elitext is an offline-first business management application for writing and editorial service businesses. The desktop app uses a local SQLite database and can connect to Supabase for organisation-scoped cloud identity and synchronisation. A separate browser workspace provides controlled access to selected cloud records.

## What is included

- **Unified sign-in:** staff authenticate with their regular Elitext username and password. Where the local user has a provisioned email and matching Supabase Auth account, the same password is used for the cloud sign-in during the same login action. Users without a linked email or when cloud configuration is absent can continue with local access. Cloud access still requires an active organisation membership.
- **Offline-first desktop:** local SQLite remains the operational database. Supabase sessions and refresh tokens are held in memory, while local sync metadata stores identity mappings rather than credentials.
- **Cloud and web workspace:** organisation-scoped client, service, lead and order data, with version checks and conflict-aware updates.
- **Client onboarding and portal:** secure onboarding links, document collection, isolated client portal membership and limited client-facing order progress.
- **Messaging foundation:** campaign and consent records, queued delivery, provider callbacks, retry auditing and server-side dispatch adapters. Email delivery is designed around Brevo; WhatsApp delivery uses the official WhatsApp integration.
- **Business operations:** the V3.10 editorial workflow, talent management, client relationship history and financial intelligence remain included.
- **Source of truth:** the `main` branch.

## Upgrade and deployment notes

- Application version: **1.0.0**. Changes are recorded in [CHANGELOG.md](CHANGELOG.md).
- Before publishing the tag or installer, complete the [V1.0.0 launch checklist](docs/V1.0.0-LAUNCH-CHECKLIST.md).
- Latest local SQLite schema migration: **3029**. Existing databases should be backed up before upgrading.
- Latest local SQLite schema migration: **3028**. Existing databases should be backed up before upgrading.
- Supabase migrations are in `supabase/migrations/`; apply them to the intended Supabase project before enabling cloud features. Their timestamps are kept aligned with the remote migration ledger; verify with `supabase migration list --remote` before each deployment.
- Supabase Edge Functions are in `supabase/functions/`. Configure server-side secrets in the Supabase project; never commit service-role keys or local `.env.local` files.
- Copy `.env.example` to `.env.local` for local development and supply the Supabase project URL and publishable key. The publishable key is intended for client use; service-role keys must remain server-side.
- The CI workflow validates tests, TypeScript and the production build. The Intel macOS DMG workflow also runs for pushes and pull requests to `main`.

## Current boundaries

- Supabase Auth users and active organisation memberships must be provisioned by an organisation owner before staff can use cloud sync.
- Local-only mode remains available, but cloud-backed pages and synchronisation require valid Supabase configuration and membership.
- Electronic signatures are not included in this release.
- External provider credentials, webhook secrets, WhatsApp templates and Supabase Edge Function secrets must be configured separately. A successful frontend build does not prove those external services are provisioned or operational.

---

## V3.10 additions

### Editorial production and quality
- Editorial progression: Writer submission → Editor → Proofreader → Quality assurance → Final approval → Delivered.
- Six-point quality checklist: grammar, formatting, referencing, instructions, originality and completeness.
- Review scores and reviewer feedback are stored separately from writer productivity metrics.
- Writer submission automatically opens the editorial queue. Failed checks return work to the writer; resubmission returns it to Editor. All checklist items must pass to advance, and final editorial approval is required before the existing order workflow can approve earnings or deliver to the client.
- Stage owners can be assigned to reviewers, and the dashboard shows reviewer workload.
- Client revision requests record reasons, deadlines, billable decisions and completion status.
- Version metadata and approval history, plus service-specific instruction templates and reusable checklists. Files themselves continue to use the existing order document storage.

### Client relationships
- Client interaction history for calls, meetings, email, WhatsApp, complaints, referrals and other contact, embedded in Sales.
- Repeat-client rate and manual client acquisition cost records support retention and CAC reporting.
- Manual follow-up reminders with due dates, completion status and overdue tracking.
- Client 360 view with interaction timeline, assignments, authorised invoice/payment history, complaints, revision requests and referrals.
- Follow-up records with due dates, completion status and an overdue view.
- Quotation, proposal and agreement metadata records, referral tracking and sales commission recording/approval.
- Client segments and campaign tables are present but do not yet execute targeted campaigns.

### Talent management
- Writer specialisations, eligible services, workload capacity, availability and active assignment count.
- Separate employee profiles for editors and proofreaders.
- Training records, recruitment pipeline, contractor document and expiry records, performance history and improvement plans.
- Writer recommendations rank available capacity using specialisation/service match, reviewer ratings and recorded on-time history; recommendations do not auto-assign.

### Financial intelligence
- Assignment-level contribution analysis by assignment, client and service, plus writer-level analysis for authorised roles.
- Approved and paid writer earnings are converted from KES to USD using the stored exchange rate on the earnings date.
- Additional direct costs can be allocated to an assignment for editing, proofreading, payment fees, platform fees and other costs.
- Missing FX is flagged as incomplete rather than silently treated as zero.
- Direct-cost allocations are management analytics only and do not post to the general ledger. Record the underlying expense through the normal Finance workflow.
- Weighted sales-pipeline estimates, issued-invoice collection outlook by due date, upcoming recurring expense schedules, and manually recorded client acquisition cost (CAC) are displayed alongside profitability.

## V3.10 permissions and navigation
The **Production & Intelligence** section appears only for roles with relevant V3.10 permissions. The Admin / Super User retains full access. Separate permissions cover production, talent, CRM relationships, profitability and direct-cost entry. The client relationship workspace sits inside the existing Sales page. Sales Representatives see only their own clients and interactions; Sales Managers see the full team view.

## V3.10 upgrade and safety
- App version: **3.10.0**.
- Schema migration: **3012**.
- New editorial, talent, CRM and direct-cost tables are included in backup and restore.
- Existing protected-table row-count checks remain enabled.
- Create a fresh backup before upgrading a production database.

## V3.10 limitations and next steps
The V3.10 CRM records interactions and schedules multi-step follow-up reminder tasks, but it does not send email or WhatsApp messages automatically. Proposal/agreement PDF generation and signatures, segmented campaign execution and external email/WhatsApp delivery, referral commission settlement and sales commission payment processing are not yet end-to-end workflows. Pipeline-weighted revenue is estimated from lead stages; scheduled invoice receivables and recurring expenses are shown as an outlook, not a full cash-flow forecast. Customer acquisition cost (CAC) is calculated from manually recorded acquisition spend per distinct acquired client; channel-level attribution is only as complete as the entries staff record.

Assignment contribution uses issued invoice revenue, approved/paid writer earnings converted using the stored KES/USD rate on the earnings date, and explicitly recorded USD editing, proofreading, payment and platform costs. It is a contribution measure, not full net profit; overhead, tax, all payment costs and unallocated direct expenses may remain outside it.

## V3.10 build
- Intel macOS target only: `x86_64-apple-darwin`.
- The Intel DMG workflow is manual-dispatch only, runs on GitHub’s `macos-15-intel` runner, and is not run automatically by CI.
- CI validation runs tests, TypeScript checking and the production web build. No DMG installer is generated by the CI workflow.

---

## Previous release: V3.9b
**V3.9b** (app version 3.9.1) builds on the V3.9 connected client journey. It adds a linked Super User / Owner identity across the employee and writer records, plus a dedicated dividend and owner-pay workflow. Migration 3011 preserves existing business records; make a backup before upgrading.

**The menu**

| Group | Sections |
|---|---|
| Workspace | Dashboard, Tasks, My HR |
| Sales & Delivery | Sales, Clients, Orders, Services & Pricing |
| Finance | Invoices, Payments, Expenses, Suppliers, Accounting, Owner's Pay |
| HR & Payroll | Employees, Writers, Attendance & Leave, Writer Earnings, Payroll |
| Reports | Billing Reports, Analytics |
| Administration | Users & Roles, Settings |

Each person sees only the sections their role allows, as before. The Super User / Owner account has full access and can be linked to employee and writer records without creating a second login.

**Where things moved**

| V3.8b | V3.8c |
|---|---|
| HR | HR & Payroll > Employees (employees, contracts, documents, performance, HR reports) |
| HR > Attendance, Leave, Holidays, Policies | HR & Payroll > Attendance & Leave |
| Accounting > Suppliers, and Expenses > Suppliers | Finance > Suppliers |
| Financial Reports | Reports > Billing Reports |

**What is new on screen**

* One design for every page: page titles, tabs, filter bars, tables, forms, buttons, status badges and dialogs, in light and dark themes.
* A **New** button on every page for the common create actions your role allows.
* Menu groups fold away, and the menu can be narrowed to icons.
* Alerts open the exact tab that needs attention. Search results no longer move you off your page. Escape closes dialogs.
* Rejecting an order approval, voiding a certificate and ending a contract now ask for the reason inside the app.
* The Elitext and Donga Marketing logos in the app have transparent backgrounds. The artwork is unchanged; in dark mode a thin light edge keeps it readable. PDFs use the original files.

See docs/V3.8c-REPORT.md for the audit, the full list of changes, the tests and the limits. Menu paths in the older notes below use the V3.8b names.

---

## Earlier release notes (V3.8b and before)
**V3.8b:** the app (Dock, Finder, DMG) now uses the glossy blue quill icon. Its source is `src/assets/app-icon-1024.png` (transparent background, standard macOS icon grid); the build regenerates every icon size from it, and the ready-made set is in `src-tauri/icons`. The original icon is kept as `src/assets/app-icon-original-1024.png`, and the Elitext logo inside the app and on PDFs is unchanged.

**What changed in V3.8**

1. **Part-month pay** (HR > Policies): starters are paid from their start date, leavers up to their last working day, and a mid-month salary change from its effective date. Choose calendar days or working days. Approved unpaid leave is deducted. Each part-month payslip explains how it was worked out. A leaver must have an end date (last working day) and is included in the final month's payroll.
2. **P9, P10 and iTax files** (Payroll > Tax returns): P9 tax deduction card per employee (PDF, or Excel for everyone), P10 annual return and the monthly PAYE return in the iTax employer-return layout (Excel/CSV), with a checklist of problems (missing or malformed KRA PINs, unapproved months).
3. **Employee self-service** (new role "Employee", page "My HR"): employees sign in and see their own approved payslips, P9, leave balance and requests, attendance, profile and shared documents. Link a sign-in account to the employee under HR > Employees > Edit.
4. **Public holidays and leave rules** (HR > Holidays, HR > Policies): the Kenyan list is built in (Easter worked out; Sunday holidays move to Monday); add Eid and days declared by the President. Holidays are not counted as leave days. Carry-over limit and expiry, first-year proration, per-type yearly caps (maternity/paternity in calendar days), per-employee entitlement.
5. **Employment history, contract renewals, attendance reports**: automatic history of role, department, type and status changes; contracts with renewal chain and expiry alerts; nine HR reports (attendance summary, by day, lateness, leave taken, balances, headcount and turnover, contracts, documents, history) with CSV, Excel and PDF; "Mark everyone present".
6. **Employee document files**: attach scanned files (PDF, images, Office) to document records; open, delete, and share with the employee (warning letters are never shared).
7. **Productivity analytics** (page "Analytics"): writer turnaround, on-time rate, revision rate, first-time approval, reviewer ratings (rate an order on its page) and a transparent quality score; employee productivity (attendance, tasks, order activity, pages, review rating).

Upgrading from V3.7 is automatic (migration 3009, safety backup as before) and keeps all data. Existing contract documents with an expiry date become contract records. See docs/V3.8-REPORT.md for decisions, defaults and limits.

---

## Earlier release notes (V3.7b and before)
**V3.7b fix:** the dashboard's "Where the money goes" list worked out every cost in KES but printed it with a $ sign, so an account kept in USD (6900 Bad debts) showed e.g. $1,560 for a real $12 write-off. Each cost now shows in its own account's currency ($ for USD accounts such as 6900, KES for the rest); only the bar length uses KES so costs stay comparable.

**What changed in V3.7**

1. **Withholding tax certificates** for writers (Accounting > Withholding tax): one per writer per month, numbered WHTC-YYYY-NNNN, PDF, void and reissue. Needs the writer's KRA PIN and your business KRA PIN (Settings).
2. **Writer earnings statements** (PDF per writer and period) and **payment schedules** (Earnings page, PDF and Excel).
3. **Suppliers and supplier bills**: a supplier list replaces the free-text supplier box. A supplier has one billing currency and payment terms; the due date is filled from the terms. Bills are expenses linked to a supplier, so they use the same approvals. Reports: Accounts payable and Supplier aging (Not yet due, 1-30, 31-60, 61-90, over 90 days). Old free-text suppliers are converted to list entries automatically on upgrade.
4. **Year-end closing**: Accounting > Year-end revalues USD balances, posts one closing entry into 3200 Retained earnings, and locks the books. Comparative statements: P&L quarterly and annual, balance sheet quarterly and annual.
5. **Real Excel (.xlsx) export** for every report (accounting, payroll, financial reports, payment schedule), with bold headers, frozen header row, numbers stored as numbers.
6. **Asset register with depreciation** (straight-line or reducing balance), monthly posting, disposal with gain or loss, asset register and depreciation schedule reports.
7. **Recurring journal entries** and **budgets by month or season** (type each month, or spread a yearly total using seasonal weights).
8. **Bank reconciliation upgrade**: import a bank or M-Pesa CSV; lines are matched automatically (exact amount, 5-day window, reference), unmatched lines can be booked in one click.
9. **Multi-level approvals for writer payments and payroll** with amount limits (Expenses > Writer payment rules / Payroll rules). New permissions: Final approval of large writer payments, First-level payroll approval. Default is one level, exactly as before.
10. **Approvals for order actions** (Settings > Approvals for order actions): assign, approve work, request revision, cancel, deliver can each be set to "Require my approval", optionally only for orders above a page count. Requests wait in a list on the Orders page.
11. **KES / USD fixes**: see docs/V3.7-REPORT.md.

Upgrading from V3.6 is automatic and keeps all data (migration 3008, with a safety backup as before). Back up first anyway.

---

## Earlier release notes (V3.6 and before)
**What changed in V3.6**
- **Client secrecy.** Every client now has a client number (CL-0001...), created automatically. **Only you, the super administrator, see client names, emails, phones and billing details.** Everyone else (secretary, supervisors, editors, writers, accountants, HR) sees only the client number: on orders, invoices, payments and reports. Invoices can only be created by users who may see client details (by default just you), and invoice PDFs seen by others show the client number only. On upgrade the app removes client visibility from the standard roles (roles you created yourself are not touched); you can grant it again under Users & Roles if you ever want to.
- **Sales section and CRM.** New roles: **Sales Representative** (sees only the Sales section, their own leads and their own clients, plus their personal Tasks and Alerts) and **Sales Manager** (the whole team, assignments, performance). Pipeline board (New, Contacted, Qualified, Proposal, Negotiation, Won, Lost), lead list, activity log (calls, emails, meetings, WhatsApp, notes), next follow-up dates with overdue highlighting and alerts, estimated value, lost reasons, follow-up tasks, **Convert to client** (creates the numbered client owned by that salesperson), **My clients** with the client's order status, and **Request a new order** straight from the CRM. A rep never sees another rep's leads or clients.
- **From client to delivery.** Sales wins the client, then an order is created (by sales or the secretary, by client number). Each assignment has its own order number (ORD-...). The secretary assigns a writer. The writer sees the client number only, works, then **uploads finished files of any kind** (documents, images, slides, anything; up to 20 MB each, several at once) to their portal and submits (submission is refused without files). The **supervisor or editor** sees the job and the files, then approves it or sends it back with feedback. Only **you** can then **Deliver to client**: save all finished files, email the client, and record the delivery. Nobody else can deliver or see the client's identity. Finished files are visible only to the writer, editors/supervisors and you.
- **Permanent deletion.** You can delete a user, writer, employee, client or (sales manager or you) a lead permanently: type DELETE to confirm. If the person is tied to invoices, orders, earnings or payslips, deleting them would break your accounts, so the app tells you and offers **Erase personal data** instead: names, contacts, IDs, files and invoice details are wiped for good while the figures stay. Make a backup first.
- Upgrading from V3.5: the app backs up your data, adds the new tables and gives every existing client a number. Existing data is kept.

# Elitext Writers Manager V3.5 (Phases A to E2)
**New in V3.5**
- **Alerts** (button in the top bar, with a count): a live list of what needs *you*, based on your role: expenses, writer earnings, payroll and leave waiting for your approval; approved payments to make; orders to assign, overdue or due within 3 days, submitted work to review; overdue client invoices; payroll and withholding-tax remittances overdue; contracts expiring in 30 days; transactions waiting to be posted; your overdue tasks. Each item opens the right page. People only see what they are allowed to act on.
- **Tasks:** everyone can keep their own task list; managers (the Operations Manager role by default) can see all tasks and assign them to others. Priority, due date, a link to a client/order/employee/expense/invoice, comments, status, overdue highlighting.
- **Budgets and Budget vs Actual** (Accounting > Budgets, Reports > Budget vs actual): set an annual KES budget per revenue, cost or expense account (spread evenly over 12 months), then compare any period of a year with actual ledger results: variance and % of budget.
- **Business performance dashboard** (Dashboard, for finance roles): revenue, costs, net profit and margin, receivables and payables, revenue vs costs by month, where the money goes, cash and bank balances, all from the ledger.
- **Bank and M-Pesa reconciliation** (Accounting > Reconciliation): enter the statement closing balance, tick the ledger lines that appear on the statement, finish when the difference is 0.00. Reconciled lines are carried forward.
- **Accounts payable report** (Reports > Accounts payable): approved unpaid expenses with due dates and overdue flags (set a payment due date on an expense request).
- **Files on orders:** staff and the assigned writer can attach files to an order (instructions, finished work); anyone with access to the order can view or save them.
- Still to come: withholding-tax certificates, part-month payroll and P9/P10/iTax files, employee self-service, approval rules for writer payments and payroll, year-end closing and real Excel export, asset register, supplier master list, Rust-level permission enforcement, online server and writer portal.

# Elitext Writers Manager V3.4b (Phases A to E1, bug-fix release)
**V3.4b fixes "Could not open the database ... Upgrade check failed for accounts (33 -> 34)".**
- Cause: the upgrade safety check counted rows in the chart of accounts, but upgrades add accounts on purpose (payroll and withholding-tax accounts), so a correct upgrade looked like data loss and stopped the app. Your data was never deleted; the app just refused to open. The check now compares only your own business data and skips tables the upgrade fills deliberately.
- **If you are stuck on that error:** install V3.4b over the top and open it. Every upgrade step is repeatable, so the app finishes the interrupted upgrade by itself and keeps all your data (this exact situation is covered by an automated test that opens such a database through the real app).
- Restoring an old backup no longer wipes the chart of accounts, approval rules or tax rates.
- Buttons for actions you are not permitted to do (add/edit/archive clients, edit services, create invoices, record payments, write-offs, save settings) are now hidden instead of shown. Any unexpected error now shows a message instead of failing silently.
- The build no longer fails on a typing check in the tests; 141 automated tests now include a simulated real run of the whole app (create the administrator, sign in, open every page and tab with and without data, open detail views, secretary and writer logins, upgrading a v2.1 database, and the reported failure state).
- Everything from V3.4 below still applies.

# Elitext Writers Manager V3.4 (Phases A to E1)
**New in V3.4: Expenses, approvals, receipts and contractor withholding tax.**
- **Expenses** (menu: Expenses): anyone with a login can submit an expense request (they see only their own). Save a draft, attach a receipt or document (up to 5 MB, stored inside the database so it is in your backups), submit. Approval rules decide how many approvals are needed by amount: by default up to KES 50,000 needs one approval (managers), above that two (manager, then administrator). Admin can change thresholds, make small items auto-approve, or require approvals for everything (Expenses > Approval rules). Nobody approves their own expense, each level needs a different approver, rejection needs a reason, and the creator can fix and resubmit. Approved expenses post to the ledger as a payable; recording payment from a cash/bank account clears it. Cancelling a posted expense reverses it. **Recurring expenses** (rent, hosting) are generated when due and go through the same approval.
- **Withholding tax on freelancers and contractors:** when you pay a writer classified as contractor or freelance, the app works out the tax to deduct (resident professional fees 5%, contractual 3%, non-resident 20%; exempt while the payee's month total is KES 24,000 or less), shows gross, tax and net before you confirm, pays the net, holds the tax as a liability and tracks it in Accounting > Withholding tax with a due date and a remittance record. Set each writer's KRA PIN and treatment under Writers. **Confirm the rates, the remittance deadline and whether your writing services count as professional fees with KRA or your accountant.** Rates are dated settings under Payroll > Statutory settings.
- Roles: operations roles and accountants can submit expenses; the Operations Manager and Finance Manager approve the first level; the Accountant and Finance Manager record payments; final approval and rule changes are admin-only by default.
- Still to come: budgets and Budget vs Actual, tasks and notifications, bank reconciliation, supplier payables, WHT certificates, business-intelligence dashboards, multi-level approval for other record types, file storage outside the database.

# Elitext Writers Manager V3.3 (Phases A to D)
**New in V3.3: HR and Payroll** (menu: HR, Payroll).
- **HR:** employee profiles (category, employment type, status, start/end dates, sensitive details only for those permitted), salary history with effective dates, attendance by day, leave requests with balances and approval, performance and productivity notes, contract and document records with expiry warnings.
- **Kenyan payroll:** gross pay (basic, allowances, per-page writer pay, bonus, overtime), NSSF (employee and employer), SHIF, Affordable Housing Levy, PAYE with personal and insurance relief, NITA, other deductions, net pay, employer cost. Prepare > review > administrator approves > pay > record statutory remittance. Payslip PDFs. Registers, remittance schedule with due dates, unpaid-salary and employer-cost reports (CSV/PDF).
- **Rates are settings, not code:** Payroll > Statutory settings holds dated rate sets (current set effective 1 Feb 2026). **Check them against official KRA, NSSF and SHA notices or with your accountant before paying anyone.** Every change needs a reason and is audit-logged; rates used by approved payroll cannot be altered. Switching a deduction off, or exempting an employee, is allowed but flagged on every run: it does not make the business exempt in law.
- **Writers:** a writer classified "Employee paid per page" and linked to an employee is paid through payroll (their approved earnings appear on the payslip and cannot also be paid separately). Contractors and freelancers stay on Writer Earnings.
- **Ledger:** approved payroll posts salaries expense, employer contributions and each statutory liability; salary payments and statutory remittances post automatically; per-page pay clears the writer payable.
- **Who sees what:** HR Officer manages people but not salaries; Accountant/Finance Manager prepare and pay payroll; only the Admin approves payroll and changes statutory rates (reassignable under Users & Roles).
- Not yet: partial-month proration, employee self-service payslips, P9/P10/iTax returns, contractor withholding tax, scanned-document storage, leave carry-over rules.

# Elitext Writers Manager V3.2 (Phases A + B + C)
**New in V3.2: Accounting.** Open **Accounting** (Accountant, Finance Manager, Admin).
- **First step:** Accounting > Exchange rates > add the KES-per-USD rate (dated on or before your earliest invoice). Nothing can be posted without a rate. Then click **Post now** on the Overview: all your existing invoices, payments, write-offs and writer earnings are posted into the ledger with the rate in force on their own dates.
- **Automatic posting:** issuing an invoice, recording a payment (Wise to the Wise USD account, Remitly to the M-Pesa KES account), write-offs, cancelled invoices, approved writer earnings and writer payments all create double-entry journals. Duplicates are impossible (the database enforces one entry per source record).
- **Immutable books:** posted entries cannot be edited or deleted (enforced by the database itself). Corrections are done with **Reverse entry**, which posts an offsetting entry and keeps the history. **Close books** locks a period.
- **Currencies:** USD client transactions stay in USD; writer and internal costs in KES. Every entry stores its own exchange rate, so later rate changes never alter history. Reports can be shown in KES or in a USD view.
- **Statements from the ledger:** Trial balance, Profit & Loss, Balance sheet, Cash flow, General ledger (CSV opens in Excel; PDF). Manual journal entries and a quick Record expense form; chart of accounts you can extend.
- Bug fixes: the sign-out and idle hooks could crash the app at launch (fixed); net profit figures now subtract expenses correctly.
- Still to come: HR and payroll, contractor tax, expense approvals and recurring items, budgets, tasks and notifications, documents, bank reconciliation.

# Elitext Writers Manager V3.1 (Phases A + B)
**New in V3.1: Orders, Writers and Writer Earnings.**
- **Orders:** create orders (client, topic, service, pages, deadline, priority, instructions), assign or reassign writers, follow the workflow New > Assigned > In progress > Submitted > Revision requested > Approved > Delivered (or Cancelled), full timeline of who did what, deadline and overdue flags.
- **Writers:** profiles with classification (salaried employee, employee paid per page, independent contractor, freelance, other), status, workloads, linked login. Pay rates are per writer, with an optional rate per service and a per-order override. Rates are in KES per page and different for every writer.
- **Earnings (KES):** when pages are approved the earning is calculated automatically (approved pages x that writer's rate, plus optional bonus) and waits for approval. Approve or reject (with reason), then record the payment with its reference. Unapproved earnings cannot be paid.
- **Role views:** the secretary sees client names, orders, assignment and workloads but never contacts, writer rates or earnings. A writer signs in and sees only their own orders, instructions, submissions and earnings. The dashboard adds order and writer-obligation figures.
- Existing V3.0 and v2 data are kept; migration 3002 is additive and a safety backup is taken first.
- Still to come: accounting and KES/exchange rates, HR and payroll, contractor tax, expenses, tasks, documents. See `docs/V3-PHASE-A-REPORT.md` (status section).

# Elitext Writers Manager V3 (Phase A: secure foundation)
**First launch of V3:** the app saves a safety backup of your v2 data, upgrades the database (nothing is deleted), then asks you to create the administrator account. Your clients, invoices, payments and write-offs are all kept.
- Sign in with your username and password. Sections and data you are not permitted to see are hidden or blocked.
- **Users & Roles** (administrator): add users (they choose their own password at first sign-in), reset passwords, deactivate users, edit role permissions, create custom roles, verify the audit trail.
- Default roles: Admin, Secretary (client names only, no contacts or finances), Operations Manager, Supervisor, Accountant, Finance Manager, HR Officer, Writer. Details and limits: `docs/V3-PHASE-A-REPORT.md`.
- Before upgrading, you can also make a backup in your current version (Settings > Create backup).

# (Earlier versions) Elitext Writers Manager v2.1
Offline macOS invoicing and client manager for Elitext Writers (Donga Marketing LTD, dongamarketing.co.ke).
Invoices are in USD. Clients can pay by **Wise USD bank transfer** or **Remitly to M-Pesa**.
Stack: Tauri 2, React/TypeScript, SQLite (tauri-plugin-sql), jsPDF.

## What's new in v2.1: write-offs
Payments page > **Write off invoice** (also **Write off balance** inside any invoice) closes an unpaid or part-paid invoice you will not collect.
- No cash is recorded: cash-collected reports are unchanged, and the written-off amount leaves Outstanding receivables, client balances and the Overdue count.
- Status becomes **Written Off**; balance shows $0.00. You can write off the full balance or just part of it.
- **Write-off notice PDF** (WO-2026-0001...) shows invoice total, paid to date, amount written off and "Balance $0.00 - WRITTEN OFF".
- Receipts for payments on a written-off invoice show the amount written off and "Remaining balance $0.00 - WRITTEN OFF" with a WRITTEN OFF tag. The invoice PDF shows the written-off line instead of payment instructions.
- Mistake or client pays later? **Reverse** the write-off (Payments page or invoice screen); the balance becomes receivable again. Everything is in the audit trail, and Reports > Write-offs lists them.
- The reason is internal; only the optional message you type appears on the notice.

## What was new in v2
- Remitly to M-Pesa payment option (+254707405005, Haggai Gitonga Nkatha), shown in a light-green box beside the light-blue Wise box.
- Slimmer Wise details on invoices: account holder, bank, account number, routing number, SWIFT/BIC.
- Settings > Invoices > "Payment details shown on invoices": Both / Wise only / Remitly only / Hide.
- Payments record their method; receipts, reports ("Payments by method") and the Payments list show it.
- Wise, Remitly and M-Pesa badges on invoices, receipts and the payment form.
- Bug fixes: see CHANGELOG at the bottom.

## Get the installable DMG (Intel only)
The current workflow is `.github/workflows/build-macos.yml`. It runs only when manually dispatched and builds `x86_64-apple-darwin` on GitHub's `macos-15-intel` runner. In GitHub Actions, choose **Build macOS DMG (Intel x86_64 only)** and click **Run workflow**. Download the `Elitext-Writers-Manager-Intel-x86_64` artifact. No Apple Silicon DMG is produced.


Upgrading from v1: your data lives in `~/Library/Application Support/com.dongamarketing.elitext/elitext.db`. Make a backup in v1 first (Settings > Create backup); v2 opens the same database and adds the new settings automatically.

## Build on your own Mac
Node 20+ and Rust installed, then: `npm install && npx tauri icon src/assets/app-icon-1024.png && npx tauri build`. Tests: `npm test`.

## Logos
`src/assets/pay/wise.png`, `remitly.png`, `mpesa.png` are badge-style logos generated for the app (Wise uses its symbol shape).
For exact brand artwork, replace those three files with the official PNGs (same names; transparent background, ~600px wide) and rebuild.

## Using it
Settings (confirm details, choose which payment options print) > Services (set your own rates; they start at $0) > Clients > Create invoice > Issue > Save PDF / email client > Payments (choose Wise or Remitly, enter the reference) > Receipt PDF > Dashboard / Reports.

## Notes and limits
- Issued invoices are immutable snapshots; fix mistakes by cancel + duplicate. Everything is logged (Settings > Audit trail).
- Status "Paid" is always derived from recorded payments. Overpayments are flagged. Transaction references are unique.
- Remitly pays out in KES. The app keeps accounting in USD: record the USD value credited to the invoice.
- Passcode is a lock screen only; data is not encrypted at rest and Keychain is not used. Turn on FileVault.
- Not included: custom logo upload, date/number format options, automatic email sending (the email button opens your mail app).

## Changelog v2 (code review fixes)
- Restoring a backup now rolls back automatically if it fails midway (v1 could leave an empty database).
- Duplicating an invoice for an archived client could save an invoice with blank client details; now blocked with a clear message.
- Invoice validation: discount 0-100% per line, invoice discount not above subtotal, tax 0-100%, total must be above $0, due date not before issue date.
- Double-clicking Issue no longer risks duplicate invoices; failed saves give the invoice number back (no gaps).
- Receipt generation repairs a payment that is missing its receipt record instead of producing "null.pdf"; errors are shown instead of silently ignored.
- Payment date and reference are required; Wise/Remitly wording follows the selected method.
- Out-of-date query results can no longer overwrite newer ones (screens flickering to old data).
- Sidebar navigation clears the search box; added Receipt quick action and an audit-trail viewer.
- PDFs: logos are downscaled (small files, faster previews); "20 pages" pluralisation; consistent layout.
- App icon source is now a 1024px image so the icon build cannot fail on size.

## V3.9 — Connected client journey

V3.9 adds a Client Journey workspace connecting the existing Sales CRM, client records, orders, invoices and payments.

* CRM stages map to Lead, Quotation and Lost. Lead conversion retains lead history and creates the client record through the existing conversion flow.
* Existing order statuses map to Order, Assignment, Production, Editing, Quality approval and Delivery. Delivered orders can be invoiced directly from the order record; the invoice inherits the client, order reference, brief and service/page details, and is linked back to the order.
* Delivered orders move to Invoice when the linked invoice is missing or remains a draft. Issued invoices move to Payment while a balance remains and to Retention when settled.
* Each actual stage transition is logged and creates a linked follow-up task. Every order is tracked independently, so one client can have multiple simultaneous assignments. Refreshing an unchanged stage does not create duplicate tasks.
* The board respects Sales ownership and client-detail visibility. Roles without client-detail access see client codes rather than names.
* Existing invoice, payment, approval and accounting workflows remain authoritative; workflow reconciliation does not create duplicate financial postings.

Quotation is represented by the existing Sales CRM Proposal and Negotiation stages. A dedicated quotation document builder and external email/WhatsApp notifications are not included in this increment.


## V3.9b — Super User, Super Employee and Owner's Pay

V3.9b extends the connected V3.9 workflow so the business owner can operate as one person in three capacities: system administrator, employee and writer.

* The existing Super User sign-in is linked to one employee record and one writer record. No duplicate login is created.
* The owner writer profile is classified as **Employee paid per page**. Orders assigned to the owner create normal writer earnings; approved per-page earnings are routed through the employee payroll process.
* Employee-linked writer earnings cannot be paid through the contractor payment action, preventing a parallel payment route.
* Payroll accounting excludes earnings already linked to a payslip, preventing the same piecework cost from being posted twice.
* The Owner's Pay workspace records actual owner dividends in KES or USD, including gross dividend, withholding tax, net paid, date, cash/bank account, payment reference and notes.
* Owner dividends post to account **3210 Dividends distributed** (Equity), with the net payment credited to the selected cash/bank account and any withholding tax credited to **2280 Dividend withholding tax payable** (Liability). They are not business expenses and do not reduce operating profit.
* Owner identity and distribution records are included in database backup and restore.
* Migration 3011 adds the owner profile and distribution records; application version is 3.9.1.

Because Donga Marketing LTD is a limited company, this workflow is for properly declared and authorised dividends, not informal owner's drawings. It records the gross dividend, withholding tax and net payment but does not declare dividends, calculate tax or determine distributable reserves.
