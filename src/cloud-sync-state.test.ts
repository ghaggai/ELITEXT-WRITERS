import {describe,it,expect} from "vitest";
import fs from "node:fs";

const migrations=fs.readFileSync(new URL("./v311-migrations.ts",import.meta.url),"utf8");
const backup=fs.readFileSync(new URL("./migrate.ts",import.meta.url),"utf8");
const cloud=fs.readFileSync(new URL("./cloud.ts",import.meta.url),"utf8");

describe("V3.11 durable cloud mapping migration",()=>{
 it("adds a stable installation identity after sync metadata exists",()=>{
  expect(migrations).toContain("version:3016");
  expect(migrations).toContain("cloud_device_id");
  expect(migrations).toContain("INSERT OR IGNORE INTO sync_metadata");
 });
 it("stores organisation, device, entity, local and cloud identities with version state",()=>{
  for(const field of ["organization_id TEXT NOT NULL","device_id TEXT NOT NULL","entity_type TEXT NOT NULL","local_id INTEGER NOT NULL","cloud_id TEXT NOT NULL","base_remote_version INTEGER NOT NULL","last_synced_fingerprint TEXT NOT NULL","local_version INTEGER NOT NULL","sync_state TEXT NOT NULL"])
   expect(migrations).toContain(field);
  expect(migrations).toContain("PRIMARY KEY(organization_id,device_id,entity_type,local_id)");
 });
 it("limits mapping entity types to the approved first tranche",()=>{
  expect(migrations).toContain("entity_type IN('client','service','lead','order')");
 });
 it("includes mappings in local backup and restore",()=>{
  expect(backup).toContain('"sync_record_map"');
 });
});

describe("V14 desktop shared-record offline sync foundation",()=>{
 it("creates durable shared-record mappings with optimistic versions and explicit conflict states",()=>{
  expect(migrations).toContain("version:3020");
  expect(migrations).toContain("sync_shared_record_map");
  expect(migrations).toContain("base_remote_version INTEGER NOT NULL");
  expect(migrations).toContain("last_synced_fingerprint TEXT NOT NULL");
  expect(migrations).toContain("sync_state IN('pending','synced','conflict')");
 });
 it("queues local domain snapshots in SQLite transactions rather than relying on UI callbacks",()=>{
  for(const table of ["suppliers","expenses","employees","employee_comp","leave_requests","invoices","invoice_items","payments","accounts","exchange_rates","journal_entries","journal_lines","payroll_runs","payslips"])
   expect(migrations).toContain("sharedSyncTrigger('"+table+"'");
  expect(migrations).toContain("trg_shared_sync_payroll_params");
  expect(migrations).toContain("trg_shared_sync_order_instructions");
  expect(migrations).toContain("sync_shared_outbox");
  expect(migrations).toContain("json_object(");
 });
 it("backs up and restores the new sync queue and mapping state",()=>{
  expect(backup).toContain('"sync_shared_record_map"');
  expect(backup).toContain('"sync_shared_outbox"');
 });
 it("does not add destructive delete propagation for immutable financial and payroll records",()=>{
  expect(migrations).toContain("operation TEXT NOT NULL CHECK(operation IN('upsert','delete'))");
  expect(migrations).not.toContain("AFTER DELETE ON journal_entries");
  expect(migrations).not.toContain("AFTER DELETE ON payslips");
 });
 it("keeps employee tax identifiers and bank details out of the general HR sync payload",()=>{
  expect(migrations).toContain("version:3021");
  const employeeTrigger=migrations.match(/sharedSyncTrigger\('employees','employee',\[(.*?)\]\)/s)?.[1]||"";
  const restrictedTrigger=migrations.match(/sharedSyncTrigger\('employees','employee_payroll_profile',\[(.*?)\]\)/s)?.[1]||"";
  for(const field of ["id_number","kra_pin","nssf_no","shif_no","bank_info","insurance_cents","other_ded_cents","paye_exempt"])
   expect(employeeTrigger).not.toContain("'"+field+"'");
  for(const field of ["id_number","kra_pin","nssf_no","shif_no","bank_info","insurance_cents","other_ded_cents","paye_exempt"])
   expect(restrictedTrigger).toContain("'"+field+"'");
 });

});

describe("V14 permission-aware HR desktop adapters",()=>{
 it("uses separate cloud entities and permissions for HR and payroll data",()=>{
  expect(cloud).toContain("syncHrEmployees");
  expect(cloud).toContain("syncHrLeaveAndCompensation");
  expect(cloud).toContain('cloudPermission("hr.manage"');
  expect(cloud).toContain('cloudPermission("payroll.prepare"');
  expect(cloud).toContain("elitext_hr_employees");
  expect(cloud).toContain("elitext_hr_leave_requests");
  expect(cloud).toContain("elitext_payroll_compensation");
 });
 it("uses remote versions and local fingerprints before applying employee or leave updates",()=>{
  expect(cloud).toContain("sharedDomainFingerprint");
  expect(cloud).toContain("version=eq.");
  expect(cloud).toContain("sharedDomainConflict");
  expect(cloud).toContain("sharedApplyLocal");
 });
 it("does not synchronise payroll identifiers through the ordinary employee table",()=>{
  const start=cloud.indexOf("async function syncHrEmployees");
  const end=cloud.indexOf("async function syncHrLeaveAndCompensation");
  const employeeAdapter=cloud.slice(start,end);
  for(const field of ["id_number","kra_pin","nssf_no","shif_no","bank_info","insurance_cents","other_ded_cents"])
   expect(employeeAdapter).not.toContain(field);
 });
});

describe("V14 restricted payroll profile sync",()=>{
 it("uses the dedicated payroll profile table and payroll.prepare permission",()=>{
  expect(cloud).toContain("syncSensitiveEmployeeProfiles");
  expect(cloud).toContain('cloudPermission("payroll.prepare"');
  expect(cloud).toContain("elitext_payroll_tax_profiles");
  expect(cloud).toContain("employee_payroll_profile");
 });
 it("uses optimistic profile versions and refuses conflicting sensitive edits",()=>{
  const start=cloud.indexOf("async function syncSensitiveEmployeeProfiles");
  const end=cloud.indexOf("export async function listSharedDesktopSyncConflicts",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("version=eq.");
  expect(adapter).toContain("sharedDomainConflict");
  expect(adapter).toContain("localProfileEmpty");
  expect(adapter).toContain("sharedApplyLocal");
 });
});

describe("V14 supplier and expense desktop adapters",()=>{
 it("runs finance adapters only with finance.manage and maps suppliers before expenses",()=>{
  expect(cloud).toContain("syncFinanceSuppliersAndExpenses");
  expect(cloud).toContain('cloudPermission("finance.manage"');
  expect(cloud).toContain("elitext_finance_suppliers");
  expect(cloud).toContain("elitext_finance_expenses");
  expect(cloud.indexOf("syncFinanceSuppliersAndExpenses")).toBeGreaterThan(0);
 });
 it("preserves unsupported expense lifecycle states instead of downgrading them",()=>{
  expect(cloud).toContain('const terminal=["Paid","Cancelled"].includes(String(row.status))');
  expect(cloud).toContain("original payment or cancellation actor is not the currently authenticated cloud user");
  expect(cloud).toContain("sharedDomainConflict");
 });
 it("uses updated_at compare-and-swap for finance tables without a numeric version",()=>{
  const start=cloud.indexOf("async function syncFinanceSuppliersAndExpenses");
  const end=cloud.indexOf("async function syncSensitiveEmployeeProfiles",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("updated_at=eq.");
  expect(adapter).toContain("timestampVersion");
 });
});

describe("V14 accounting master-data sync",()=>{
 it("syncs the chart of accounts and effective-dated exchange rates under accounting.manage",()=>{
  expect(cloud).toContain("syncAccountingMasterData");
  expect(cloud).toContain('cloudPermission("accounting.manage"');
  expect(cloud).toContain("elitext_accounting_accounts");
  expect(cloud).toContain("elitext_accounting_exchange_rates");
 });
 it("protects non-versioned account updates with updated_at compare-and-swap",()=>{
  const start=cloud.indexOf("async function syncAccountingMasterData");
  const end=cloud.indexOf("async function syncFinanceSuppliersAndExpenses",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("updated_at=eq.");
  expect(adapter).toContain("sharedDomainConflict");
  expect(adapter).toContain("append-only");
 });
});

describe("V14 immutable accounting journal sync",()=>{
 it("posts desktop journals through the server-side balanced posting RPC",()=>{
  expect(cloud).toContain("syncAccountingJournals");
  expect(cloud).toContain("/rpc/elitext_post_accounting_journal");
  expect(cloud).toContain("p_lines:payload.lines");
  expect(cloud).toContain('status!=="posted"');
 });
 it("does not patch posted journals and retains local/cloud differences as conflicts",()=>{
  const start=cloud.indexOf("async function syncAccountingJournals");
  const end=cloud.indexOf("async function syncAccountingMasterData",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("Posted journals are immutable");
  expect(adapter).toContain("sharedDomainConflict");
  expect(adapter).not.toContain('method:"PATCH"');
 });
 it("suppresses local outbox triggers while downloading immutable journals",()=>{
  expect(cloud).toContain("BEGIN IMMEDIATE");
  expect(cloud).toContain("sharedApplyLocal(async()=>");
  expect(cloud).toContain("UPDATE journal_entries SET status='posted'");
 });
});

describe("V14 statutory payroll parameter sync",()=>{
 it("syncs effective-dated parameter sets under payroll.config and payroll.prepare",()=>{
  expect(cloud).toContain("syncPayrollParameters");
  expect(cloud).toContain('cloudPermission("payroll.config"');
  expect(cloud).toContain('cloudPermission("payroll.prepare"');
  expect(cloud).toContain("elitext_payroll_parameters");
 });
 it("uses remote version checks and refuses to overwrite independently changed statutory rates",()=>{
  const start=cloud.indexOf("async function syncPayrollParameters");
  const end=cloud.indexOf("async function syncAccountingJournals",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("version=eq.");
  expect(adapter).toContain("sharedDomainConflict");
  expect(adapter).toContain("effective_from");
 });
});

describe("V14 bank reconciliation sync",()=>{
 it("syncs bank statements against mapped bank accounts and posted journal lines",()=>{
  expect(cloud).toContain("syncBankReconciliations");
  expect(cloud).toContain("elitext_accounting_bank_reconciliations");
  expect(cloud).toContain("elitext_accounting_bank_statement_lines");
  expect(cloud).toContain("elitext_match_bank_statement_line");
  expect(cloud).toContain("elitext_complete_bank_reconciliation");
 });
 it("requires journal-line mappings and server completion before marking a reconciliation complete",()=>{
  const start=cloud.indexOf("async function syncBankReconciliations");
  const end=cloud.indexOf("async function syncPayrollParameters",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("Synchronise the matching posted journal");
  expect(adapter).toContain("payload.lines.some((line:any)=>line.status!==\"Matched\")");
  expect(adapter).toContain("server did not confirm reconciliation completion");
 });
});

describe("V14 payroll run and payslip sync",()=>{
 it("prepares payroll through the validated server-side RPC after employee and statutory data sync",()=>{
  expect(cloud).toContain("syncPayrollRuns");
  expect(cloud).toContain("/rpc/elitext_create_payroll_run");
  expect(cloud).toContain("p_parameters_id");
  expect(cloud).toContain("p_slips:slips");
 });
 it("uses dedicated RPC workflows for review, approval, payment and statutory remittances",()=>{
  expect(cloud).toContain("/rpc/elitext_review_payroll_run");
  expect(cloud).toContain("/rpc/elitext_approve_payroll_run");
  expect(cloud).toContain("/rpc/elitext_mark_payroll_slip_paid");
  expect(cloud).toContain("/rpc/elitext_record_payroll_remittance");
 });
 it("does not replay another user's approval as the current cloud identity",()=>{
  expect(cloud).toContain("The desktop review was performed by a different user");
  expect(cloud).toContain('Payroll approval level "+level+" was performed by another user');
  expect(cloud).toContain("sharedDomainConflict");
 });
});

describe("V14 invoice, payment, credit note and refund sync",()=>{
 it("creates multi-line invoices through the server-side line and total validation RPC",()=>{
  expect(cloud).toContain("syncInvoicesPaymentsAndAdjustments");
  expect(cloud).toContain("/rpc/elitext_create_invoice_with_lines");
  expect(cloud).toContain("The local invoice totals do not reconcile");
  expect(cloud).toContain("sharedDomainConflict");
 });
 it("uses unique payment references and preserves immutable payment history",()=>{
  expect(cloud).toContain("elitext_finance_payments");
  expect(cloud).toContain("payment.reference");
  expect(cloud).toContain("A payment with this reference already exists");
 });
 it("downloads credit notes and refunds only after their parent records are mapped",()=>{
  expect(cloud).toContain("elitext_finance_credit_notes");
  expect(cloud).toContain("elitext_finance_credit_note_lines");
  expect(cloud).toContain("elitext_finance_refunds");
  expect(cloud).toContain("entity_type='payment' AND cloud_id=?");
  expect(migrations).toContain("version:3022");
 });
});

describe("V14 leave request actor identity",()=>{
 it("adds and captures the local leave requester identity",()=>{
  expect(migrations).toContain("version:3023");
  expect(migrations).toContain("requested_by");
  expect(fs.readFileSync(new URL("./leave.ts",import.meta.url),"utf8")).toContain("requested_by");
 });
 it("does not impersonate an existing local leave approval during cloud upload",()=>{
  expect(cloud).toContain("The original leave requester is not the currently authenticated cloud user");
  expect(cloud).toContain("uploaded as Pending");
 });
});

describe("V14 organisation-scoped outbox triggers",()=>{
 it("stores organisation and device identity on durable sync events",()=>{
  expect(migrations).toContain("version:3024");
  expect(migrations).toContain("organization_id TEXT");
  expect(migrations).toContain("device_id TEXT");
  expect(migrations).toContain("sharedSyncTriggerScoped");
  expect(migrations).toContain("sharedSyncUpdateTriggerScoped");
 });
 it("creates separate employee and restricted payroll-profile triggers",()=>{
  expect(migrations).toContain("sharedSyncTriggerScoped('employees','employee'");
  expect(migrations).toContain("sharedSyncTriggerScoped('employees','employee_payroll_profile'");
 });
});

describe("V14 credit note and refund posting sync",()=>{
 it("keeps local drafts offline until issue and uses an atomic cloud operation",()=>{
  expect(cloud).toContain('if(String(credit.status).toLowerCase()==="draft")continue');
  expect(cloud).toContain("/rpc/elitext_issue_credit_note");
 });
 it("issues first-time credit notes atomically and verifies the returned header and lines",()=>{
  expect(cloud).toContain("elitext_finance_credit_notes?select=id,version,status");
  expect(cloud).toContain("/rpc/elitext_issue_credit_note");
  expect(cloud).toContain("confirmedLines.length!==lines.length");
  expect(cloud).toContain('status:"Issued"');
  expect(cloud).toContain("Credit note content differs between the desktop and cloud");
 });
 it("posts refunds only against mapped original payments and invoices",()=>{
  expect(cloud).toContain("elitext_finance_refunds?select=id");
  expect(cloud).toContain("Synchronise the original payment and invoice before its refund");
  expect(cloud).toContain("Refund records are immutable after posting");
 });
});

describe("V14 permission-aware retry and employee self-service sync",()=>{
 it("backs off failed domain events and scopes retries to organisation and device",()=>{
  expect(cloud).toContain("sharedDomainFailure");
  expect(cloud).toContain("next_attempt_at");
  expect(cloud).toContain("organization_id=? AND device_id=?");
  expect(cloud).toContain("sharedDomainDue");
 });
 it("allows employee self-service to download its own employee mapping and sync its own leave requests",()=>{
  expect(cloud).toContain('allowed("self.service")&&membership!.role==="employee"');
  expect(cloud).toContain('WHERE requested_by=?');
  expect(cloud).toContain("The original leave requester is not the currently authenticated cloud user");
 });
 it("does not let payroll-only access push employee master-data changes",()=>{
  expect(cloud).toContain("if(canManage){");
  expect(cloud).toContain("if(!canManage&&!canPayroll&&!canPayrollApprove&&!canPayrollApproveL1&&!canView&&!canSelf)return;");
 });
});

describe("V14 domain sync issue visibility",()=>{
 it("lists blocked domain records without exposing queued payload contents",()=>{
  expect(cloud).toContain("listSharedDomainSyncIssues");
  expect(cloud).toContain("last_error");
  expect(cloud).toContain("retrySharedDomainSyncIssue");
  expect(cloud).not.toContain("SELECT payload_json FROM sync_shared_outbox");
 });
 it("does not offer blind retry for data conflicts",()=>{
  expect(cloud).toContain("sync_shared_record_map SET sync_state='synced'");
  expect(cloud).toContain("status='conflict'");
  expect(cloud).toContain("status='pending'");
 });
});

describe("V14 paginated cloud downloads",()=>{
 it("uses stable ID-tiebroken offset pagination for large domain and child collections",()=>{
  expect(cloud).toContain("async function apiPaged");
  expect(cloud).toContain('offset="+offset');
  expect(cloud).toContain("10,000-record sync page cap");
 });
});

describe("V14 mapped payroll run refresh",()=>{
 it("pulls remote approvals payment status and remittances only when local payroll has no pending edits",()=>{
  expect(cloud).toContain("pendingRunEvents");
  expect(cloud).toContain("localHash!==runMap.last_synced_fingerprint||remoteHash!==runMap.last_synced_fingerprint");
  expect(cloud).toContain("UPDATE payroll_runs SET status=?,prepared_by=?");
  expect(cloud).toContain("UPDATE payslips SET status=?,paid_at=?,pay_ref=?");
 });
 it("does not replay cloud-origin approvals as the current local user",()=>{
  expect(cloud).toContain("canPushRunStatus");
 });
});

describe("V14 sync issue view model",()=>{
 it("returns the camel-case fields consumed by the cloud sync settings UI",()=>{
  expect(cloud).toContain("entityType:String(row.entity_type)");
  expect(cloud).toContain("localId:String(row.local_key)");
  expect(cloud).toContain("attempts:Number(row.attempt_count||0)");
 });
});

describe("V14 supplier metadata and expense payment/cancellation sync",()=>{
 it("synchronises all supported supplier fields in both directions",()=>{
  expect(cloud).toContain("supplier_code:r.code");
  expect(cloud).toContain("contact_name:r.contact");
  expect(cloud).toContain("payment_terms_days:Number(r.terms_days");
  expect(cloud).toContain("kra_pin:r.kra_pin");
 });
 it("preserves expense payment and cancellation evidence with authenticated actor checks",()=>{
  expect(cloud).toContain("paid_from:r.paid_from");
  expect(cloud).toContain("payment_reference:r.pay_ref");
  expect(cloud).toContain("cancelled_at:r.cancelled_at");
  expect(cloud).toContain("original payment or cancellation actor is not the currently authenticated cloud user");
  expect(cloud).toContain("final expense approval or rejection was performed by a different user");
  expect(cloud).toContain('paid_by:String(row.status)==="Paid"?session!.user.id:null');
  expect(cloud).toContain('cancelled_by:String(row.status)==="Cancelled"?session!.user.id:null');
 });
});

describe("V14 final queue acknowledgement and partial payroll payment sync",()=>{
 it("acknowledges effective-dated payroll parameters for payroll preparers and configuration admins",()=>{
  expect(cloud).toContain("canPayrollConfig=await cloudPermission(\"payroll.config\"");
  expect(cloud).toContain("sync_shared_outbox.local_key LIKE m.local_key || ':%'");
 });
 it("pushes individual paid payslips even while the payroll run remains partially paid",()=>{
  expect(cloud).toContain('(run.status==="Paid"||hasPendingSlipEvent)&&canPay');
  expect(cloud).toContain('WHERE run_id=? AND status=\'Paid\'');
  expect(cloud).toContain("/rpc/elitext_mark_payroll_slip_paid");
 });
 it("does not upload payment, cancellation or approval decisions under another local user's cloud identity",()=>{
  expect(cloud).toContain("SELECT email FROM users WHERE username=?");
  expect(cloud).toContain("expense_approvals WHERE expense_id=?");
  expect(cloud).toContain("final expense approval or rejection was performed by a different user");
 });
});

describe("V14 read-only HR and payroll leave sync permissions",()=>{
 it("allows hr.view members to download employee and leave data without granting HR writes",()=>{
  expect(cloud).toContain('canView=await cloudPermission("hr.view"');
  expect(cloud).toContain("if(!canManage&&!canPayroll&&!canPayrollApprove&&!canPayrollApproveL1&&!canView&&!canSelf)return;");
  expect(cloud).toContain("canManageHr||canViewHr||canPayrollPrepare||canSelfRequest");
 });
 it("keeps payroll-only leave access read-only and gated by payroll.prepare",()=>{
  expect(cloud).toContain('canPayrollPrepare=await cloudPermission("payroll.prepare"');
  expect(cloud).toContain("if(canManageHr||canViewHr||canPayrollPrepare||canSelfRequest)");
 });
});

describe("V14 sensitive compensation permissions",()=>{
 it("requires payroll.prepare for compensation history and does not let hr.manage alone upload it",()=>{
  const start=cloud.indexOf("async function syncHrLeaveAndCompensation");
  const end=cloud.indexOf("async function syncInvoicesPaymentsAndAdjustments",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain('if(await cloudPermission("payroll.prepare",token))');
  expect(adapter).not.toContain("if(canManageHr||await cloudPermission(\"payroll.prepare\",token))");
  expect(cloud).toContain('ack(["employee_compensation"],canPayroll)');
 });
});

describe("V14 bidirectional draft invoice line reconciliation",()=>{
 it("pushes local draft edits through the atomic version-checked RPC",()=>{
  expect(cloud).toContain("syncDraftInvoiceLinesToCloud");
  expect(cloud).toContain("/rpc/elitext_replace_draft_invoice_lines");
  expect(cloud).toContain("p_expected_version:Number(remoteInvoice.version)");
  expect(cloud).toContain("The server-confirmed invoice lines differ from the desktop draft");
 });
 it("downloads cloud draft edits transactionally and rebuilds local line mappings",()=>{
  expect(cloud).toContain("applyCloudDraftInvoice");
  expect(cloud).toContain("BEGIN IMMEDIATE");
  expect(cloud).toContain("saveInvoiceLineMaps");
  expect(cloud).toContain("Invoice header or line items changed independently on both devices");
 });
});

describe("V14 legacy invoice fallback line safety",()=>{
 it("supports a legacy invoice without local invoice_items while preserving the generated cloud line",()=>{
  expect(cloud).toContain("if(localLineIds.length===0&&remoteLines.length===1)");
  expect(cloud).toContain("The cloud invoice line count does not match the desktop invoice");
  expect(cloud).toContain("saveInvoiceLineMaps(Number(row.id)");
 });
});

describe("V14 bank and effective-dated payroll queue acknowledgement",()=>{
 it("acknowledges bank statement and reconciliation events only after accounting mappings are synced",()=>{
  expect(cloud).toContain('ack(["account","exchange_rate","bank_reconciliation","bank_statement_line"],canAccounting)');
 });
 it("matches per-key payroll parameter events to their effective-date mapping",()=>{
  expect(cloud).toContain("sync_shared_outbox.local_key LIKE m.local_key || ':%'");
  expect(cloud).toContain("entity_type='payroll_parameter'");
 });
});

describe("V14 role-aware payroll approval synchronisation",()=>{
 it("runs the local payroll adapter for preparers, approvers and payers without letting them create runs unless permitted",()=>{
  expect(cloud).toContain("if(canPrepare||canApprove||canApproveL1||canPay)");
  expect(cloud).toContain("if(!map&&!canPrepare)continue");
  expect(cloud).toContain("if(canPrepare&&canPushRunStatus");
 });
 it("replays each approval only when the original local approver is signed in",()=>{
  expect(cloud).toContain("approval_steps WHERE kind='payroll'");
  expect(cloud).toContain("remoteApprovals");
  expect(cloud).toContain("Sign in as that approver to record the same decision in the cloud");
  expect(cloud).toContain("p_decision:decision");
 });
 it("acknowledges payroll run and payslip events for approvers and payers but profile events only for preparers",()=>{
  expect(cloud).toContain('if(canPayroll||canPayrollApprove||canPayrollApproveL1)await ack(["payroll_run"],true)');
  expect(cloud).toContain('if(canPayrollPay)await ack(["payslip"],true)');
  expect(cloud).toContain('if(canPayroll)await ack(["employee_payroll_profile"],true)');
 });
});

describe("V14 payroll approver read-only prerequisites",()=>{
 it("downloads employee identities for payroll approvers without granting employee writes",()=>{
  expect(cloud).toContain('canPayrollApprove=await cloudPermission("payroll.approve"');
  expect(cloud).toContain('canPayrollApproveL1=await cloudPermission("payroll.approve_l1"');
  expect(cloud).toContain("if(!canManage&&!canPayroll&&!canPayrollApprove&&!canPayrollApproveL1&&!canView&&!canSelf)return;");
  expect(cloud).toContain("if(canManage){");
 });
 it("uses the already-mapped cloud payroll parameter ID for approval-only devices",()=>{
  expect(cloud).toContain("if(!parameterCloudId&&map)");
  expect(cloud).toContain("existingRun[0].parameters_id");
  expect(cloud).toContain("Synchronise the effective-dated statutory parameters before preparing a new payroll run");
 });
});

describe("V14 shared outbox automatic retry lifecycle",()=>{
 it("honours next_attempt_at and clears stale retry metadata only when a retry is due",()=>{
  const start=cloud.indexOf("async function sharedDomainDue");
  const end=cloud.indexOf("async function sharedApplyLocal",start);
  const helper=cloud.slice(start,end);
  expect(helper).toContain("next_attempt_at<=CURRENT_TIMESTAMP");
  expect(helper).toContain("if(!due.length)return false");
  expect(helper).toContain("SET last_error=NULL,next_attempt_at=NULL");
 });
 it("uses exponential backoff and keeps failed events pending until their next attempt",()=>{
  const start=cloud.indexOf("async function sharedDomainFailure");
  const end=cloud.indexOf("async function sharedDomainDue",start);
  const helper=cloud.slice(start,end);
  expect(helper).toContain("attempt_count=attempt_count+1");
  expect(helper).toContain("30*(1 << attempt_count)");
  expect(helper).toContain("status='pending'");
 });
 it("checks payslip retry schedules independently of payroll-run retry schedules",()=>{
  expect(cloud).toContain("runDue=await sharedDomainDue(\"payroll_run\",key)");
  expect(cloud).toContain('sharedDomainDue("payslip",String(slip.id))');
  expect(cloud).toContain("const canPushRunStatus=runDue&&(!map||pendingRunEvents.length>0)");
 });
});

describe("V14 payslip retry isolation",()=>{
 it("applies payroll failure backoff to individual payslip outbox events as well as the run",()=>{
  expect(cloud).toContain('sharedDomainFailure("payroll_run",key,error);for(const slip of localSlipIds)await sharedDomainFailure("payslip",String(slip.id),error)');
 });
});

describe("V14 payroll ledger posting sync",()=>{
 it("posts an approved or paid cloud payroll run through the server-side accounting workflow",()=>{
  expect(cloud).toContain('cloudPermission("accounting.post",token)');
  expect(cloud).toContain("/rpc/elitext_post_payroll_to_ledger");
  expect(cloud).toContain("/rest/v1/elitext_payroll_run_journals");
 });
 it("verifies the payroll journal link after invoking the idempotent posting RPC",()=>{
  const start=cloud.indexOf("async function syncPayrollRuns");
  const end=cloud.indexOf("async function syncPayrollParameters",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain('["Approved","Paid"].includes(String(cloudState[0].status))');
  expect(adapter).toContain("posted.length!==1");
 });
});

describe("V14 local permission boundaries for shared desktop sync",()=>{
 it("does not treat hr.approve as permission to edit employee records",()=>{
  const start=cloud.indexOf("async function syncHrEmployees");
  const end=cloud.indexOf("async function syncHrLeaveAndCompensation",start);
  expect(cloud.slice(start,end)).toContain('cloudPermission("hr.manage",token)&&allowed("hr.edit")');
 });
 it("requires hr.approve before syncing non-pending leave decisions",()=>{
  const start=cloud.indexOf("async function syncHrLeaveAndCompensation");
  const end=cloud.indexOf("async function syncInvoicesPaymentsAndAdjustments",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain('allowed("hr.approve")');
  expect(adapter).toContain('status||"Pending")!=="Pending"&&!canApproveLeave');
 });
 it("separates invoice, payment, supplier, expense submission, approval and payment permissions",()=>{
  expect(cloud).toContain('canEditInvoices=canManage&&allowed("invoices.edit")');
  expect(cloud).toContain('canEditPayments=canManage&&allowed("payments.edit")');
  expect(cloud).toContain('canEditSuppliers=canManage&&allowed("suppliers.edit")');
  expect(cloud).toContain('canSubmitExpenses=canManage&&allowed("expenses.submit")');
  expect(cloud).toContain('canApproveExpenses=canManage&&(allowed("expenses.approve")||allowed("expenses.approve_final"))');
  expect(cloud).toContain('canPayExpenses=canManage&&allowed("expenses.pay")');
 });
});

describe("V14 finance read isolation during desktop sync",()=>{
 it("does not download invoices to a user with only payment access or vice versa",()=>{
  expect(cloud).toContain('canViewInvoices=(canManage&&(allowed("invoices.view")||allowed("invoices.edit")))');
  expect(cloud).toContain('canViewPayments=(canManage&&(allowed("payments.view")||allowed("payments.edit")))');
 });
 it("separates supplier and expense downloads by their local module permissions",()=>{
  expect(cloud).toContain('canViewSuppliers=(canManage&&allowed("suppliers.edit"))');
  expect(cloud).toContain('canViewExpenses=(canManage&&(allowed("expenses.view")');
 });
});

describe("V14 mapped bank reconciliation refresh",()=>{
 it("pulls cloud matching and completion changes into an existing mapped desktop reconciliation",()=>{
  const start=cloud.indexOf("async function syncBankReconciliations");
  const end=cloud.indexOf("async function syncPayrollRuns",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(found.length)");
  expect(adapter).toContain("localHash===map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint");
  expect(adapter).toContain("UPDATE statement_lines SET date=?,description=?,ref=?,amount_cents=?,ledger_line_id=?,status=?");
  expect(adapter).toContain("UPDATE reconciliations SET statement_cents=?,status=?,done_at=?");
 });
 it("preserves simultaneous local and cloud bank statement changes as conflicts",()=>{
  expect(cloud).toContain("The cloud statement or matching status changed while this desktop also has local reconciliation changes");
 });
});

describe("V14 mapped credit note status refresh",()=>{
 it("refreshes remote issue and void status only after verifying immutable line content",()=>{
  const start=cloud.indexOf("const remoteCredits=await apiPaged");
  const end=cloud.indexOf("if(canViewPayments){\nconst remoteRefunds",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("const remoteValue={invoice_id:String(remote.invoice_id)");
  expect(adapter).toContain("if(localHash!==remoteHash)");
  expect(adapter).toContain('UPDATE credit_notes SET status=? WHERE id=?');
  expect(adapter).toContain("Number(remote.version||1)");
 });
});

describe("V14 two-level payroll approval permission parity",()=>{
 it("requires payroll.approve_l1 for the first approval and payroll.approve for final approval",()=>{
  const start=cloud.indexOf("async function syncPayrollRuns");
  const end=cloud.indexOf("async function syncPayrollParameters",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("level===1?canApproveL1:canApprove");
  expect(adapter).not.toContain("canApproveL1||canApprove");
 });
});

describe("V14 paid invoice credit notes",()=>{
 it("allows credit notes on paid invoices while serializing invoice value checks",()=>{
  const sql=fs.readFileSync(new URL("../supabase/migrations/20261202135319_allow_paid_invoice_credit_notes.sql",import.meta.url),"utf8");
  expect(sql.includes("Paid")&&sql.includes("for update")).toBe(true);
  expect(sql).toContain("v_credited+v_total>v_invoice.total_cents");
 });
});
describe("V14 refund concurrency guard",()=>{
 it("locks the original payment row before checking the cumulative refund amount",()=>{
  const sql=fs.readFileSync(new URL("../supabase/migrations/20261202134337_serialize_refund_validation.sql",import.meta.url),"utf8");
  expect(sql.toLowerCase()).toContain("for update");
  expect(sql).toContain("v_refunded+new.amount_cents>v_payment.amount_cents");
 });
});

describe("V14 shared desktop sync serialization",()=>{
 it("prevents overlapping timer, reconnect and manual sync cycles",()=>{
  expect(cloud).toContain("sharedDesktopSyncInFlight");
  expect(cloud).toContain("if(sharedDesktopSyncInFlight)return sharedDesktopSyncInFlight");
 });
});
describe("V14 shared sync conflict retry isolation",()=>{
 it("does not automatically retry records whose outbox event is already conflicted",()=>{
  const start=cloud.indexOf("async function sharedDomainDue");
  const end=cloud.indexOf("async function sharedApplyLocal",start);
  const helper=cloud.slice(start,end);
  expect(helper).toContain("status='conflict'");
  expect(helper).toContain("if(conflict.length)return false");
 });
});
describe("V14 resumable bank reconciliation upload",()=>{
 it("reuses a cloud reconciliation with the same account and statement date after interrupted uploads",()=>{
  const start=cloud.indexOf("async function syncBankReconciliations");
  const end=cloud.indexOf("async function syncPayrollRuns",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("existingHeaders");
  expect(adapter).toContain("const unused=[...existingLines]");
  expect(adapter).toContain("A local bank statement line could not be matched to its canonical sync snapshot");
 });
});

describe("V14 identical concurrent bank changes",()=>{
 it("advances the shared baseline when local and cloud statement content converges exactly",()=>{
  expect(cloud).toContain("if(hash===localHash&&hash!==map.last_synced_fingerprint)");
  expect(cloud).toContain('saveSharedDomainMap("bank_reconciliation",String(localId),String(remote.id),Number(remote.version),hash)');
 });
});

describe("V14 read-only payroll parameter refresh",()=>{
 it("pulls mapped statutory parameters for payroll preparers without granting payroll.config writes",()=>{
  const start=cloud.indexOf("async function syncPayrollParameters");
  const end=cloud.indexOf("async function syncAccountingJournals",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(found.length)");
  expect(adapter).toContain("localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint");
  expect(adapter).toContain("Local statutory settings changed but this account does not have payroll.config permission");
 });
});

describe("V14 read-only mapped employee refresh",()=>{
 it("applies cloud employee updates to mapped local records when local fields remain unchanged",()=>{
  const start=cloud.indexOf("async function syncHrEmployees");
  const end=cloud.indexOf("async function syncHrLeaveAndCompensation",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(maps.length)");
  expect(adapter).toContain("localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint");
  expect(adapter).toContain("does not have hr.edit permission to publish them");
 });
});

describe("V14 read-only mapped supplier and expense refresh",()=>{
 it("refreshes mapped supplier records without requiring supplier edit permission",()=>{
  const start=cloud.indexOf("if(canViewSuppliers){");
  const end=cloud.indexOf("const expenseStatus=",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(found.length)");
  expect(adapter).toContain("localHash===map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint");
 });
 it("refreshes mapped expenses while preserving concurrent local edits",()=>{
  const start=cloud.indexOf("if(canViewExpenses){");
  const end=cloud.indexOf("async function syncSensitiveEmployeeProfiles",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(found.length)");
  expect(adapter).toContain("Local and cloud expense details changed independently");
 });
});

describe("V14 read-only mapped invoice refresh",()=>{
 it("refreshes mapped cloud draft invoice edits when the desktop invoice remains unchanged",()=>{
  const start=cloud.indexOf("const remoteInvoices=await apiPaged");
  const end=cloud.indexOf("if(canEditPayments){",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(found.length)");
  expect(adapter).toContain("localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint");
  expect(adapter).toContain("applyCloudDraftInvoice(Number(localId),remote,lines,remoteHash)");
 });
 it("does not overwrite issued invoice lines when remote and local content diverge",()=>{
  expect(cloud).toContain("An issued or void cloud invoice has content that differs from the local copy");
 });
});

describe("V14 read-only mapped chart refresh",()=>{
 it("refreshes cloud chart-of-accounts edits without granting accounting.manage",()=>{
  const start=cloud.indexOf("const remoteAccounts=await apiPaged");
  const end=cloud.indexOf("const remoteRates=await apiPaged",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("if(found.length)");
  expect(adapter).toContain("localHash===map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint");
  expect(adapter).toContain("does not have accounting.manage permission to publish them");
 });
});

describe("V14 retry-safe first uploads",()=>{
 it("recovers an expense created in the cloud when the original response was lost",()=>{
  const start=cloud.indexOf("async function syncFinanceSuppliersAndExpenses");
  const end=cloud.indexOf("async function syncSensitiveEmployeeProfiles",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("expense idempotency lookup");
  expect(adapter).toContain('reference=eq.');
  expect(adapter).toContain("An expense with this reference already exists in the cloud");
 });
 it("recovers a leave request by authenticated requester, employee and date range",()=>{
  const start=cloud.indexOf("async function syncHrLeaveAndCompensation");
  const end=cloud.indexOf("async function syncInvoicesPaymentsAndAdjustments",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("leave-request identity");
  expect(adapter).toContain("requested_by=eq.");
  expect(adapter).toContain("from_date=eq.");
  expect(adapter).toContain("to_date=eq.");
 });
});

describe("V14 retry-safe payroll run creation",()=>{
 it("reuses a cloud payroll run for the same period only when the full payslip fingerprint matches",()=>{
  const start=cloud.indexOf("async function syncPayrollRuns");
  const end=cloud.indexOf("async function syncPayrollParameters",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("existingRuns");
  expect(adapter).toContain("period=eq.");
  expect(adapter).toContain("A cloud payroll run already exists for this period with different payslip calculations");
  expect(adapter).toContain("await saveSharedDomainMap(\"payroll_run\",key,cloudRunId");
 });
});

describe("V14 sensitive payroll profile field preservation",()=>{
 it("round-trips separate bank name and account values through the desktop profile field",()=>{
  const start=cloud.indexOf("async function syncSensitiveEmployeeProfiles");
  const end=cloud.indexOf("export async function listSharedDesktopSyncConflicts",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain('separator=" — "');
  expect(adapter).toContain("bank_name:bank.bank_name,bank_account:bank.bank_account");
  expect(adapter).toContain("joinBankInfo(r.bank_name,r.bank_account)");
  expect(adapter).toContain("...splitBankInfo(local.bank_info)");
 });
});

describe("V14 outbox acknowledgement permission isolation",()=>{
 it("does not acknowledge employee edits for hr.approve-only members",()=>{
  expect(cloud).toContain('await ack(["employee"],canHr&&allowed("hr.edit"))');
 });
 it("acknowledges finance records only under their own local module permission",()=>{
  expect(cloud).toContain("e.status='Paid' AND ?=1");
  expect(cloud).toContain("e.status IN('Approved','Rejected') AND ?=1");
  expect(cloud).toContain('await ack(["supplier"],canFinance&&allowed("suppliers.edit"))');
  expect(cloud).toContain('await ack(["invoice","invoice_line","credit_note","credit_note_line"],canFinance&&allowed("invoices.edit"))');
  expect(cloud).toContain('await ack(["payment","refund"],canFinance&&allowed("payments.edit"))');
 });
 it("separates payroll run acknowledgements from payslip payment acknowledgements",()=>{
  expect(cloud).toContain('await ack(["payroll_run"],true)');
  expect(cloud).toContain('await ack(["payslip"],true)');
  expect(cloud).toContain('if(canPayrollPay)await ack(["payslip"],true)');
 });
});

describe("V14 payroll outbox acknowledgement permissions",()=>{
 it("does not acknowledge statutory parameter changes without payroll.config",()=>{
  expect(cloud).toContain("if(canPayrollConfig)await xs");
  expect(cloud).not.toContain("if(canPayroll||canPayrollConfig)await xs");
 });
 it("lets preparers acknowledge unpaid payslip preparation but not paid-slip changes",()=>{
  expect(cloud).toContain("p.status<>'Paid'");
  expect(cloud).toContain("if(canPayrollPay)await ack([\"payslip\"],true)");
 });
});

describe("V14 expense outbox acknowledgement status gates",()=>{
 it("does not acknowledge paid, cancelled or approved expense changes under submit-only permission",()=>{
  expect(cloud).toContain("e.status='Paid' AND ?=1");
  expect(cloud).toContain("e.status='Cancelled' AND (?=1 OR ?=1)");
  expect(cloud).toContain("e.status IN('Approved','Rejected') AND ?=1");
  expect(cloud).toContain("e.status NOT IN('Paid','Cancelled','Approved','Rejected') AND ?=1");
 });
});

describe("V14 bank excluded-line protection",()=>{
 it("never invokes the match RPC on a cloud-excluded statement line",()=>{
  expect(cloud).toContain('remoteLine.status==="Excluded"');
  expect(cloud).toContain("The cloud has excluded a statement line that the desktop has matched");
 });
});

describe("V14 immutable account code identity",()=>{
 it("does not silently rewrite an account code from a cloud refresh",()=>{
  expect(cloud).toContain("Account codes are stable ledger identities and cannot be silently rewritten");
 });
});

describe("V14 manual domain conflict recheck",()=>{
 it("requeues a conflicted record only after explicit manual-review confirmation in the UI",()=>{
  expect(cloud).toContain("sync_shared_record_map SET sync_state='synced'");
  expect(cloud).toContain("status='conflict'");
 });
});

describe("V14 convergence after manual conflict recheck",()=>{
 it("accepts identical independently edited leave requests and sensitive payroll profiles",()=>{
  expect(cloud).toContain("if(remoteHash===hash&&hash!==map.last_synced_fingerprint)");
  expect(cloud).toContain('saveSharedDomainMap("leave_request",key,map.cloud_id,Number(r.version),hash)');
  expect(cloud).toContain('saveSharedDomainMap("employee_payroll_profile",key,map.cloud_id,Number(r.version),hash)');
 });
});

describe("V14 mapped credit note issue transition",()=>{
 it("issues an already-mapped credit note only after matching immutable line content and remote version",()=>{
  const start=cloud.indexOf("for(const credit of localCredits)");
  const end=cloud.indexOf("const localRefunds=",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("The mapped cloud credit note is missing");
  expect(adapter).toContain("if(hash!==remoteHash)");
  expect(adapter).toContain('version=eq."+Number(remote[0].version)');
  expect(adapter).toContain('status:"Issued"');
 });
});

describe("V14 posted journal conflict recheck",()=>{
 it("clears a posted journal conflict only when the complete immutable cloud and local payloads match",()=>{
  const start=cloud.indexOf("async function syncAccountingJournals");
  const end=cloud.indexOf("async function syncBankReconciliations",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("const remoteHash=await sharedDomainFingerprint(await remotePayload(remote[0]))");
  expect(adapter).toContain("if(remoteHash===hash)await saveSharedDomainMap");
  expect(adapter).toContain("post a correcting journal rather than overwriting either ledger");
 });
});

describe("V14 payroll run conflict recheck",()=>{
 it("clears a payroll run conflict only when every immutable payslip calculation matches the cloud run",()=>{
  const start=cloud.indexOf("async function syncPayrollRuns");
  const end=cloud.indexOf("async function syncPayrollParameters",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("const remoteHash=await fingerprint(String(run.period),String(remoteRun[0].parameters_id)");
  expect(adapter).toContain("if(remoteHash===hash)await saveSharedDomainMap(\"payroll_run\"");
  expect(adapter).toContain("create a correcting run rather than overwriting either record");
 });
});

describe("V14 payroll calculation conflict isolation",()=>{
 it("stops approval, payment and ledger side effects after mismatched immutable payroll calculations",()=>{
  const start=cloud.indexOf("async function syncPayrollRuns");
  const end=cloud.indexOf("async function syncPayrollParameters",start);
  const adapter=cloud.slice(start,end);
  expect(adapter).toContain("create a correcting run rather than overwriting either record"); 
  expect(adapter).toContain('result.conflicts++;continue;}');
 });
});

describe("V14 atomic cloud-originated local applies",()=>{
 it("uses a nested savepoint and restores the prior trigger-suppression state",()=>{
  const start=cloud.indexOf("async function sharedApplyLocal");
  const end=cloud.indexOf("async function cloudPermission",start);
  const helper=cloud.slice(start,end);
  expect(helper).toContain("SAVEPOINT shared_cloud_apply");
  expect(helper).toContain("ROLLBACK TO SAVEPOINT shared_cloud_apply");
  expect(helper).toContain("RELEASE SAVEPOINT shared_cloud_apply");
  expect(helper).toContain("previousValue");
  expect(helper).toContain("excluded.value");
 });
});
