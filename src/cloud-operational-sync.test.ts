import {describe,it,expect} from "vitest";
import fs from "node:fs";

const cloud=fs.readFileSync(new URL("./cloud.ts",import.meta.url),"utf8");
const core=fs.readFileSync(new URL("./cloud-sync-core.ts",import.meta.url),"utf8");
const app=fs.readFileSync(new URL("./App.tsx",import.meta.url),"utf8");

describe("V3.11 operational cloud upload",()=>{
 it("keeps client and service master records in their own approved sync entity set",()=>{
  expect(cloud).toContain('type OperationalEntity="client"|"service"');
  expect(cloud).toContain('entityType==="client"?"elitext_clients":"elitext_services"');
  expect(cloud).not.toContain('rest/v1/elitext_payments');
  const operationalSync=cloud.slice(cloud.indexOf('export async function syncOperationalRecords'),cloud.indexOf('export type SharedDesktopSyncResult'));
  expect(operationalSync).not.toContain('rest/v1/elitext_payroll');
 });
 it("persists a pending cloud UUID before attempting the network create",()=>{
  const prepare=cloud.indexOf("async function prepareOperationalMap");
  const push=cloud.indexOf("async function pushNewOperationalRecord");
  expect(prepare).toBeGreaterThan(-1);
  expect(push).toBeGreaterThan(prepare);
  const prepareBody=cloud.slice(prepare,push);
  expect(prepareBody).toContain("crypto.randomUUID()");
  expect(prepareBody).toContain("sync_state) VALUES(?,?,?,?,?,1,?,1,'pending')");
  expect(cloud).toContain("?on_conflict=id");
  expect(cloud).toContain("resolution=ignore-duplicates");
 });
 it("confirms the remote row before saving the mapping and never overwrites an existing mapping",()=>{
  expect(cloud).toContain("const remote=await api");
  expect(cloud).toContain("await saveLocalCloudRecordMap");
  expect(cloud).toContain("sync_state='conflict'");
  expect(cloud).toContain("no overwrite was attempted.");
 });
 it("imports unmapped cloud records with durable local mappings and duplicate protection",()=>{
  expect(cloud).toContain("async function importUnmappedOperationalRecords");
  expect(cloud).toContain("INSERT INTO sync_record_map(organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state)");
  expect(cloud).toContain("manual linking is required");
  expect(cloud).toContain("limit=250&offset=");
 });
 it("downloads cloud changes only when the local fingerprint is unchanged",()=>{
  expect(cloud).toContain("async function pullChangedOperationalRecord");
  expect(cloud).toContain("archived_at:remote.deleted_at,created_at:row.created_at");
  expect(cloud).toContain("Both this device and the cloud copy changed");
  expect(cloud).toContain('await xs("BEGIN IMMEDIATE")');
  expect(cloud).toContain("clientsDownloaded:number;servicesDownloaded:number");
  expect(cloud).toContain("SET name=?,email=?,phone=?,whatsapp=?,country=?,city=?,type=?,status=?,onboarded=?,notes=?,archived=?,archived_at=? WHERE id=?");
  expect(cloud).toContain("SET name=?,description=?,category=?,unit=?,active=? WHERE id=?");
 });
 it("uses optimistic cloud versions when pushing local edits",()=>{expect(cloud).toContain('method:"PATCH"');expect(cloud).toContain('"&version=eq."+mapping.base_remote_version')});
 it("keeps the payload allowlist free of service rates and finance or writer fields",()=>{
  const service=core.match(/service:\[([^\]]+)\]/)?.[1]||"";
  expect(service).not.toContain("rate");
  expect(core).toContain('entity==="service"&&field==="active"?Boolean(Number(row[field]))');
  expect(core).not.toContain('"writer_id"');
 });
 it("syncs leads and order headers with durable IDs and version checks",()=>{
  expect(cloud).toContain('type SalesEntity="lead"|"order"');
  expect(cloud).toContain("async function buildSalesRecordPayload");
  expect(cloud).toContain("async function pushNewSalesRecord");
  expect(cloud).toContain("async function pushChangedSalesRecord");
  expect(cloud).toContain('await syncSalesEntity("lead",limit,token,result)');
  expect(cloud).toContain('await syncSalesEntity("order",limit,token,result)');
  expect(cloud).toContain("waiting for its client to synchronise first");
  expect(cloud).toContain("version=eq.");
 });
 it("keeps order writer assignment, instructions and compensation out of cloud payloads",()=>{
  const orderStart=core.indexOf("order:[");
  const order=core.slice(orderStart,core.indexOf("]",orderStart));
  expect(order).not.toContain("writer_id");
  expect(order).not.toContain("instructions");
  expect(order).not.toContain("rate_cents");
 });
 it("imports cloud leads and order headers only after related client and service mappings exist",()=>{
  expect(cloud).toContain("async function importUnmappedSalesRecords");
  expect(cloud).toContain("The linked client has not been synchronised to this device yet");
  expect(cloud).toContain("The linked service has not been synchronised to this device yet");
  expect(cloud).toContain("manual review is required");
  expect(cloud).toContain("async function pullChangedSalesRecord");
  expect(cloud).toContain("The cloud record was deleted. Local data was preserved");
  expect(cloud).toContain("UPDATE orders SET number=?,client_id=?,title=?,service_id=?,service_name=?,pages=?,deadline=?,priority=?,status=? WHERE id=?");
  expect(cloud).toContain("UPDATE leads SET number=?,name=?,company=?,email=?,phone=?,whatsapp=?,country=?,source=?,service_id=?,est_value_cents=?,stage=?,owner=?,next_follow_up=?,notes=?,lost_reason=?,client_id=?,updated_at=? WHERE id=?");
 });
 it("exposes owner/admin conflict listing and explicit local/cloud resolution",()=>{
  expect(cloud).toContain("export async function listCloudSyncConflicts");
  expect(cloud).toContain("export async function resolveCloudSyncConflict");
  expect(cloud).toContain("Only organisation owners and administrators can resolve sync conflicts");
  expect(cloud).toContain("first-upload collision");
  expect(cloud).toContain('choice==="cloud"');
  expect(cloud).toContain('choice==="local"');
 });
 it("provides a read-only live schema check for the deployed shared Supabase tables",()=>{
  expect(cloud).toContain("export async function cloudLiveSchemaCheck()");
  for(const table of ["elitext_organizations","elitext_memberships","elitext_clients","elitext_services","elitext_leads","elitext_orders","elitext_local_id_map","elitext_devices","elitext_order_events","elitext_member_permissions","elitext_order_workflows","elitext_order_workflow_events","elitext_finance_suppliers","elitext_finance_expenses","elitext_hr_employees","elitext_hr_leave_requests","elitext_payroll_compensation","elitext_payroll_tax_profiles","elitext_payroll_parameters","elitext_payroll_runs","elitext_payroll_slips","elitext_payroll_approvals","elitext_payroll_remittances","elitext_accounting_accounts","elitext_accounting_exchange_rates","elitext_accounting_journals","elitext_accounting_journal_lines","elitext_finance_invoices","elitext_finance_invoice_lines","elitext_finance_payments","elitext_finance_credit_notes","elitext_finance_credit_note_lines","elitext_finance_refunds","elitext_accounting_bank_reconciliations","elitext_accounting_bank_statement_lines"])expect(cloud).toContain(table);
  expect(cloud).toContain("&limit=0");
  expect(cloud).toContain('status:missing?"missing" as const');
  expect(cloud).toContain('response.status===401||response.status===403');
  expect(cloud).not.toContain("method:\"DELETE\"");
 });
 it("exposes live schema verification and an explicit desktop sync action in cloud settings",()=>{
  expect(app).toContain("Cloud.cloudLiveSchemaCheck()");
  expect(app).toContain("Check live schema");
  expect(app).toContain("Run desktop sync now");
  expect(app).toContain("no business records are changed");
 });
 it("starts operational sync after cloud pairing and after local changes",()=>{
  expect(app).toContain("Cloud.syncOperationalRecords(250)");
  expect(app).toContain("function CloudSyncConflicts");
  expect(app).toContain("Keep local");
  expect(app).toContain("Use cloud");
  expect(app).toContain("syncCloudRecords()},700)");
 });
});

describe("V14 shared desktop instruction synchronisation",()=>{
 it("uses the existing synced order UUID mapping and RLS-protected instructions table",()=>{
  expect(cloud).toContain("export async function syncSharedDesktopRecords");
  expect(cloud).toContain('localCloudRecordMap("order",localOrderId)');
  expect(cloud).toContain("elitext_order_instructions");
  expect(cloud).toContain("updated_by:session.user.id");
 });
 it("uses the composite order key for paginated instruction downloads instead of assuming an id column",()=>{
  expect(cloud).toContain('async function apiPaged(path:string,requestedPageSize:number,token:string,stableOrderColumn="id")');
  expect(cloud).toContain('limit,token,"order_id"');
  expect(cloud).toContain('order="+stableColumns.map(c=>c+".asc").join(",")');
 });
 it("uses optimistic instruction versions and preserves concurrent edits as conflicts",()=>{
  expect(cloud).toContain('&version=eq."+base');
  expect(cloud).toContain("Local and cloud instruction copies changed independently");
  expect(cloud).toContain("The local version was preserved");
  expect(cloud).toContain("sync_shared_record_map");
 });
 it("suppresses local outbox triggers while applying cloud-originated instructions",()=>{
  expect(cloud).toContain("cloud_sync_apply");
  expect(cloud).toContain("orderInstructionsDownloaded");
  expect(cloud).toContain("pendingQueued");
 });
});

describe("V1 cloud sync reliability regressions",()=>{
 it("uses the real user_id key for every member profile pagination query",()=>{
  const profileCalls=cloud.split("\n").filter(line=>line.includes('apiPaged("/rest/v1/elitext_member_profiles'));
  expect(profileCalls).toHaveLength(4);
  expect(profileCalls.every(line=>line.includes('token,"user_id")'))).toBe(true);
 });
 it("resolves missing journal account dependencies without replacing a different local account",()=>{
  expect(cloud).toContain("ensureLocalAccountMapping");
  expect(cloud).toContain("is already marked as a conflict");
  expect(cloud).toContain("Both ledgers were preserved; reconcile that account");
  expect(cloud).toContain('INSERT INTO accounts(code,name,type,ccy,is_cash,system,active)');
 });
 it("coalesces cloud event uploads and complete sync cycles",()=>{
  expect(cloud).toContain("pendingCloudEventsInFlight");
  expect(app).toContain("syncInFlight=useRef<Promise<void>|null>(null)");
  expect(app).toContain("if(syncInFlight.current)return syncInFlight.current");
  expect(app).toContain("errors.slice(0,8)");
 });
 it("runs automatic background sync on a short interval",()=>{
  expect(app).toContain("window.setInterval(sync,10000)");
 });
});
