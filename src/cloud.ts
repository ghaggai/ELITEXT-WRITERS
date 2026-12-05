import {pendingSyncEvents,markSyncEventSynced,recordSyncEventFailure,q,xs,me,allowed} from "./lib";
import {cloudRecordPayload,validateCloudId} from "./cloud-sync-core";
import {authenticateSupabase,refreshSupabaseSession,signOutSupabase,type SharedAuthSession} from "./shared/cloud-auth";
import {workingDays,holidaySet} from "./holidays";
import {FINANCE_DOCUMENT_ENTITIES,isSameSeedAccount,isServerFinanceJournal,type AccountValue} from "./cloud-ledger-reconcile";

type CloudUser={id:string;email?:string};
type CloudSession={access_token:string;refresh_token:string;expires_at:number;user:CloudUser};
type Membership={organization_id:string;role:string;active:boolean};

const env=(import.meta as any).env||{};
const SUPABASE_URL=String(env.VITE_SUPABASE_URL||"").replace(/\/$/,"");
const SUPABASE_KEY=String(env.VITE_SUPABASE_PUBLISHABLE_KEY||"");
let session:CloudSession|null=null;
let membership:Membership|null=null;
let refreshInFlight:Promise<string>|null=null;

export const cloudConfigured=()=>!!(SUPABASE_URL&&SUPABASE_KEY);
export const cloudConnected=()=>!!(session&&membership);
export const cloudIdentity=()=>session?{id:session.user.id,email:session.user.email,role:membership?.role}:null;

function requireConfig(){
 if(!cloudConfigured())throw new Error("Cloud sync is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.local, then restart the app.");
}
async function api(path:string,init:RequestInit={},token?:string){
 requireConfig();
 const headers=new Headers(init.headers||{});
 headers.set("apikey",SUPABASE_KEY);
 headers.set("Content-Type","application/json");
 if(token)headers.set("Authorization","Bearer "+token);
 const response=await fetch(SUPABASE_URL+path,{...init,headers});
 const body=response.status===204?null:await response.json().catch(()=>null);
 if(!response.ok){
  const message=body?.msg||body?.message||body?.error_description||body?.error||`Supabase request failed (${response.status}).`;
  throw new Error(String(message));
 }
 return body;
}
async function apiPaged(path:string,requestedPageSize:number,token:string,stableOrderColumn="id"):Promise<any[]>{
 const pageSize=Math.max(1,Math.min(100,Math.floor(requestedPageSize)||100));
 const stableColumns=stableOrderColumn.split(",").map(c=>c.trim());
 if(!stableColumns.length||!stableColumns.every(c=>/^[a-z_][a-z0-9_]*$/i.test(c)))throw new Error("The cloud pagination tie-break column is invalid.");
 let base=path.replace(/&limit=\d+/g,"").replace(/\?limit=\d+/g,"").replace(/[?&]$/,"");
 if(!/[?&]order=/.test(base))base+=(base.includes("?")?"&":"?")+"order="+stableColumns.map(c=>c+".asc").join(",");
 else{
  const order=base.match(/[?&]order=([^&]+)/)?.[1]||"";
  for(const column of stableColumns){
   const pattern=new RegExp("(?:^|,)\\s*"+column+"\\.(asc|desc)","i");
   if(!pattern.test(order))base=base.replace(/([?&]order=[^&]+)/,"$1,"+column+".asc");
  }
 }
 const all:any[]=[];
 for(let pageNo=0;pageNo<100;pageNo++){
  const separator=base.includes("?")?"&":"?",offset=pageNo*pageSize;
  const page=await api(base+separator+"limit="+pageSize+"&offset="+offset,{method:"GET"},token);
  if(!Array.isArray(page))throw new Error("A paginated cloud list returned an invalid response.");
  all.push(...page);
  if(page.length<pageSize)return all;
 }
 const finalPage=await api(base+(base.includes("?")?"&":"?")+"limit="+pageSize+"&offset="+(100*pageSize),{method:"GET"},token);
 if(!Array.isArray(finalPage))throw new Error("The final cloud pagination check returned an invalid response.");
 if(finalPage.length)throw new Error("This cloud list exceeds the 10,000-record sync page cap. Increase the page cap before retrying; no records were silently acknowledged.");
 return all;
}

function desktopSession(data:SharedAuthSession):CloudSession{
 return {access_token:data.accessToken,refresh_token:data.refreshToken,expires_at:data.expiresAt,user:data.user};
}
async function accessToken(){
 if(!session)throw new Error("Cloud account is not connected.");
 if(session.expires_at>Date.now()/1000+60)return session.access_token;
 if(refreshInFlight)return refreshInFlight;
 refreshInFlight=(async()=>{
  try{
   const data=await refreshSupabaseSession(session!.refresh_token,{url:SUPABASE_URL,publishableKey:SUPABASE_KEY});
   session=desktopSession(data);
   return session.access_token;
  }catch(e){session=null;membership=null;throw new Error("Your cloud session expired. Reconnect your Supabase account. "+(e as Error).message)}
  finally{refreshInFlight=null}
 })();
 return refreshInFlight;
}

/** Provision or synchronise a member's Supabase credentials through the server-side admin function. */
export async function provisionCloudMemberAccount(email:string,password:string,fullName:string,role:"admin"|"staff"="staff"){
 if(!session||!membership)throw new Error("Sign in as an organisation owner or administrator before provisioning member accounts.");
 if(!["owner","admin"].includes(membership.role))throw new Error("Only organisation owners and administrators can provision member accounts.");
 if(!email.trim()||!password||password.length<8)throw new Error("A valid email and password of at least 8 characters are required.");
 return api("/functions/v1/provision-member-account",{method:"POST",body:JSON.stringify({email:email.trim().toLowerCase(),password,full_name:fullName,role})},await accessToken());
}

export async function connectCloudAccount(email:string,password:string){
 requireConfig();
 const identity=await authenticateSupabase(email,password,{url:SUPABASE_URL,publishableKey:SUPABASE_KEY});
 session=desktopSession(identity.session);
 membership={organization_id:identity.membership.organizationId,role:identity.membership.role,active:true};
 return cloudIdentity();
}


/** Bind the authenticated cloud identity to the current local Elitext account. The mapping is local metadata, not a credential. */
export async function bindCloudIdentity(localUserId:number){
 if(!session||!membership)throw new Error("Connect the cloud account first.");
 const existingOrg=await q("SELECT value FROM sync_metadata WHERE key='cloud_organization_id'");
 if(existingOrg[0]?.value&&String(existingOrg[0].value)!==membership.organization_id)throw new Error("This installation is already paired with a different organisation. An administrator must review the organisation change before switching.");
 // A device has one active local session. Rebind its active identity only after
 // the employee has successfully authenticated with Supabase. Organisation remains fixed.
 await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_user_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[session.user.id]);
 await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_organization_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[membership.organization_id]);
 await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_local_user_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[String(localUserId)]);
 const device=await cloudDeviceId();
 await xs("UPDATE sync_shared_outbox SET organization_id=?,device_id=? WHERE organization_id IS NULL AND device_id IS NULL",[membership.organization_id,device]);
 // Device registration is additive and must not prevent offline desktop login if
 // the V14.0 device-registry migration has not yet been applied.
 try{await touchCloudDevice()}catch{/* Core record sync remains independently available. */}
}

export async function disconnectCloudAccount(){
 const current=session;
 session=null;membership=null;
 if(current&&cloudConfigured()){
  try{await signOutSupabase(current.access_token,{url:SUPABASE_URL,publishableKey:SUPABASE_KEY})}catch{/* Local session is cleared even if the network is unavailable. */}
 }
}

export async function updateCloudPassword(password:string){
 if(!session||!membership)throw new Error("Connect the cloud account before changing its password.");
 await api("/auth/v1/user",{method:"PUT",body:JSON.stringify({password})},await accessToken());
}



export type CloudProductionStage="Not Started"|"Drafting"|"Editing"|"Quality Review"|"Revision"|"Ready for Delivery"|"Delivered"|"Paused";
export type CloudOrderWorkflow={organization_id:string;order_id:string;assigned_to:string|null;assigned_by:string|null;production_stage:CloudProductionStage;version:number;paused_from_stage:CloudProductionStage|null;updated_at:string};
export type CloudOrderWorkflowEvent={id:string;event_type:string;from_value:string|null;to_value:string|null;workflow_version:number;actor_user_id:string;occurred_at:string};
export type CloudTeamMember={organization_id:string;user_id:string;role:string;active:boolean};
export type CloudOrderPermission="orders.view_all"|"orders.assign"|"orders.update_stage";

/** Read shared cloud workflow data through the stable local-to-cloud order mapping. */
export async function cloudOrderWorkflow(localOrderId:number):Promise<CloudOrderWorkflow|null>{
 if(!session||!membership)throw new Error("Connect the cloud account to view the shared production workflow.");
 const mapping=await localCloudRecordMap("order",localOrderId);
 if(!mapping||mapping.sync_state!=="synced")throw new Error("This order is not yet synchronised to the organisation cloud. Synchronise the order and its client first.");
 const rows=await api("/rest/v1/elitext_order_workflows?select=organization_id,order_id,assigned_to,assigned_by,production_stage,paused_from_stage,version,updated_at&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&order_id=eq."+encodeURIComponent(mapping.cloud_id),{method:"GET"},await accessToken());
 if(!Array.isArray(rows)||rows.length>1)throw new Error("The shared production workflow returned an invalid response.");
 return rows[0]||null;
}
export async function cloudOrderWorkflowEvents(localOrderId:number):Promise<CloudOrderWorkflowEvent[]>{
 if(!session||!membership)throw new Error("Connect the cloud account to view shared workflow history.");
 const mapping=await localCloudRecordMap("order",localOrderId);
 if(!mapping||mapping.sync_state!=="synced")return [];
 const rows=await api("/rest/v1/elitext_order_workflow_events?select=id,event_type,from_value,to_value,workflow_version,actor_user_id,occurred_at&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&order_id=eq."+encodeURIComponent(mapping.cloud_id)+"&order=occurred_at.desc,id.desc",{method:"GET"},await accessToken());
 if(!Array.isArray(rows))throw new Error("The shared workflow history returned an invalid response.");
 return rows;
}
export async function cloudOrderTeamMembers():Promise<CloudTeamMember[]>{
 if(!session||!membership)throw new Error("Connect the cloud account to manage shared assignments.");
 const rows=await api("/rest/v1/elitext_memberships?select=organization_id,user_id,role,active&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&active=eq.true&order=created_at.asc,user_id.asc",{method:"GET"},await accessToken());
 if(!Array.isArray(rows))throw new Error("The organisation team list returned an invalid response.");
 return rows;
}
export async function cloudMyOrderPermissions():Promise<CloudOrderPermission[]>{
 if(!session||!membership)return [];
 if(["owner","admin"].includes(membership.role))return ["orders.view_all","orders.assign","orders.update_stage"];
 const rows=await api("/rest/v1/elitext_member_permissions?select=permission,allowed&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&user_id=eq."+encodeURIComponent(session.user.id),{method:"GET"},await accessToken());
 if(!Array.isArray(rows))throw new Error("Could not load your shared order permissions.");
 return rows.filter((row:any)=>row.allowed===true).map((row:any)=>row.permission).filter((p:any)=>["orders.view_all","orders.assign","orders.update_stage"].includes(p));
}
export async function cloudAssignOrder(localOrderId:number,assigneeId:string|null,expectedVersion:number):Promise<void>{
 if(!session||!membership)throw new Error("Connect the cloud account before changing shared assignments.");
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0)throw new Error("The workflow version is invalid. Refresh the order and try again.");
 const mapping=await localCloudRecordMap("order",localOrderId);
 if(!mapping||mapping.sync_state!=="synced")throw new Error("Synchronise this order before assigning it in the shared workflow.");
 await api("/rest/v1/rpc/elitext_assign_order",{method:"POST",body:JSON.stringify({p_organization_id:membership.organization_id,p_order_id:mapping.cloud_id,p_assigned_to:assigneeId,p_expected_version:expectedVersion})},await accessToken());
}
export async function cloudUpdateOrderProductionStage(localOrderId:number,stage:CloudProductionStage,expectedVersion:number):Promise<void>{
 if(!session||!membership)throw new Error("Connect the cloud account before changing the production stage.");
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("The workflow version is invalid. Refresh the order and try again.");
 const mapping=await localCloudRecordMap("order",localOrderId);
 if(!mapping||mapping.sync_state!=="synced")throw new Error("Synchronise this order before updating its shared production stage.");
 await api("/rest/v1/rpc/elitext_update_order_stage",{method:"POST",body:JSON.stringify({p_organization_id:membership.organization_id,p_order_id:mapping.cloud_id,p_stage:stage,p_expected_version:expectedVersion})},await accessToken());
}

export type CloudEntityType="client"|"service"|"lead"|"order";

export type CloudSchemaCheck={name:string;status:"ready"|"missing"|"denied"|"error";detail:string;httpStatus:number|null};
/**
 * Non-destructive live Supabase schema and authenticated-access check.
 * Uses the current user's access token and zero-row SELECTs; it never reads business records.
 */
export async function cloudLiveSchemaCheck():Promise<CloudSchemaCheck[]>{
 if(!session||!membership)throw new Error("Connect the organisation cloud account before checking the live schema.");
 const checks=[
  {name:"Organisation and membership",path:"/rest/v1/elitext_organizations?select=id,name&limit=0"},
  {name:"Organisation memberships",path:"/rest/v1/elitext_memberships?select=organization_id,user_id,role,active&limit=0"},
  {name:"Clients",path:"/rest/v1/elitext_clients?select=id,version,updated_at&limit=0"},
  {name:"Services",path:"/rest/v1/elitext_services?select=id,version,updated_at&limit=0"},
  {name:"Leads",path:"/rest/v1/elitext_leads?select=id,version,updated_at&limit=0"},
  {name:"Orders",path:"/rest/v1/elitext_orders?select=id,version,updated_at&limit=0"},
  {name:"Shared order instructions",path:"/rest/v1/elitext_order_instructions?select=organization_id,order_id,instructions,version&limit=0"},
  {name:"Cross-device ID mappings",path:"/rest/v1/elitext_local_id_map?select=organization_id,device_id,entity_type,local_id,cloud_id&limit=0"},
  {name:"Shared device registry (migration 008)",path:"/rest/v1/elitext_devices?select=organization_id,device_id,user_id,platform,last_seen_at&limit=0"},
  {name:"Order lifecycle audit (migration 009)",path:"/rest/v1/elitext_order_events?select=id,organization_id,order_id,event_type,occurred_at&limit=0"},
  {name:"Staff permissions (migration 011)",path:"/rest/v1/elitext_member_permissions?select=organization_id,user_id,permission,allowed&limit=0"},
  {name:"Shared order workflows (migration 011)",path:"/rest/v1/elitext_order_workflows?select=organization_id,order_id,assigned_to,production_stage,version&limit=0"},
  {name:"Workflow audit (migration 011)",path:"/rest/v1/elitext_order_workflow_events?select=id,organization_id,order_id,event_type,workflow_version&limit=0"},
  {name:"Finance suppliers",path:"/rest/v1/elitext_finance_suppliers?select=id,supplier_code,contact_name,kra_pin,currency,payment_terms_days,version,updated_by&limit=0"},
  {name:"Finance expenses",path:"/rest/v1/elitext_finance_expenses?select=id,supplier_id,status,paid_from,paid_at,payment_reference,paid_by,cancelled_at,cancel_reason,cancelled_by,updated_at&limit=0"},
  {name:"HR employees",path:"/rest/v1/elitext_hr_employees?select=id,employee_number,full_name,work_email,version,updated_at&limit=0"},
  {name:"HR leave requests",path:"/rest/v1/elitext_hr_leave_requests?select=id,employee_id,leave_type,from_date,to_date,status,requested_by,decided_by,version&limit=0"},
  {name:"Payroll compensation",path:"/rest/v1/elitext_payroll_compensation?select=id,employee_id,effective_from,basic_salary_cents,regular_allowances_cents&limit=0"},
  {name:"Payroll tax profiles",path:"/rest/v1/elitext_payroll_tax_profiles?select=id,employee_id,id_number,kra_pin,nssf_number,shif_number,bank_name,bank_account,version&limit=0"},
  {name:"Payroll parameters",path:"/rest/v1/elitext_payroll_parameters?select=id,effective_from,parameters,version&limit=0"},
  {name:"Payroll runs",path:"/rest/v1/elitext_payroll_runs?select=id,period,parameters_id,status,required_approvals,version,parameters_snapshot&limit=0"},
  {name:"Payroll payslips",path:"/rest/v1/elitext_payroll_slips?select=id,run_id,employee_id,gross_cents,net_cents,payment_status,payment_reference&limit=0"},
  {name:"Payroll approvals",path:"/rest/v1/elitext_payroll_approvals?select=id,run_id,level,decision,decided_by,decided_at&limit=0"},
  {name:"Payroll remittances",path:"/rest/v1/elitext_payroll_remittances?select=id,run_id,contribution_type,amount_cents,paid_at,reference&limit=0"},
  {name:"Accounting chart of accounts",path:"/rest/v1/elitext_accounting_accounts?select=id,code,account_type,currency,active&limit=0"},
  {name:"Accounting exchange rates",path:"/rest/v1/elitext_accounting_exchange_rates?select=id,effective_date,kes_per_usd&limit=0"},
  {name:"Accounting journals",path:"/rest/v1/elitext_accounting_journals?select=id,journal_number,journal_date,status&limit=0"},
  {name:"Accounting journal lines",path:"/rest/v1/elitext_accounting_journal_lines?select=id,journal_id,account_id,debit_base_cents,credit_base_cents&limit=0"},
  {name:"Invoice headers",path:"/rest/v1/elitext_finance_invoices?select=id,invoice_number,client_id,status,version&limit=0"},
  {name:"Invoice lines",path:"/rest/v1/elitext_finance_invoice_lines?select=id,invoice_id,line_no,quantity,unit_price_cents,line_total_cents,word_count&limit=0"},
  {name:"Payments",path:"/rest/v1/elitext_finance_payments?select=id,invoice_id,amount_cents,currency,reference&limit=0"},
  {name:"Credit notes and lines",path:"/rest/v1/elitext_finance_credit_notes?select=id,invoice_id,credit_number,status,version&limit=0"},
  {name:"Credit note lines",path:"/rest/v1/elitext_finance_credit_note_lines?select=id,credit_note_id,line_no,line_total_cents&limit=0"},
  {name:"Refunds",path:"/rest/v1/elitext_finance_refunds?select=id,payment_id,invoice_id,amount_cents,currency,reference&limit=0"},
  {name:"Bank reconciliations",path:"/rest/v1/elitext_accounting_bank_reconciliations?select=id,account_id,statement_date,status,version&limit=0"},
  {name:"Bank statement lines",path:"/rest/v1/elitext_accounting_bank_statement_lines?select=id,reconciliation_id,statement_date,matched_journal_line_id,status&limit=0"}
 ];
 const token=await accessToken();
 return Promise.all(checks.map(async check=>{
  try{
   const response=await fetch(SUPABASE_URL+check.path,{method:"GET",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+token,Accept:"application/json"}});
   if(response.ok)return {name:check.name,status:"ready" as const,detail:"Table, selected columns and authenticated access verified.",httpStatus:response.status};
   const body=await response.json().catch(()=>null);
   const detail=String(body?.message||body?.msg||body?.hint||body?.details||"Supabase rejected the schema check.").slice(0,240);
   const missing=response.status===404||String(body?.code||"").startsWith("PGRST20");
   return {name:check.name,status:missing?"missing" as const:(response.status===401||response.status===403)?"denied" as const:"error" as const,detail,httpStatus:response.status};
  }catch(error){return {name:check.name,status:"error" as const,detail:String((error as Error)?.message||error).slice(0,240),httpStatus:null}}
 }));
}

export type LocalCloudRecordMap={organization_id:string;device_id:string;entity_type:CloudEntityType;local_id:number;cloud_id:string;base_remote_version:number;last_synced_fingerprint:string;local_version:number;sync_state:"synced"|"pending"|"conflict"};

/** Stable installation identity. Created once in SQLite and retained across app restarts. */
export async function cloudDeviceId():Promise<string>{
 const found=await q("SELECT value FROM sync_metadata WHERE key='cloud_device_id'");
 if(found[0]?.value)return String(found[0].value);
 const generated=crypto.randomUUID();
 await xs("INSERT OR IGNORE INTO sync_metadata(key,value) VALUES('cloud_device_id',?)",[generated]);
 const saved=await q("SELECT value FROM sync_metadata WHERE key='cloud_device_id'");
 if(!saved[0]?.value)throw new Error("Could not persist this installation's cloud device identity.");
 return String(saved[0].value);
}

/** Read a local-to-cloud mapping without creating or changing it. */
/** Register this installation as one of the organisation's shared Elitext clients. */
export async function touchCloudDevice():Promise<void>{
 if(!session||!membership)return;
 const device=await cloudDeviceId(),token=await accessToken();
 await api("/rest/v1/elitext_devices?on_conflict=organization_id,device_id",{
  method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=minimal"},
  body:JSON.stringify({organization_id:membership.organization_id,device_id:device,user_id:session.user.id,platform:"desktop",device_name:"Elitext Desktop",last_seen_at:new Date().toISOString()})
 },token);
}
export async function listCloudDevices():Promise<{device_id:string;platform:"desktop"|"web";device_name:string;user_id:string;last_seen_at:string;created_at:string}[]>{
 if(!session||!membership)return [];
 const rows=await api("/rest/v1/elitext_devices?select=device_id,platform,device_name,user_id,last_seen_at,created_at&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&order=last_seen_at.desc",{method:"GET"},await accessToken());
 if(!Array.isArray(rows))throw new Error("The cloud returned an invalid device list.");
 return rows;
}

export async function localCloudRecordMap(entityType:CloudEntityType,localId:number):Promise<LocalCloudRecordMap|null>{
 if(!Number.isSafeInteger(localId)||localId<1)throw new Error("A valid local record ID is required.");
 const org=await q("SELECT value FROM sync_metadata WHERE key='cloud_organization_id'");
 if(!org[0]?.value)return null;
 const device=await cloudDeviceId();
 const rows=await q("SELECT organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[String(org[0].value),device,entityType,localId]);
 return (rows[0] as LocalCloudRecordMap)||null;
}

/**
 * Persist the mapping after the cloud create has been confirmed. Repeated calls
 * are idempotent; an existing mapping is never silently redirected to another
 * cloud record or organisation.
 */
export async function saveLocalCloudRecordMap(input:{entityType:CloudEntityType;localId:number;cloudId:string;remoteVersion:number;fingerprint:string}):Promise<LocalCloudRecordMap>{
 if(!membership||!session)throw new Error("Connect the cloud account before saving a record mapping.");
 if(!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(input.cloudId))throw new Error("Supabase returned an invalid cloud record ID.");
 if(!Number.isSafeInteger(input.localId)||input.localId<1||!Number.isSafeInteger(input.remoteVersion)||input.remoteVersion<1)throw new Error("Invalid local ID or cloud version.");
 if(!input.fingerprint||input.fingerprint.length>128)throw new Error("A valid local record fingerprint is required.");
 const device=await cloudDeviceId();
 const token=await accessToken();
 const mapRow={organization_id:membership.organization_id,device_id:device,entity_type:input.entityType,local_id:input.localId,cloud_id:input.cloudId};
 await api("/rest/v1/elitext_local_id_map?on_conflict=organization_id,device_id,entity_type,local_id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify(mapRow)},token);
 const remoteMap=await api("/rest/v1/elitext_local_id_map?select=organization_id,device_id,entity_type,local_id,cloud_id&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&device_id=eq."+encodeURIComponent(device)+"&entity_type=eq."+encodeURIComponent(input.entityType)+"&local_id=eq."+input.localId,{method:"GET"},token) as any[];
 if(!Array.isArray(remoteMap)||remoteMap.length!==1||remoteMap[0].cloud_id!==input.cloudId)throw new Error("The cloud already has a different mapping for this local record. No local mapping was saved.");
 await xs("INSERT OR IGNORE INTO sync_record_map(organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state) VALUES(?,?,?,?,?,?,?,1,'synced')",[membership.organization_id,device,input.entityType,input.localId,input.cloudId,input.remoteVersion,input.fingerprint]);
 const saved=await localCloudRecordMap(input.entityType,input.localId);
 if(!saved||saved.cloud_id!==input.cloudId||saved.base_remote_version!==input.remoteVersion||saved.last_synced_fingerprint!==input.fingerprint)throw new Error("A different cloud mapping already exists for this local record. No mapping was overwritten.");
 return saved;
}


type OperationalEntity="client"|"service";
type SalesEntity="lead"|"order";
type OperationalSyncResult={clientsUploaded:number;servicesUploaded:number;clientsUpdated:number;servicesUpdated:number;clientsDownloaded:number;servicesDownloaded:number;leadsUploaded:number;ordersUploaded:number;leadsUpdated:number;ordersUpdated:number;leadsDownloaded:number;ordersDownloaded:number;skipped:number;errors:{entity:string;localId:number;message:string}[]};

async function operationalFingerprint(payload:Record<string,unknown>):Promise<string>{
 const stable=Object.fromEntries(Object.entries(payload).filter(([key])=>key!=="organization_id"&&key!=="updated_by").sort(([a],[b])=>a.localeCompare(b)));
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(stable)));
 return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,"0")).join("");
}

async function prepareOperationalMap(entityType:CloudEntityType,localId:number,fingerprint:string):Promise<LocalCloudRecordMap>{
 if(!membership)throw new Error("Cloud organisation is not connected.");
 const existing=await localCloudRecordMap(entityType,localId);
 if(existing){
  if(existing.sync_state==="conflict")throw new Error("This record is marked as a sync conflict and needs review.");
  if(existing.last_synced_fingerprint!==fingerprint){
   if(existing.sync_state==="pending")await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[existing.organization_id,existing.device_id,existing.entity_type,existing.local_id]);
   throw new Error("The local record changed while its first cloud upload was pending. It has been marked for review.");
  }
  return existing;
 }
 const device=await cloudDeviceId(),cloudId=crypto.randomUUID();
 await xs("INSERT OR IGNORE INTO sync_record_map(organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state) VALUES(?,?,?,?,?,1,?,1,'pending')",[membership.organization_id,device,entityType,localId,cloudId,fingerprint]);
 const saved=await localCloudRecordMap(entityType,localId);
 if(!saved)throw new Error("Could not persist the pending cloud record identity.");
 if(saved.last_synced_fingerprint!==fingerprint)throw new Error("A different first-upload operation already exists for this local record.");
 if(saved.sync_state==="conflict")throw new Error("This record is marked as a sync conflict and needs review.");
 return saved;
}

function comparableCloudValue(key:string,value:any):unknown{
 if(value===undefined||value===null)return null;
 if(["created_at","deleted_at","onboarded_on","next_follow_up","deadline"].includes(key))return String(value).slice(0,10);
 if(key==="active")return Boolean(value);
 return value;
}

async function pushNewOperationalRecord(entityType:OperationalEntity,row:any,token:string):Promise<boolean>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const localId=Number(row.id);
 if(!Number.isSafeInteger(localId)||localId<1)throw new Error("Local record has an invalid ID.");
 const payload={...cloudRecordPayload(entityType,row,membership.organization_id,session.user.id)};
 const fingerprint=await operationalFingerprint(payload);
 const mapping=await prepareOperationalMap(entityType,localId,fingerprint);
 if(mapping.sync_state==="synced")return false;
 if(!validateCloudId(mapping.cloud_id))throw new Error("The pending cloud record identity is invalid.");
 const table=entityType==="client"?"elitext_clients":"elitext_services";
 const body={...payload,id:mapping.cloud_id};
 await api("/rest/v1/"+table+"?on_conflict=id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify(body)},token);
 const remote=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud record could not be confirmed after upload.");
 for(const [key,value] of Object.entries(body)){
  if(JSON.stringify(comparableCloudValue(key,(remote[0] as any)[key]))!==JSON.stringify(comparableCloudValue(key,value))){
   await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,mapping.entity_type,mapping.local_id]);
   throw new Error("The cloud record already exists with different data. It has been marked as a conflict; no overwrite was attempted.");
  }
 }
 const remoteVersion=Number(remote[0].version);
 if(!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw new Error("The cloud record returned an invalid version.");
 await saveLocalCloudRecordMap({entityType,localId,cloudId:mapping.cloud_id,remoteVersion,fingerprint});
 await xs("UPDATE sync_record_map SET sync_state='synced',base_remote_version=?,last_synced_fingerprint=?,updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=?",[remoteVersion,fingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id]);
 return true;
}

async function pushChangedOperationalRecord(entityType:OperationalEntity,row:any,token:string):Promise<boolean>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const localId=Number(row.id);
 const mapping=await localCloudRecordMap(entityType,localId);
 if(!mapping||mapping.sync_state!=="synced")return false;
 const payload=cloudRecordPayload(entityType,row,membership.organization_id,session.user.id);
 const fingerprint=await operationalFingerprint(payload);
 if(fingerprint===mapping.last_synced_fingerprint)return false;
 const table=entityType==="client"?"elitext_clients":"elitext_services";
 const remote=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remote)||remote.length!==1)throw new Error("The mapped cloud record could not be found.");
 if(Number(remote[0].version)!==mapping.base_remote_version){
  await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,mapping.entity_type,mapping.local_id]);
  throw new Error("The cloud record changed on another device. This local edit was not uploaded.");
 }
 await api("/rest/v1/"+table+"?id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&version=eq."+mapping.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify(payload)},token);
 const confirmed=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(confirmed)||confirmed.length!==1||Number(confirmed[0].version)!==mapping.base_remote_version+1){
  await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,mapping.entity_type,mapping.local_id]);
  throw new Error("The cloud update could not be confirmed at the expected version. This record needs review.");
 }
 for(const [key,value] of Object.entries(payload)){
  if(JSON.stringify(comparableCloudValue(key,confirmed[0][key]))!==JSON.stringify(comparableCloudValue(key,value))){
   await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,mapping.entity_type,mapping.local_id]);
   throw new Error("The cloud update returned different data. The record has been marked for review.");
  }
 }
 await xs("UPDATE sync_record_map SET base_remote_version=?,last_synced_fingerprint=?,local_version=local_version+1,sync_state='synced',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=?",[mapping.base_remote_version+1,fingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id]);
 return true;
}


async function markOperationalConflict(mapping:LocalCloudRecordMap){
 await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND sync_state='synced'",[mapping.organization_id,mapping.device_id,mapping.entity_type,mapping.local_id]);
}
async function pullChangedOperationalRecord(entityType:OperationalEntity,row:any,token:string):Promise<boolean>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const localId=Number(row.id);
 const mapping=await localCloudRecordMap(entityType,localId);
 if(!mapping||mapping.sync_state!=="synced")return false;
 const table=entityType==="client"?"elitext_clients":"elitext_services";
 const remoteRows=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remoteRows)||remoteRows.length!==1)throw new Error("The mapped cloud record could not be found.");
 const remote=remoteRows[0];
 const localPayload=cloudRecordPayload(entityType,row,membership.organization_id,session.user.id);
 const localFingerprint=await operationalFingerprint(localPayload);
 const remoteLocal=entityType==="client"?{
  id:localId,name:remote.name,email:remote.email,phone:remote.phone,whatsapp:remote.whatsapp,country:remote.country,city:remote.city,
  type:remote.client_type,status:remote.status,onboarded:remote.onboarded_on,notes:remote.notes,archived:remote.deleted_at?1:0,
  archived_at:remote.deleted_at,created_at:row.created_at
 }:{
  id:localId,name:remote.name,description:remote.description,category:remote.category,unit:remote.unit,active:remote.active?1:0
 };
 const remotePayload=cloudRecordPayload(entityType,remoteLocal,membership.organization_id,remote.updated_by||session.user.id);
 const remoteFingerprint=await operationalFingerprint(remotePayload);
 const remoteVersion=Number(remote.version);
 if(!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw new Error("The cloud record returned an invalid version.");
 const localChanged=localFingerprint!==mapping.last_synced_fingerprint;
 const remoteChanged=remoteVersion!==mapping.base_remote_version;
 if(localChanged&&remoteChanged){await markOperationalConflict(mapping);throw new Error("Both this device and the cloud copy changed. Neither version was overwritten; resolve this conflict before continuing.");}
 if(!remoteChanged)return false;
 if(localChanged){throw new Error("The local record changed and the cloud version is newer. The local edit was not overwritten.");}
 await xs("BEGIN IMMEDIATE");
 try{
  if(entityType==="client"){
   await xs("UPDATE clients SET name=?,email=?,phone=?,whatsapp=?,country=?,city=?,type=?,status=?,onboarded=?,notes=?,archived=?,archived_at=? WHERE id=?",
    [remoteLocal.name,remoteLocal.email,remoteLocal.phone,remoteLocal.whatsapp,remoteLocal.country,remoteLocal.city,remoteLocal.type,remoteLocal.status,remoteLocal.onboarded,remoteLocal.notes,remoteLocal.archived,remoteLocal.archived_at,localId]);
  }else{
   await xs("UPDATE services SET name=?,description=?,category=?,unit=?,active=? WHERE id=?",
    [remoteLocal.name,remoteLocal.description,remoteLocal.category,remoteLocal.unit,remoteLocal.active,localId]);
  }
  await xs("UPDATE sync_record_map SET base_remote_version=?,last_synced_fingerprint=?,local_version=local_version+1,sync_state='synced',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=? AND base_remote_version=? AND sync_state='synced'",
   [remoteVersion,remoteFingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id,mapping.base_remote_version]);
  const verify=await q("SELECT base_remote_version,last_synced_fingerprint,sync_state FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,entityType,localId]);
  if(!verify[0]||Number(verify[0].base_remote_version)!==remoteVersion||verify[0].last_synced_fingerprint!==remoteFingerprint||verify[0].sync_state!=="synced")throw new Error("The local sync mapping changed during the cloud download.");
  await xs("COMMIT");
 }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
 return true;
}


async function importUnmappedOperationalRecords(entityType:OperationalEntity,token:string):Promise<{imported:number;errors:{entity:string;localId:number;message:string}[]}>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const result={imported:0,errors:[] as {entity:string;localId:number;message:string}[]};
 const cloudTable=entityType==="client"?"elitext_clients":"elitext_services";
 const device=await cloudDeviceId();
 for(let offset=0;;offset+=250){
  const remoteRows=await api("/rest/v1/"+cloudTable+"?select=*&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&deleted_at=is.null&order=updated_at.asc,id.asc&limit=250&offset="+offset,{method:"GET"},token) as any[];
  if(!Array.isArray(remoteRows))throw new Error("The cloud returned an invalid "+entityType+" list.");
  for(const remote of remoteRows){
   try{
    if(!validateCloudId(remote.id))throw new Error("The cloud record has an invalid UUID.");
    const existing=await q("SELECT organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND cloud_id=?",[membership.organization_id,device,entityType,remote.id]);
    if(existing.length){
     const mapping=existing[0] as LocalCloudRecordMap;
     if(mapping.sync_state==="synced")await saveLocalCloudRecordMap({entityType,localId:Number(mapping.local_id),cloudId:mapping.cloud_id,remoteVersion:Number(mapping.base_remote_version),fingerprint:mapping.last_synced_fingerprint});
     continue;
    }
    const remoteVersion=Number(remote.version);
    if(!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw new Error("The cloud record returned an invalid version.");
    const localRow:any=entityType==="client"?{
     name:remote.name,email:remote.email,phone:remote.phone,whatsapp:remote.whatsapp,country:remote.country,city:remote.city,
     type:remote.client_type||"Individual",status:remote.status||"Active",onboarded:remote.onboarded_on,notes:remote.notes,
     archived:remote.deleted_at?1:0,archived_at:remote.deleted_at,created_at:remote.created_at
    }:{
     name:remote.name,description:remote.description,category:remote.category,unit:remote.unit||"page",active:remote.active?1:0
    };
    if(entityType==="client"&&localRow.email){
     const duplicate=await q("SELECT id FROM clients WHERE lower(email)=lower(?) LIMIT 1",[localRow.email]);
     if(duplicate.length)throw new Error("A local client already uses this email address. No duplicate was created; manual linking is required.");
    }
    if(entityType==="service"){
     const duplicate=await q("SELECT id FROM services WHERE lower(name)=lower(?) LIMIT 1",[localRow.name]);
     if(duplicate.length)throw new Error("A local service already uses this name. No duplicate was created; manual linking is required.");
    }
    const remotePayload=cloudRecordPayload(entityType,localRow,membership.organization_id,remote.updated_by||session.user.id);
    const fingerprint=await operationalFingerprint(remotePayload);
    await xs("BEGIN IMMEDIATE");
    let localId=0;
    try{
     if(entityType==="client"){
      const inserted=await xs("INSERT INTO clients(name,email,phone,whatsapp,country,city,type,status,onboarded,notes,archived,archived_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
       [localRow.name,localRow.email,localRow.phone,localRow.whatsapp,localRow.country,localRow.city,localRow.type,localRow.status,localRow.onboarded,localRow.notes,localRow.archived,localRow.archived_at,localRow.created_at]);
      localId=Number(inserted.lastInsertId);
     }else{
      const inserted=await xs("INSERT INTO services(name,description,category,unit,active) VALUES(?,?,?,?,?)",
       [localRow.name,localRow.description,localRow.category,localRow.unit,localRow.active]);
      localId=Number(inserted.lastInsertId);
     }
     if(!Number.isSafeInteger(localId)||localId<1)throw new Error("Could not allocate a local ID for the cloud record.");
     await xs("INSERT INTO sync_record_map(organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state) VALUES(?,?,?,?,?,?,?,1,'synced')",
      [membership.organization_id,device,entityType,localId,remote.id,remoteVersion,fingerprint]);
     await xs("COMMIT");
    }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
    await saveLocalCloudRecordMap({entityType,localId,cloudId:remote.id,remoteVersion,fingerprint});
    result.imported++;
   }catch(error){
    result.errors.push({entity:entityType,localId:0,message:String((error as Error)?.message||error).slice(0,500)});
   }
  }
  if(remoteRows.length<250)break;
 }
 return result;
}


async function buildSalesRecordPayload(entityType:SalesEntity,row:any):Promise<Record<string,unknown>>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const enriched={...row};
 if(entityType==="order"){
  const clientMap=await localCloudRecordMap("client",Number(row.client_id));
  if(!clientMap||clientMap.sync_state!=="synced")throw new Error("This order is waiting for its client to synchronise first.");
  enriched.client_cloud_id=clientMap.cloud_id;
 }else if(row.client_id){
  const clientMap=await localCloudRecordMap("client",Number(row.client_id));
  if(!clientMap||clientMap.sync_state!=="synced")throw new Error("This converted lead is waiting for its client to synchronise first.");
  enriched.client_cloud_id=clientMap.cloud_id;
 }
 if(row.service_id){
  const serviceMap=await localCloudRecordMap("service",Number(row.service_id));
  if(!serviceMap||serviceMap.sync_state!=="synced")throw new Error("This record is waiting for its service to synchronise first.");
  enriched.service_cloud_id=serviceMap.cloud_id;
 }
 return cloudRecordPayload(entityType,enriched,membership.organization_id,session.user.id);
}
async function pushNewSalesRecord(entityType:SalesEntity,row:any,token:string):Promise<boolean>{
 if(!membership)throw new Error("Cloud organisation is not connected.");
 const localId=Number(row.id);
 const payload=await buildSalesRecordPayload(entityType,row);
 const fingerprint=await operationalFingerprint(payload);
 const mapping=await prepareOperationalMap(entityType,localId,fingerprint);
 if(mapping.sync_state==="synced")return false;
 const table=entityType==="lead"?"elitext_leads":"elitext_orders";
 const body={...payload,id:mapping.cloud_id};
 await api("/rest/v1/"+table+"?on_conflict=id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify(body)},token);
 const remote=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud "+entityType+" could not be confirmed after upload.");
 for(const [key,value] of Object.entries(body)){
  if(JSON.stringify(comparableCloudValue(key,remote[0][key]))!==JSON.stringify(comparableCloudValue(key,value))){
   await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,entityType,localId]);
   throw new Error("The cloud "+entityType+" already exists with different data. No overwrite was attempted.");
  }
 }
 const version=Number(remote[0].version);
 if(!Number.isSafeInteger(version)||version<1)throw new Error("The cloud "+entityType+" returned an invalid version.");
 await saveLocalCloudRecordMap({entityType,localId,cloudId:mapping.cloud_id,remoteVersion:version,fingerprint});
 await xs("UPDATE sync_record_map SET sync_state='synced',base_remote_version=?,last_synced_fingerprint=?,updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=?",[version,fingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id]);
 return true;
}
async function pushChangedSalesRecord(entityType:SalesEntity,row:any,token:string):Promise<boolean>{
 if(!membership)throw new Error("Cloud organisation is not connected.");
 const localId=Number(row.id),mapping=await localCloudRecordMap(entityType,localId);
 if(!mapping||mapping.sync_state!=="synced")return false;
 const payload=await buildSalesRecordPayload(entityType,row);
 const fingerprint=await operationalFingerprint(payload);
 if(fingerprint===mapping.last_synced_fingerprint)return false;
 const table=entityType==="lead"?"elitext_leads":"elitext_orders";
 const remote=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remote)||remote.length!==1)throw new Error("The mapped cloud "+entityType+" could not be found.");
 if(Number(remote[0].version)!==mapping.base_remote_version){
  await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,entityType,localId]);
  throw new Error("The cloud "+entityType+" changed on another device. This local edit was not uploaded.");
 }
 await api("/rest/v1/"+table+"?id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&version=eq."+mapping.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify(payload)},token);
 const confirmed=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(confirmed)||confirmed.length!==1||Number(confirmed[0].version)!==mapping.base_remote_version+1)throw new Error("The cloud "+entityType+" update could not be confirmed. Review is required.");
 for(const [key,value] of Object.entries(payload)){
  if(JSON.stringify(comparableCloudValue(key,confirmed[0][key]))!==JSON.stringify(comparableCloudValue(key,value))){
   await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,entityType,localId]);
   throw new Error("The cloud "+entityType+" update returned different data. Review is required.");
  }
 }
 await xs("UPDATE sync_record_map SET base_remote_version=?,last_synced_fingerprint=?,local_version=local_version+1,updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=?",[mapping.base_remote_version+1,fingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id]);
 return true;
}

async function localIdForCloudRecord(entityType:"client"|"service",cloudId:string):Promise<number|null>{
 if(!membership)return null;
 const device=await cloudDeviceId();
 const rows=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND cloud_id=? AND sync_state='synced'",[membership.organization_id,device,entityType,cloudId]);
 return rows.length?Number(rows[0].local_id):null;
}
async function importUnmappedSalesRecords(entityType:SalesEntity,token:string):Promise<{imported:number;errors:{entity:string;localId:number;message:string}[]}>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const result={imported:0,errors:[] as {entity:string;localId:number;message:string}[]};
 const cloudTable=entityType==="lead"?"elitext_leads":"elitext_orders";
 const localTable=entityType==="lead"?"leads":"orders";
 const device=await cloudDeviceId();
 for(let offset=0;;offset+=250){
  const remoteRows=await api("/rest/v1/"+cloudTable+"?select=*&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&order=updated_at.asc,id.asc&limit=250&offset="+offset,{method:"GET"},token) as any[];
  if(!Array.isArray(remoteRows))throw new Error("The cloud returned an invalid "+entityType+" list.");
  for(const remote of remoteRows){
   try{
    if(!validateCloudId(remote.id))throw new Error("The cloud record has an invalid UUID.");
    const existing=await q("SELECT local_id,sync_state,base_remote_version,last_synced_fingerprint FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND cloud_id=?",[membership.organization_id,device,entityType,remote.id]);
    if(existing.length){
     if(existing[0].sync_state==="pending"){
      const pendingId=Number(existing[0].local_id),baseVersion=Number(existing[0].base_remote_version);
      const existingLocal=await q("SELECT * FROM "+localTable+" WHERE id=?",[pendingId]);
      if(existingLocal.length){
       const fingerprint=await operationalFingerprint(await buildSalesRecordPayload(entityType,existingLocal[0]));
       if(Number(remote.version)!==baseVersion||fingerprint!==existing[0].last_synced_fingerprint){
        await xs("UPDATE sync_record_map SET sync_state='conflict',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND sync_state='pending'",[membership.organization_id,device,entityType,pendingId]);
        throw new Error("A partially imported record changed before its cloud mapping was confirmed. It has been marked for review.");
       }
       await saveLocalCloudRecordMap({entityType,localId:pendingId,cloudId:remote.id,remoteVersion:baseVersion,fingerprint:existing[0].last_synced_fingerprint});
       await xs("UPDATE sync_record_map SET sync_state='synced' WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=? AND sync_state='pending'",[membership.organization_id,device,entityType,pendingId,remote.id]);
      }
     }
     continue;
    }
    const naturalKey=entityType==="lead"?remote.lead_number:remote.order_number;
    const duplicate=await q("SELECT id FROM "+localTable+" WHERE number=? LIMIT 1",[naturalKey]);
    if(duplicate.length)throw new Error("A local "+entityType+" already uses this number. Automatic linking was blocked; manual review is required.");
    const remoteVersion=Number(remote.version);
    if(!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw new Error("The cloud record returned an invalid version.");
    let local:any;
    if(entityType==="lead"){
     const serviceId=remote.service_id?await localIdForCloudRecord("service",remote.service_id):null;
     const clientId=remote.converted_client_id?await localIdForCloudRecord("client",remote.converted_client_id):null;
     if(remote.service_id&&!serviceId)throw new Error("The linked service has not been synchronised to this device yet.");
     if(remote.converted_client_id&&!clientId)throw new Error("The converted client has not been synchronised to this device yet.");
     local={number:remote.lead_number,name:remote.name,company:remote.company,email:remote.email,phone:remote.phone,whatsapp:remote.whatsapp,country:remote.country,source:remote.source,service_id:serviceId,est_value_cents:remote.estimated_value_cents,stage:remote.stage,owner:remote.owner_label||"",next_follow_up:remote.next_follow_up,notes:remote.notes,lost_reason:remote.lost_reason,client_id:clientId,created_at:remote.created_at,created_by:"cloud-sync",updated_at:remote.updated_at};
    }else{
     const clientId=await localIdForCloudRecord("client",remote.client_id);
     const serviceId=remote.service_id?await localIdForCloudRecord("service",remote.service_id):null;
     if(!clientId)throw new Error("The linked client has not been synchronised to this device yet.");
     if(remote.service_id&&!serviceId)throw new Error("The linked service has not been synchronised to this device yet.");
     local={number:remote.order_number,client_id:clientId,title:remote.title,service_id:serviceId,service_name:remote.service_name_snapshot,pages:remote.pages,deadline:String(remote.deadline).slice(0,10),priority:remote.priority,status:remote.status,created_at:remote.created_at,created_by:me()?.id||null};
    }
    await xs("BEGIN IMMEDIATE");
    let localId=0,importedFingerprint="";
    try{
     if(entityType==="lead"){
      const inserted=await xs("INSERT INTO leads(number,name,company,email,phone,whatsapp,country,source,service_id,est_value_cents,stage,owner,next_follow_up,notes,lost_reason,client_id,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
       [local.number,local.name,local.company,local.email,local.phone,local.whatsapp,local.country,local.source,local.service_id,local.est_value_cents,local.stage,local.owner,local.next_follow_up,local.notes,local.lost_reason,local.client_id,local.created_by,local.created_at,local.updated_at]);
      localId=Number(inserted.lastInsertId);
     }else{
      const inserted=await xs("INSERT INTO orders(number,client_id,title,service_id,service_name,pages,deadline,priority,status,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
       [local.number,local.client_id,local.title,local.service_id,local.service_name,local.pages,local.deadline,local.priority,local.status,local.created_at,local.created_by]);
      localId=Number(inserted.lastInsertId);
     }
     if(!Number.isSafeInteger(localId)||localId<1)throw new Error("Could not allocate a local ID for the cloud record.");
     const insertedRows=await q("SELECT * FROM "+localTable+" WHERE id=?",[localId]);
     importedFingerprint=await operationalFingerprint(await buildSalesRecordPayload(entityType,insertedRows[0]));
     await xs("INSERT INTO sync_record_map(organization_id,device_id,entity_type,local_id,cloud_id,base_remote_version,last_synced_fingerprint,local_version,sync_state) VALUES(?,?,?,?,?,?,?,1,'pending')",
      [membership.organization_id,device,entityType,localId,remote.id,remoteVersion,importedFingerprint]);
     await xs("COMMIT");
    }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
    await saveLocalCloudRecordMap({entityType,localId,cloudId:remote.id,remoteVersion,fingerprint:importedFingerprint});
    await xs("UPDATE sync_record_map SET sync_state='synced' WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=? AND sync_state='pending'",[membership.organization_id,device,entityType,localId,remote.id]);
    result.imported++;
   }catch(error){result.errors.push({entity:entityType,localId:0,message:String((error as Error)?.message||error).slice(0,500)})}
  }
  if(remoteRows.length<250)break;
 }
 return result;
}
async function pullChangedSalesRecord(entityType:SalesEntity,row:any,token:string):Promise<boolean>{
 if(!membership||!session)throw new Error("Cloud account is not connected.");
 const localId=Number(row.id),mapping=await localCloudRecordMap(entityType,localId);
 if(!mapping||mapping.sync_state!=="synced")return false;
 const table=entityType==="lead"?"elitext_leads":"elitext_orders";
 const remoteRows=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remoteRows)||remoteRows.length!==1)throw new Error("The mapped cloud "+entityType+" could not be found.");
 const remote=remoteRows[0];
 if(remote.deleted_at){await markOperationalConflict(mapping);throw new Error("The cloud record was deleted. Local data was preserved and needs manual archive review.");}
 const localPayload=await buildSalesRecordPayload(entityType,row);
 const localFingerprint=await operationalFingerprint(localPayload),remoteVersion=Number(remote.version);
 if(!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw new Error("The cloud record returned an invalid version.");
 const localChanged=localFingerprint!==mapping.last_synced_fingerprint,remoteChanged=remoteVersion!==mapping.base_remote_version;
 if(localChanged&&remoteChanged){await markOperationalConflict(mapping);throw new Error("Both this device and the cloud copy changed. Neither version was overwritten; resolve this conflict before continuing.");}
 if(!remoteChanged)return false;
 if(localChanged)throw new Error("The local record changed and the cloud version is newer. The local edit was not overwritten.");
 let remoteLocal:any;
 if(entityType==="lead"){
  const serviceId=remote.service_id?await localIdForCloudRecord("service",remote.service_id):null;
  const clientId=remote.converted_client_id?await localIdForCloudRecord("client",remote.converted_client_id):null;
  if(remote.service_id&&!serviceId)throw new Error("The cloud lead references a service not available on this device.");
  if(remote.converted_client_id&&!clientId)throw new Error("The cloud lead references a client not available on this device.");
  remoteLocal={number:remote.lead_number,name:remote.name,company:remote.company,email:remote.email,phone:remote.phone,whatsapp:remote.whatsapp,country:remote.country,source:remote.source,service_id:serviceId,est_value_cents:remote.estimated_value_cents,stage:remote.stage,owner:remote.owner_label||"",next_follow_up:remote.next_follow_up,notes:remote.notes,lost_reason:remote.lost_reason,client_id:clientId,created_at:row.created_at,created_by:row.created_by,updated_at:remote.updated_at};
 }else{
  const clientId=await localIdForCloudRecord("client",remote.client_id),serviceId=remote.service_id?await localIdForCloudRecord("service",remote.service_id):null;
  if(!clientId)throw new Error("The cloud order references a client not available on this device.");
  if(remote.service_id&&!serviceId)throw new Error("The cloud order references a service not available on this device.");
  remoteLocal={number:remote.order_number,client_id:clientId,title:remote.title,service_id:serviceId,service_name:remote.service_name_snapshot,pages:remote.pages,deadline:String(remote.deadline).slice(0,10),priority:remote.priority,status:remote.status,created_at:row.created_at,created_by:row.created_by};
 }
 const nextFingerprint=await operationalFingerprint(await buildSalesRecordPayload(entityType,remoteLocal));
 await xs("BEGIN IMMEDIATE");
 try{
  if(entityType==="lead"){
   await xs("UPDATE leads SET number=?,name=?,company=?,email=?,phone=?,whatsapp=?,country=?,source=?,service_id=?,est_value_cents=?,stage=?,owner=?,next_follow_up=?,notes=?,lost_reason=?,client_id=?,updated_at=? WHERE id=?",
    [remoteLocal.number,remoteLocal.name,remoteLocal.company,remoteLocal.email,remoteLocal.phone,remoteLocal.whatsapp,remoteLocal.country,remoteLocal.source,remoteLocal.service_id,remoteLocal.est_value_cents,remoteLocal.stage,remoteLocal.owner,remoteLocal.next_follow_up,remoteLocal.notes,remoteLocal.lost_reason,remoteLocal.client_id,remote.updated_at,localId]);
  }else{
   await xs("UPDATE orders SET number=?,client_id=?,title=?,service_id=?,service_name=?,pages=?,deadline=?,priority=?,status=? WHERE id=?",
    [remoteLocal.number,remoteLocal.client_id,remoteLocal.title,remoteLocal.service_id,remoteLocal.service_name,remoteLocal.pages,remoteLocal.deadline,remoteLocal.priority,remoteLocal.status,localId]);
  }
  await xs("UPDATE sync_record_map SET base_remote_version=?,last_synced_fingerprint=?,local_version=local_version+1,updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=? AND base_remote_version=? AND sync_state='synced'",
   [remoteVersion,nextFingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id,mapping.base_remote_version]);
  const verify=await q("SELECT base_remote_version,last_synced_fingerprint,sync_state FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=?",[mapping.organization_id,mapping.device_id,entityType,localId]);
  if(!verify[0]||Number(verify[0].base_remote_version)!==remoteVersion||verify[0].last_synced_fingerprint!==nextFingerprint||verify[0].sync_state!=="synced")throw new Error("The local sync mapping changed during the cloud download.");
  await xs("COMMIT");
 }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
 return true;
}

async function syncSalesEntity(entityType:SalesEntity,limit:number,token:string,result:OperationalSyncResult){
 if(!membership)return;
 const imported=await importUnmappedSalesRecords(entityType,token);
 if(entityType==="lead")result.leadsDownloaded+=imported.imported;else result.ordersDownloaded+=imported.imported;
 result.errors.push(...imported.errors);
 const table=entityType==="lead"?"leads":"orders",device=await cloudDeviceId();
 const newRows=await q("SELECT t.* FROM "+table+" t WHERE NOT EXISTS (SELECT 1 FROM sync_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type=? AND m.local_id=t.id AND m.sync_state IN('synced','conflict')) ORDER BY t.id LIMIT ?",[membership.organization_id,device,entityType,limit]);
 for(const row of newRows){
  try{const ok=await pushNewSalesRecord(entityType,row,token);if(ok){if(entityType==="lead")result.leadsUploaded++;else result.ordersUploaded++}}
  catch(error){result.errors.push({entity:entityType,localId:Number(row.id),message:String((error as Error)?.message||error).slice(0,500)})}
 }
 const mapped=await q("SELECT t.* FROM "+table+" t JOIN sync_record_map m ON m.local_id=t.id AND m.organization_id=? AND m.device_id=? AND m.entity_type=? AND m.sync_state='synced' ORDER BY t.id",[membership.organization_id,device,entityType]);
 for(const row of mapped){
  try{
   const pulled=await pullChangedSalesRecord(entityType,row,token);
   if(pulled){if(entityType==="lead")result.leadsDownloaded++;else result.ordersDownloaded++}
   else {const ok=await pushChangedSalesRecord(entityType,row,token);if(ok){if(entityType==="lead")result.leadsUpdated++;else result.ordersUpdated++}}
  }catch(error){result.errors.push({entity:entityType,localId:Number(row.id),message:String((error as Error)?.message||error).slice(0,500)})}
 }
 const conflicts=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND sync_state='conflict' ORDER BY local_id LIMIT ?",[membership.organization_id,device,entityType,limit]);
 for(const conflict of conflicts)result.errors.push({entity:entityType,localId:Number(conflict.local_id),message:"This record is marked as a sync conflict and needs review."});
}

/**
 * Bidirectional sync for mapped client and service master records. Creates use durable UUIDs;
 * updates use optimistic versions. Pulls only apply when the local copy is unchanged.
 */
async function syncOperationalRecordsUnlocked(limit=50):Promise<OperationalSyncResult>{
 const result:OperationalSyncResult={clientsUploaded:0,servicesUploaded:0,clientsUpdated:0,servicesUpdated:0,clientsDownloaded:0,servicesDownloaded:0,leadsUploaded:0,ordersUploaded:0,leadsUpdated:0,ordersUpdated:0,leadsDownloaded:0,ordersDownloaded:0,skipped:0,errors:[]};
 if(!cloudConnected()||!session||!membership)return result;
 if(!Number.isSafeInteger(limit)||limit<1||limit>250)throw new Error("Operational sync batch size must be between 1 and 250.");
 if(!["owner","admin"].includes(membership.role))throw new Error("Only organisation owners and administrators can sync operational records.");
 const local=me();
 const bindings=await q("SELECT key,value FROM sync_metadata WHERE key IN ('cloud_user_id','cloud_organization_id','cloud_local_user_id')");
 const paired=Object.fromEntries(bindings.map((r:any)=>[r.key,String(r.value)]));
 if(!local||paired.cloud_local_user_id!==String(local.id)||paired.cloud_user_id!==session.user.id||paired.cloud_organization_id!==membership.organization_id)throw new Error("The connected cloud identity is not paired with the currently signed-in local Elitext user and organisation.");
 const token=await accessToken();
 try{await touchCloudDevice()}catch{/* Device presence is informational; do not block business record sync. */}
 const device=await cloudDeviceId();
 for(const entityType of ["client","service"] as const){
  const imported=await importUnmappedOperationalRecords(entityType,token);
  if(entityType==="client")result.clientsDownloaded+=imported.imported;else result.servicesDownloaded+=imported.imported;
  result.errors.push(...imported.errors);
  const table=entityType==="client"?"clients":"services";
  const rows=await q("SELECT t.* FROM "+table+" t WHERE NOT EXISTS (SELECT 1 FROM sync_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type=? AND m.local_id=t.id AND m.sync_state IN('synced','conflict')) ORDER BY t.id LIMIT ?",[membership.organization_id,device,entityType,limit]);
  const conflicts=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND sync_state='conflict' ORDER BY local_id LIMIT ?",[membership.organization_id,device,entityType,limit]);
  for(const conflict of conflicts)result.errors.push({entity:entityType,localId:Number(conflict.local_id),message:"This record is marked as a sync conflict and needs review."});
  for(const row of rows){
   try{
    const uploaded=await pushNewOperationalRecord(entityType,row,token);
    if(uploaded){if(entityType==="client")result.clientsUploaded++;else result.servicesUploaded++}
    else result.skipped++;
   }catch(error){result.errors.push({entity:entityType,localId:Number(row.id),message:String((error as Error)?.message||error).slice(0,500)})}
  }
  const mapped=await q("SELECT t.* FROM "+table+" t JOIN sync_record_map m ON m.local_id=t.id AND m.organization_id=? AND m.device_id=? AND m.entity_type=? AND m.sync_state='synced' ORDER BY t.id",[membership.organization_id,device,entityType]);
  for(const row of mapped){
   try{
    const pulled=await pullChangedOperationalRecord(entityType,row,token);
    if(pulled){if(entityType==="client")result.clientsDownloaded++;else result.servicesDownloaded++}
    else {
     const updated=await pushChangedOperationalRecord(entityType,row,token);
     if(updated){if(entityType==="client")result.clientsUpdated++;else result.servicesUpdated++}
     else result.skipped++;
    }
   }catch(error){result.errors.push({entity:entityType,localId:Number(row.id),message:String((error as Error)?.message||error).slice(0,500)})}
  }
 }
 await syncSalesEntity("lead",limit,token,result);
 await syncSalesEntity("order",limit,token,result);
 return result;
}



let operationalSyncInFlight:Promise<OperationalSyncResult>|null=null;
/** Prevent automatic, reconnect and manual sync triggers from racing the same cloud records. */
export async function syncOperationalRecords(limit=50):Promise<OperationalSyncResult>{
 if(operationalSyncInFlight)return operationalSyncInFlight;
 const run=syncOperationalRecordsUnlocked(limit);
 operationalSyncInFlight=run;
 try{return await run}finally{if(operationalSyncInFlight===run)operationalSyncInFlight=null}
}


export async function listCloudSyncConflicts():Promise<{entityType:CloudEntityType;localId:number;cloudId:string;label:string;updatedAt:string|null}[]>{
 if(!cloudConnected()||!membership)return [];
 if(!["owner","admin"].includes(membership.role))throw new Error("Only organisation owners and administrators can review sync conflicts.");
 const device=await cloudDeviceId();
 const rows=await q("SELECT entity_type,local_id,cloud_id,updated_at FROM sync_record_map WHERE organization_id=? AND device_id=? AND sync_state='conflict' ORDER BY updated_at DESC,entity_type,local_id",[membership.organization_id,device]);
 const output:any[]=[];
 for(const row of rows){
  const entityType=row.entity_type as CloudEntityType,table=entityType==="client"?"clients":entityType==="service"?"services":entityType==="lead"?"leads":"orders";
  const records=await q("SELECT * FROM "+table+" WHERE id=?",[Number(row.local_id)]);
  const record=records[0]||{};
  output.push({entityType,localId:Number(row.local_id),cloudId:String(row.cloud_id),label:String(record.name||record.title||record.number||("Record "+row.local_id)),updatedAt:row.updated_at?String(row.updated_at):null});
 }
 return output;
}
export async function resolveCloudSyncConflict(entityType:CloudEntityType,localId:number,choice:"local"|"cloud"):Promise<void>{
 if(!membership||!session)throw new Error("Connect the cloud account before resolving conflicts.");
 if(!["owner","admin"].includes(membership.role))throw new Error("Only organisation owners and administrators can resolve sync conflicts.");
 const mapping=await localCloudRecordMap(entityType,localId);
 if(!mapping||mapping.sync_state!=="conflict")throw new Error("This record is no longer marked as a sync conflict.");
 const table=entityType==="client"?"elitext_clients":entityType==="service"?"elitext_services":entityType==="lead"?"elitext_leads":"elitext_orders";
 const remoteRows=await api("/rest/v1/"+table+"?select=*&id=eq."+encodeURIComponent(mapping.cloud_id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"GET"},await accessToken()) as any[];
 if(!Array.isArray(remoteRows)||remoteRows.length!==1)throw new Error("The cloud copy could not be found. Manual review is required.");
 const remote=remoteRows[0],remoteVersion=Number(remote.version);
 if(remote.deleted_at)throw new Error("The cloud copy is deleted. Automatic conflict resolution is disabled; archive review is required.");
 if(!Number.isSafeInteger(remoteVersion)||remoteVersion<=mapping.base_remote_version)throw new Error("The cloud version has not advanced beyond the saved base version. This may be a first-upload collision; automatic resolution is disabled.");
 const localTable=entityType==="client"?"clients":entityType==="service"?"services":entityType==="lead"?"leads":"orders";
 const localRows=await q("SELECT * FROM "+localTable+" WHERE id=?",[localId]);
 if(!localRows.length)throw new Error("The local record no longer exists. Manual review is required.");
 const fingerprint=await operationalFingerprint(entityType==="client"||entityType==="service"
  ?cloudRecordPayload(entityType,localRows[0],membership.organization_id,session.user.id)
  :await buildSalesRecordPayload(entityType,localRows[0]));
 if(choice==="cloud"){
  await xs("UPDATE sync_record_map SET last_synced_fingerprint=?,sync_state='synced',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=? AND sync_state='conflict'",
   [fingerprint,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id]);
  const pulled=entityType==="client"||entityType==="service"
   ?await pullChangedOperationalRecord(entityType,localRows[0],await accessToken())
   :await pullChangedSalesRecord(entityType,localRows[0],await accessToken());
  if(!pulled)throw new Error("The cloud version could not be applied. The record requires another review.");
 }else if(choice==="local"){
  await xs("UPDATE sync_record_map SET base_remote_version=?,sync_state='synced',updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_id=? AND cloud_id=? AND sync_state='conflict'",
   [remoteVersion,mapping.organization_id,mapping.device_id,entityType,localId,mapping.cloud_id]);
  const pushed=entityType==="client"||entityType==="service"
   ?await pushChangedOperationalRecord(entityType,localRows[0],await accessToken())
   :await pushChangedSalesRecord(entityType,localRows[0],await accessToken());
  if(!pushed){
   const current=await localCloudRecordMap(entityType,localId);
   if(current?.sync_state!=="synced")throw new Error("The local version could not be applied. The record requires another review.");
  }
 }else{throw new Error("Choose either the local or cloud version.");}
}

async function syncPendingCloudEventsUnlocked(){
 if(!cloudConnected()||!session||!membership)return {uploaded:0,skipped:true};
 const local=me();const bindings=await q("SELECT key,value FROM sync_metadata WHERE key IN ('cloud_user_id','cloud_organization_id','cloud_local_user_id')");
 const paired=Object.fromEntries(bindings.map((r:any)=>[r.key,String(r.value)]));
 if(!local||paired.cloud_local_user_id!==String(local.id)||paired.cloud_user_id!==session.user.id||paired.cloud_organization_id!==membership.organization_id)throw new Error("The connected cloud identity is not paired with the currently signed-in local Elitext user and organisation.");
 const rows=await pendingSyncEvents();
 if(!rows.length)return {uploaded:0,skipped:false};
 const token=await accessToken();
 const events:any[]=[];
 for(const row of rows){
  try{
   if(row.entity_type!=="client_interaction")throw new Error("Unsupported sync event type: "+row.entity_type);
   events.push({event_id:row.event_id,organization_id:membership.organization_id,actor_id:session!.user.id,event_type:"client_interaction.created",entity_key:String(row.entity_id),payload:JSON.parse(row.payload_json)});
  }catch(e){await recordSyncEventFailure(row.event_id,String((e as Error).message||e))}
 }
 if(!events.length)return {uploaded:0,skipped:false};
 try{
  await api("/rest/v1/elitext_sync_events?on_conflict=event_id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify(events)},token);
  for(const event of events)await markSyncEventSynced(event.event_id);
  return {uploaded:events.length,skipped:false};
 }catch(e){
  for(const event of events)await recordSyncEventFailure(event.event_id,String((e as Error).message||e));
  throw e;
 }
}


let pendingCloudEventsInFlight:Promise<{uploaded:number;skipped:boolean}>|null=null;
/** Coalesce timer, reconnect and local-change event uploads into one in-flight batch. */
export async function syncPendingCloudEvents(){
 if(pendingCloudEventsInFlight)return pendingCloudEventsInFlight;
 const run=syncPendingCloudEventsUnlocked();
 pendingCloudEventsInFlight=run;
 try{return await run}finally{if(pendingCloudEventsInFlight===run)pendingCloudEventsInFlight=null}
}

export type SharedDesktopSyncResult={orderInstructionsUploaded:number;orderInstructionsDownloaded:number;conflicts:number;pendingQueued:number;errors:{entity:string;localId:string;message:string}[]};

/**
 * First V14 shared-record adapter: order instructions are synchronised independently
 * from order headers. RLS decides whether this signed-in member may read/write each
 * order. A stale version or simultaneous edit is preserved as a conflict.
 */
async function syncSharedDesktopRecordsUnlocked(limit=100):Promise<SharedDesktopSyncResult>{
 const result:SharedDesktopSyncResult={orderInstructionsUploaded:0,orderInstructionsDownloaded:0,conflicts:0,pendingQueued:0,errors:[]};
 if(!cloudConnected()||!session||!membership)return result;
 if(!Number.isSafeInteger(limit)||limit<1||limit>250)throw new Error("Shared desktop sync batch size must be between 1 and 250.");
 const local=me();
 const bindings=await q("SELECT key,value FROM sync_metadata WHERE key IN ('cloud_user_id','cloud_organization_id','cloud_local_user_id')");
 const paired=Object.fromEntries(bindings.map((row:any)=>[row.key,String(row.value)]));
 if(!local||paired.cloud_local_user_id!==String(local.id)||paired.cloud_user_id!==session.user.id||paired.cloud_organization_id!==membership.organization_id)
  throw new Error("The connected cloud identity is not paired with the currently signed-in local Elitext user and organisation.");
 const device=await cloudDeviceId(),token=await accessToken(),org=membership.organization_id;
 await xs("UPDATE sync_shared_outbox SET organization_id=?,device_id=? WHERE organization_id IS NULL AND device_id IS NULL",[org,device]);
 const fingerprint=async(value:string)=>operationalFingerprint({instructions:value});
 const markConflict=async(localKey:string,message:string)=>{
  await xs("UPDATE sync_shared_record_map SET sync_state='conflict',last_error=?,updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND local_key=?",[message.slice(0,500),org,device,localKey]);
  await xs("UPDATE sync_shared_outbox SET status='conflict',last_error=? WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND local_key=? AND status='pending'",[message.slice(0,500),membership!.organization_id,await cloudDeviceId(),localKey]);
  result.conflicts++;
 };
 const saveMap=async(localKey:string,cloudId:string,version:number,hash:string)=>{
  await xs("INSERT INTO sync_shared_record_map(organization_id,device_id,entity_type,local_key,cloud_id,base_remote_version,last_synced_fingerprint,sync_state,last_error) VALUES(?,?, 'order_instruction',?,?,?,?, 'synced',NULL) ON CONFLICT(organization_id,device_id,entity_type,local_key) DO UPDATE SET cloud_id=excluded.cloud_id,base_remote_version=excluded.base_remote_version,last_synced_fingerprint=excluded.last_synced_fingerprint,sync_state='synced',last_error=NULL,updated_at=CURRENT_TIMESTAMP",
   [org,device,localKey,cloudId,version,hash]);
 };
 const pending=await q("SELECT id,event_id,local_key,payload_json FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) ORDER BY id LIMIT ?",[org,device,limit]);
 for(const event of pending){
  const localKey=String(event.local_key);
  try{
   const payload=JSON.parse(String(event.payload_json||"{}"));
   const localOrderId=Number(payload.order_id);
   if(!Number.isSafeInteger(localOrderId)||localOrderId<1||typeof payload.instructions!=="string")throw new Error("The queued order-instruction snapshot is invalid.");
   const orderMap=await localCloudRecordMap("order",localOrderId);
   if(!orderMap||orderMap.sync_state!=="synced")throw new Error("The parent order must be synchronised before its instructions.");
   const mapped=await q("SELECT * FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND local_key=?",[org,device,localKey]);
   const remoteRows=await api("/rest/v1/elitext_order_instructions?select=organization_id,order_id,instructions,version,updated_at&organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id),{method:"GET"},token) as any[];
   if(!Array.isArray(remoteRows)||remoteRows.length>1)throw new Error("The cloud order-instruction response is invalid.");
   let remote=remoteRows[0]||null;
   if(!mapped.length){
    if(remote){
     if(String(remote.instructions||"")!==payload.instructions){await markConflict(localKey,"A cloud instruction already exists without a local sync baseline. Neither copy was overwritten.");continue;}
     await saveMap(localKey,orderMap.cloud_id,Number(remote.version),await fingerprint(String(remote.instructions||"")));
    }else{
     await api("/rest/v1/elitext_order_instructions?on_conflict=organization_id,order_id",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,order_id:orderMap.cloud_id,instructions:payload.instructions,updated_by:session.user.id})},token);
     const confirmed=await api("/rest/v1/elitext_order_instructions?select=organization_id,order_id,instructions,version&organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id),{method:"GET"},token) as any[];
     if(!Array.isArray(confirmed)||confirmed.length!==1||String(confirmed[0].instructions||"")!==payload.instructions)throw new Error("The first instruction upload could not be confirmed.");
     remote=confirmed[0];await saveMap(localKey,orderMap.cloud_id,Number(remote.version),await fingerprint(payload.instructions));
     result.orderInstructionsUploaded++;
    }
   }else{
    const base=Number(mapped[0].base_remote_version);
    if(mapped[0].sync_state==="conflict")throw new Error("This instruction record is already marked as a conflict.");
    if(!remote)throw new Error("The cloud instruction was removed. Local instructions were preserved for manual review.");
    if(Number(remote.version)!==base){await markConflict(localKey,"The cloud instructions changed after this device last synchronised. The local version was preserved.");continue;}
    if(String(remote.instructions||"")!==payload.instructions){
     await api("/rest/v1/elitext_order_instructions?organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id)+"&version=eq."+base,{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({instructions:payload.instructions,updated_by:session.user.id})},token);
     const confirmed=await api("/rest/v1/elitext_order_instructions?select=instructions,version&organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id),{method:"GET"},token) as any[];
     if(!Array.isArray(confirmed)||confirmed.length!==1||Number(confirmed[0].version)!==base+1||String(confirmed[0].instructions||"")!==payload.instructions){
      await markConflict(localKey,"The cloud instruction update did not reach the expected version. The local copy was preserved.");continue;
     }
     remote=confirmed[0];result.orderInstructionsUploaded++;
    }
    await saveMap(localKey,orderMap.cloud_id,Number(remote.version),await fingerprint(String(remote.instructions||"")));
   }
   await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE id=? AND status='pending'",[event.id]);
  }catch(error){
   const message=String((error as Error)?.message||error).slice(0,500);
   await xs("UPDATE sync_shared_outbox SET attempt_count=attempt_count+1,last_error=?,next_attempt_at=datetime('now','+' || min(3600,30 * (1 << min(attempt_count,7))) || ' seconds') WHERE id=? AND status='pending'",[message,event.id]);
   result.errors.push({entity:"order_instruction",localId:localKey,message});
  }
 }
 // Pull web-originated instruction changes only when there is no pending local edit
 // and the local copy still matches its last acknowledged fingerprint.
 const remoteRows:any[]=[];
 for(let offset=0;;offset+=limit){
  const page=await apiPaged("/rest/v1/elitext_order_instructions?select=order_id,instructions,version,updated_at&organization_id=eq."+encodeURIComponent(org)+"&order=updated_at.asc&limit="+limit+"&offset="+offset,limit,token,"order_id") as any[];
  if(!Array.isArray(page))throw new Error("The cloud returned an invalid order-instruction list.");
  remoteRows.push(...page);if(page.length<limit)break;
 }
 for(const remote of remoteRows){
  try{
   const mapping=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='order' AND cloud_id=? AND sync_state='synced'",[org,device,remote.order_id]);
   if(!mapping.length)continue;
   const localOrderId=Number(mapping[0].local_id),localKey=String(localOrderId);
   const localRows=await q("SELECT instructions FROM orders WHERE id=?",[localOrderId]);
   if(!localRows.length)continue;
   const localValue=String(localRows[0].instructions||""),remoteValue=String(remote.instructions||"");
   const sharedMap=await q("SELECT * FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND local_key=?",[org,device,localKey]);
   const pendingLocal=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND local_key=? AND status='pending' LIMIT 1",[org,device,localKey]);
   if(!sharedMap.length){
    if(localValue&&localValue!==remoteValue){await markConflict(localKey,"Local and cloud instructions both exist but have no shared baseline. Neither copy was overwritten.");continue;}
    await xs("INSERT INTO sync_shared_record_map(organization_id,device_id,entity_type,local_key,cloud_id,base_remote_version,last_synced_fingerprint,sync_state) VALUES(?,?, 'order_instruction',?,?,?,?, 'synced')",[org,device,localKey,remote.order_id,Number(remote.version),await fingerprint(remoteValue)]);
    if(localValue!==remoteValue){
     await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_sync_apply','1') ON CONFLICT(key) DO UPDATE SET value='1'");
     try{await xs("UPDATE orders SET instructions=? WHERE id=?",[remoteValue,localOrderId])}finally{await xs("UPDATE sync_metadata SET value='0' WHERE key='cloud_sync_apply'")}
     result.orderInstructionsDownloaded++;
    }
   }else if(sharedMap[0].sync_state==="conflict")continue;
   else if(Number(remote.version)>Number(sharedMap[0].base_remote_version)){
    const localUnchanged=await fingerprint(localValue)===String(sharedMap[0].last_synced_fingerprint);
    if(pendingLocal.length||!localUnchanged){await markConflict(localKey,"Local and cloud instruction copies changed independently. Neither copy was overwritten.");continue;}
    await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_sync_apply','1') ON CONFLICT(key) DO UPDATE SET value='1'");
    try{await xs("UPDATE orders SET instructions=? WHERE id=?",[remoteValue,localOrderId])}finally{await xs("UPDATE sync_metadata SET value='0' WHERE key='cloud_sync_apply'")}
    await saveMap(localKey,String(remote.order_id),Number(remote.version),await fingerprint(remoteValue));
    result.orderInstructionsDownloaded++;
   }
  }catch(error){result.errors.push({entity:"order_instruction",localId:String(remote.order_id),message:String((error as Error)?.message||error).slice(0,500)});}
 }
 let adaptersSucceeded=true;
 const runAdapter=async(name:string,work:()=>Promise<void>)=>{try{await work();}catch(error){adaptersSucceeded=false;result.errors.push({entity:name,localId:"",message:String((error as Error)?.message||error).slice(0,500)});}};
 await runAdapter("employee",()=>syncHrEmployees(token,limit,result));
 await runAdapter("leave_request",()=>syncHrLeaveAndCompensation(token,limit,result));
 await runAdapter("employee_payroll_profile",()=>syncSensitiveEmployeeProfiles(token,limit,result));
 await runAdapter("supplier_expense",()=>syncFinanceSuppliersAndExpenses(token,limit,result));
 await runAdapter("invoice_payment",()=>syncInvoicesPaymentsAndAdjustments(token,limit,result));
 await runAdapter("accounting_master",()=>syncAccountingMasterData(token,limit,result));
 await runAdapter("journal_entry",()=>syncAccountingJournals(token,limit,result));
 await runAdapter("bank_reconciliation",()=>syncBankReconciliations(token,limit,result));
 await runAdapter("payroll_parameter",()=>syncPayrollParameters(token,limit,result));
 await runAdapter("payroll_run",()=>syncPayrollRuns(token,limit,result));
 await runAdapter("production_tasks",()=>syncProductionTaskRecords(token,limit,result));
 await runAdapter("writer_rates_earnings",()=>syncWriterRatesAndEarnings(token,limit,result));
 await runAdapter("owner_records",()=>syncOwnerRecords(token,limit,result));
 if(adaptersSucceeded){
  const canHr=await cloudPermission("hr.manage",token),canFinance=await cloudPermission("finance.manage",token),canAccounting=await cloudPermission("accounting.manage",token),canPost=await cloudPermission("accounting.post",token),canPayroll=await cloudPermission("payroll.prepare",token),canPayrollConfig=await cloudPermission("payroll.config",token),canPayrollApprove=await cloudPermission("payroll.approve",token),canPayrollApproveL1=await cloudPermission("payroll.approve_l1",token),canPayrollPay=await cloudPermission("payroll.pay",token),canSelfLeave=allowed("self.service")&&membership!.role==="employee";
  const ack=async(types:string[],permitted:boolean)=>{if(permitted)await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND status='pending' AND last_error IS NULL AND next_attempt_at IS NULL AND entity_type IN("+types.map(()=>"?").join(",")+") AND EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type=sync_shared_outbox.entity_type AND m.local_key=sync_shared_outbox.local_key AND m.sync_state='synced')",[org,device,...types,org,device]);};
  await ack(["employee"],canHr&&allowed("hr.edit"));
  await ack(["leave_request"],(canHr&&(allowed("hr.edit")||allowed("hr.approve")))||canSelfLeave);
  await ack(["employee_compensation"],canPayroll);
  await ack(["supplier"],canFinance&&allowed("suppliers.edit"));
  const canSubmitExpenses=canFinance&&allowed("expenses.submit"),canApproveExpenses=canFinance&&(allowed("expenses.approve")||allowed("expenses.approve_final")),canPayExpenses=canFinance&&allowed("expenses.pay");
  await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND status='pending' AND last_error IS NULL AND next_attempt_at IS NULL AND entity_type='expense' AND EXISTS(SELECT 1 FROM expenses e WHERE CAST(e.id AS TEXT)=sync_shared_outbox.local_key AND ((e.status='Paid' AND ?=1) OR (e.status='Cancelled' AND (?=1 OR ?=1)) OR (e.status IN('Approved','Rejected') AND ?=1) OR (e.status NOT IN('Paid','Cancelled','Approved','Rejected') AND ?=1))) AND EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='expense' AND m.local_key=sync_shared_outbox.local_key AND m.sync_state='synced')",[org,device,canPayExpenses?1:0,canApproveExpenses?1:0,canPayExpenses?1:0,canApproveExpenses?1:0,canSubmitExpenses?1:0,org,device]);
  await ack(["invoice","invoice_line","credit_note","credit_note_line"],canFinance&&allowed("invoices.edit"));
  await ack(["payment","refund"],canFinance&&allowed("payments.edit"));
  await ack(["account","exchange_rate","bank_reconciliation","bank_statement_line"],canAccounting);
  await ack(["journal_entry"],canPost);
  if(canPost)await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND status='pending' AND last_error IS NULL AND next_attempt_at IS NULL AND entity_type='journal_line' AND EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='journal_entry' AND m.local_key=sync_shared_outbox.parent_local_key AND m.sync_state='synced')",[org,device,org,device]);
  if(canPayrollConfig)await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND status='pending' AND last_error IS NULL AND next_attempt_at IS NULL AND entity_type='payroll_parameter' AND EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='payroll_parameter' AND sync_shared_outbox.local_key LIKE m.local_key || ':%' AND m.sync_state='synced')",[org,device,org,device]);
  if(canPayroll||canPayrollApprove||canPayrollApproveL1)await ack(["payroll_run"],true);
  if(canPayroll)await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND status='pending' AND last_error IS NULL AND next_attempt_at IS NULL AND entity_type='payslip' AND EXISTS(SELECT 1 FROM payslips p WHERE CAST(p.id AS TEXT)=sync_shared_outbox.local_key AND p.status<>'Paid') AND EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='payslip' AND m.local_key=sync_shared_outbox.local_key AND m.sync_state='synced')",[org,device,org,device]);
  if(canPayrollPay)await ack(["payslip"],true);
  if(canPayroll)await ack(["employee_payroll_profile"],true);
 }
 result.pendingQueued=Number((await q("SELECT COUNT(*) AS n FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND status='pending' AND entity_type<>'order_instruction'",[org,device]))[0]?.n||0);
 return result;
}


let sharedDesktopSyncInFlight:Promise<SharedDesktopSyncResult>|null=null;
/** Prevent timer, reconnect and manual refresh events from running overlapping sync cycles. */
export async function syncSharedDesktopRecords(limit=100):Promise<SharedDesktopSyncResult>{
 if(sharedDesktopSyncInFlight)return sharedDesktopSyncInFlight;
 const run=syncSharedDesktopRecordsUnlocked(limit);
 sharedDesktopSyncInFlight=run;
 try{return await run}finally{if(sharedDesktopSyncInFlight===run)sharedDesktopSyncInFlight=null}
}

type SharedDomainMap={cloud_id:string;base_remote_version:number;last_synced_fingerprint:string;sync_state:string};
const sharedDomainFingerprint=(value:Record<string,unknown>)=>operationalFingerprint(value);
async function sharedDomainMap(entity:string,localKey:string):Promise<SharedDomainMap|null>{
 const rows=await q("SELECT cloud_id,base_remote_version,last_synced_fingerprint,sync_state FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=?",[membership!.organization_id,await cloudDeviceId(),entity,localKey]);
 return rows[0]||null;
}
async function saveSharedDomainMap(entity:string,localKey:string,cloudId:string,version:number,fingerprint:string){
 await xs("INSERT INTO sync_shared_record_map(organization_id,device_id,entity_type,local_key,cloud_id,base_remote_version,last_synced_fingerprint,sync_state,last_error) VALUES(?,?,?,?,?,?,?,'synced',NULL) ON CONFLICT(organization_id,device_id,entity_type,local_key) DO UPDATE SET cloud_id=excluded.cloud_id,base_remote_version=excluded.base_remote_version,last_synced_fingerprint=excluded.last_synced_fingerprint,sync_state='synced',last_error=NULL,updated_at=CURRENT_TIMESTAMP",[membership!.organization_id,await cloudDeviceId(),entity,localKey,cloudId,version,fingerprint]);
}
async function sharedDomainConflict(entity:string,localKey:string,message:string){
 const org=membership!.organization_id,device=await cloudDeviceId(),detail=message.slice(0,500);
 await xs("UPDATE sync_shared_record_map SET sync_state='conflict',last_error=?,updated_at=CURRENT_TIMESTAMP WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=?",[detail,org,device,entity,localKey]);
 const predicate=entity==="payroll_parameter"?"local_key LIKE ?":"local_key=?",value=entity==="payroll_parameter"?localKey+":%":localKey;
 await xs("UPDATE sync_shared_outbox SET status='conflict',last_error=? WHERE organization_id=? AND device_id=? AND entity_type=? AND "+predicate+" AND status='pending'",[detail,org,device,entity,value]);
 const existing=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND status='conflict' LIMIT 1",[org,device,entity,localKey]);
 if(!existing.length)await xs("INSERT INTO sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,operation,payload_json,status,last_error) VALUES(?,?,?,?,?,'upsert',?,'conflict',?)",[org,device,"conflict-"+entity+"-"+localKey+"-"+Date.now(),entity,localKey,JSON.stringify({message:detail}),detail]);
}
async function sharedDomainFailure(entity:string,localKey:string,error:unknown){
 const message=String((error as Error)?.message||error).slice(0,500),org=membership!.organization_id,device=await cloudDeviceId();
 const predicate=entity==="payroll_parameter"?"local_key LIKE ?":"local_key=?";
 const value=entity==="payroll_parameter"?localKey+":%":localKey;
 await xs("UPDATE sync_shared_outbox SET attempt_count=attempt_count+1,last_error=?,next_attempt_at=datetime('now','+'||CASE WHEN attempt_count>=7 THEN 3600 ELSE 30*(1 << attempt_count) END||' seconds') WHERE organization_id=? AND device_id=? AND entity_type=? AND "+predicate+" AND status='pending'",[message,org,device,entity,value]);
}
async function sharedDomainDue(entity:string,localKey:string):Promise<boolean>{
 const org=membership!.organization_id,device=await cloudDeviceId(),predicate=entity==="payroll_parameter"?"local_key LIKE ?":"local_key=?",value=entity==="payroll_parameter"?localKey+":%":localKey;
 const conflict=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type=? AND "+predicate+" AND status='conflict' LIMIT 1",[org,device,entity,value]);
 if(conflict.length)return false;
 const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type=? AND "+predicate+" AND status='pending' LIMIT 1",[org,device,entity,value]);
 if(!pending.length)return true;
 const due=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type=? AND "+predicate+" AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) LIMIT 1",[org,device,entity,value]);
 if(!due.length)return false;
 await xs("UPDATE sync_shared_outbox SET last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND "+predicate+" AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP)",[org,device,entity,value]);
 return true;
}

async function sharedApplyLocal(work:()=>Promise<unknown>){
 const previous=await q("SELECT value FROM sync_metadata WHERE key='cloud_sync_apply'"),previousValue=String(previous[0]?.value||"0");
 await xs("SAVEPOINT shared_cloud_apply");
 try{
  await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_sync_apply','1') ON CONFLICT(key) DO UPDATE SET value='1'");
  await work();
  await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_sync_apply',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[previousValue]);
  await xs("RELEASE SAVEPOINT shared_cloud_apply");
 }catch(error){
  await xs("ROLLBACK TO SAVEPOINT shared_cloud_apply").catch(()=>{});
  await xs("RELEASE SAVEPOINT shared_cloud_apply").catch(()=>{});
  throw error;
 }
}
async function cloudPermission(permission:string,token:string):Promise<boolean>{
 if(!session||!membership)return false;
 const localGate:Record<string,string[]>={
  "accounting.manage":["accounting.manage"],"accounting.post":["accounting.post"],"accounting.view":["accounting.view"],
  "hr.manage":["hr.edit","hr.approve"],"hr.view":["hr.view"],
  "payroll.prepare":["payroll.prepare"],"payroll.view":["payroll.view"],"payroll.approve":["payroll.approve"],"payroll.approve_l1":["payroll.approve_l1"],"payroll.pay":["payroll.pay"],"payroll.config":["payroll.prepare"],
  "finance.manage":["invoices.edit","payments.edit","suppliers.edit","expenses.submit","expenses.approve","accounting.manage"],
  "finance.view":["invoices.view","payments.view","expenses.view","suppliers.view","accounting.view"],
  "writers.view":["writers.view"],"writers.manage":["writers.edit"],"writers.rates":["writers.rates"],"tasks.view_all":["tasks.manage"],"tasks.manage":["tasks.manage"],
  "writer_earnings.view":["earnings.view"],"writer_earnings.manage":["earnings.approve"],"writer_earnings.approve":["earnings.approve"],"writer_earnings.pay":["earnings.pay"],"orders.assign":["orders.assign"],"orders.update_stage":["orders.status"]
 };
 const required=localGate[permission];
 if(required&&!required.some(p=>allowed(p)))return false;
 if(!required&&!allowed(permission))return false;
 if(["owner","admin"].includes(membership.role))return true;
 try{
  const rows=await api("/rest/v1/elitext_member_permissions?select=permission,allowed&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&user_id=eq."+encodeURIComponent(session.user.id)+"&permission=eq."+encodeURIComponent(permission),{method:"GET"},token) as any[];
  return Array.isArray(rows)&&rows.some(row=>row.permission===permission&&row.allowed===true);
 }catch{return false;}
}
async function syncHrEmployees(token:string,limit:number,result:SharedDesktopSyncResult){
 const canManage=await cloudPermission("hr.manage",token)&&allowed("hr.edit"),canPayroll=await cloudPermission("payroll.prepare",token),canPayrollApprove=await cloudPermission("payroll.approve",token),canPayrollApproveL1=await cloudPermission("payroll.approve_l1",token),canView=await cloudPermission("hr.view",token),canSelf=allowed("self.service")&&membership!.role==="employee";
 if(!canManage&&!canPayroll&&!canPayrollApprove&&!canPayrollApproveL1&&!canView&&!canSelf)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 if(canManage){
 const localRows=await q("SELECT * FROM employees ORDER BY id LIMIT ?",[limit]);
 for(const row of localRows){
  const key=String(row.id);if(!await sharedDomainDue("employee",key))continue;
  const map=await sharedDomainMap("employee",key);
  const localValue={employee_number:String(row.emp_no),full_name:String(row.full_name),work_email:row.email||null,phone:row.phone||null,job_title:row.job_title||null,department:row.department||null,start_date:String(row.start_date),employment_type:String(row.emp_type||"Permanent"),status:String(row.status||"Active"),end_date:row.end_date||null,notes:row.notes||null};
  const hash=await sharedDomainFingerprint(localValue);
  try{
   if(!map){
    const existing=await api("/rest/v1/elitext_hr_employees?select=id,employee_number,full_name,work_email,phone,job_title,department,start_date,employment_type,status,end_date,notes,version&organization_id=eq."+encodeURIComponent(org)+"&employee_number=eq."+encodeURIComponent(String(row.emp_no)),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The cloud employee lookup is invalid.");
    if(existing.length){
     const e=existing[0],existingValue={employee_number:String(e.employee_number),full_name:String(e.full_name),work_email:e.work_email||null,phone:e.phone||null,job_title:e.job_title||null,department:e.department||null,start_date:String(e.start_date),employment_type:String(e.employment_type),status:String(e.status),end_date:e.end_date||null,notes:e.notes||null};
     const existingHash=await sharedDomainFingerprint(existingValue);
     await saveSharedDomainMap("employee",key,String(e.id),Number(e.version),existingHash);
     if(existingHash!==hash){await sharedDomainConflict("employee",key,"An employee with this employee number already exists in the cloud with different details. Both copies were preserved.");result.conflicts++;}
     continue;
    }
    const remote=await api("/rest/v1/elitext_hr_employees?select=id,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...localValue,created_by:session!.user.id,updated_by:session!.user.id})},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud did not confirm the employee record.");
    await saveSharedDomainMap("employee",key,String(remote[0].id),Number(remote[0].version),hash);
   }else if(map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_hr_employees?select=id,employee_number,full_name,work_email,phone,job_title,department,start_date,employment_type,status,end_date,notes,version&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud employee record is missing or inaccessible.");
    const r=remote[0],remoteValue={employee_number:String(r.employee_number),full_name:String(r.full_name),work_email:r.work_email||null,phone:r.phone||null,job_title:r.job_title||null,department:r.department||null,start_date:String(r.start_date),employment_type:String(r.employment_type),status:String(r.status),end_date:r.end_date||null,notes:r.notes||null};
    const remoteHash=await sharedDomainFingerprint(remoteValue);
    if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("employee",key,"The local and cloud employee records changed independently. Both copies were preserved.");result.conflicts++;continue;}
    if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
     await sharedApplyLocal(()=>xs("UPDATE employees SET emp_no=?,full_name=?,email=?,phone=?,job_title=?,department=?,start_date=?,emp_type=?,status=?,end_date=?,notes=? WHERE id=?",[r.employee_number,r.full_name,r.work_email,r.phone,r.job_title,r.department,r.start_date,r.employment_type,r.status,r.end_date,r.notes,Number(row.id)]));
     await saveSharedDomainMap("employee",key,map.cloud_id,Number(r.version),remoteHash);
    }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
     const patched=await api("/rest/v1/elitext_hr_employees?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...localValue,updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(patched)||patched.length!==1){await sharedDomainConflict("employee",key,"The employee changed in the cloud during the update. Refresh and resolve the conflict.");result.conflicts++;continue;}
     await saveSharedDomainMap("employee",key,map.cloud_id,Number(patched[0].version),hash);
    }
   }
  }catch(error){await sharedDomainFailure("employee",key,error);result.errors.push({entity:"employee",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 const remoteRows=await apiPaged("/rest/v1/elitext_hr_employees?select=id,employee_number,full_name,work_email,phone,job_title,department,start_date,employment_type,status,end_date,notes,version,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=created_at.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteRows))throw new Error("The cloud employee list is invalid.");
 for(const r of remoteRows){
  const maps=await q("SELECT local_key,base_remote_version,last_synced_fingerprint,sync_state FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=?",[org,device,r.id]);
  const value={employee_number:String(r.employee_number),full_name:String(r.full_name),work_email:r.work_email||null,phone:r.phone||null,job_title:r.job_title||null,department:r.department||null,start_date:String(r.start_date),employment_type:String(r.employment_type),status:String(r.status),end_date:r.end_date||null,notes:r.notes||null};
  if(maps.length){
   const localId=String(maps[0].local_key),map=await sharedDomainMap("employee",localId);if(!map||map.sync_state==="conflict")continue;
   const localRows=await q("SELECT * FROM employees WHERE id=?",[Number(localId)]);if(!localRows.length){result.errors.push({entity:"employee",localId,message:"The mapped local employee no longer exists; the cloud record was not duplicated."});continue;}
   const local=localRows[0],localValue={employee_number:String(local.emp_no),full_name:String(local.full_name),work_email:local.email||null,phone:local.phone||null,job_title:local.job_title||null,department:local.department||null,start_date:String(local.start_date),employment_type:String(local.emp_type||"Permanent"),status:String(local.status||"Active"),end_date:local.end_date||null,notes:local.notes||null};
   const localHash=await sharedDomainFingerprint(localValue),remoteHash=await sharedDomainFingerprint(value);
   if(localHash===remoteHash){await saveSharedDomainMap("employee",localId,String(r.id),Number(r.version),remoteHash);continue;}
   if(localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
    await sharedApplyLocal(()=>xs("UPDATE employees SET emp_no=?,full_name=?,email=?,phone=?,job_title=?,department=?,start_date=?,emp_type=?,status=?,end_date=?,notes=? WHERE id=?",[r.employee_number,r.full_name,r.work_email,r.phone,r.job_title,r.department,r.start_date,r.employment_type,r.status,r.end_date,r.notes,Number(localId)]));
    await saveSharedDomainMap("employee",localId,String(r.id),Number(r.version),remoteHash);continue;
   }
   if(localHash!==map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
    await sharedDomainConflict("employee",localId,"Local and cloud employee details changed independently. Both copies were preserved.");result.conflicts++;continue;
   }
   result.errors.push({entity:"employee",localId,message:"Local employee details changed but this account does not have hr.edit permission to publish them."});
   continue;
  }
  const duplicate=await q("SELECT * FROM employees WHERE emp_no=? OR (full_name=? AND start_date=?) OR (email IS NOT NULL AND lower(email)=lower(?))",[r.employee_number,r.full_name,r.start_date,r.work_email||""]);
  if(duplicate.length){
   const local=duplicate[0],localValue={employee_number:String(local.emp_no),full_name:String(local.full_name),work_email:local.email||null,phone:local.phone||null,job_title:local.job_title||null,department:local.department||null,start_date:String(local.start_date),employment_type:String(local.emp_type||"Permanent"),status:String(local.status||"Active"),end_date:local.end_date||null,notes:local.notes||null};
   if(String(local.email||"").toLowerCase()===String(r.work_email||"").toLowerCase()&&await sharedDomainFingerprint(localValue)===await sharedDomainFingerprint(value)){
    await saveSharedDomainMap("employee",String(local.id),String(r.id),Number(r.version),await sharedDomainFingerprint(value));continue;
   }
   await sharedDomainConflict("employee",String(local.id),"A matching local employee exists without a cloud mapping and its details differ. Manual identity review is required.");result.conflicts++;continue;
  }
  await sharedApplyLocal(async()=>{await xs("INSERT INTO employees(emp_no,full_name,email,phone,job_title,department,emp_type,start_date,end_date,status,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)",[value.employee_number,value.full_name,value.work_email,value.phone,value.job_title,value.department,value.employment_type,value.start_date,value.end_date,value.status,value.notes]);});
  const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");
  if(!localId)throw new Error("The downloaded employee could not be mapped to a local record.");
  await saveSharedDomainMap("employee",localId,String(r.id),Number(r.version),await sharedDomainFingerprint(value));
 }
}
async function syncHrLeaveAndCompensation(token:string,limit:number,result:SharedDesktopSyncResult){
 const org=membership!.organization_id;
 const employeeMap=async(localId:number)=>sharedDomainMap("employee",String(localId));
 const canManageHr=await cloudPermission("hr.manage",token)&&(allowed("hr.edit")||allowed("hr.approve")),canApproveLeave=await cloudPermission("hr.manage",token)&&allowed("hr.approve"),canViewHr=await cloudPermission("hr.view",token),canPayrollPrepare=await cloudPermission("payroll.prepare",token),canSelfRequest=allowed("self.service")&&membership!.role==="employee";
 if(canManageHr||canSelfRequest){
  const rows=canManageHr?await q("SELECT * FROM leave_requests ORDER BY id LIMIT ?",[limit]):await q("SELECT * FROM leave_requests WHERE requested_by=? ORDER BY id LIMIT ?",[me().username,limit]);
  for(const row of rows){
   const key=String(row.id);if(!await sharedDomainDue("leave_request",key))continue;
   if(String(row.status||"Pending")!=="Pending"&&!canApproveLeave){result.errors.push({entity:"leave_request",localId:String(row.id),message:"Leave decisions require the local hr.approve permission; this record was not pushed."});continue;}
   const map=await sharedDomainMap("leave_request",key);
   try{
    const employee=await employeeMap(Number(row.employee_id));if(!employee)throw new Error("Synchronise the employee before the leave request.");
    const value={employee_id:employee.cloud_id,leave_type:String(row.type),from_date:String(row.from_date),to_date:String(row.to_date),reason:String(row.reason||"Leave request"),status:String(row.status||"Pending"),decision_note:row.decision_note||null};
    const hash=await sharedDomainFingerprint(value);
    if(!map){
     const requester=String(row.requested_by||"");
     const requesterUser=requester?await q("SELECT email FROM users WHERE username=?",[requester]):[];
     if(!requester||requester!==me().username||String(requesterUser[0]?.email||"").toLowerCase()!==String(session!.user.email||"").toLowerCase())throw new Error("The original leave requester is not the currently authenticated cloud user. Sign in as the requester before uploading this leave request.");
     const remoteValue={...value,status:"Pending"};
     const existing=await api("/rest/v1/elitext_hr_leave_requests?select=id,version,employee_id,leave_type,from_date,to_date,reason,status,decision_note&organization_id=eq."+encodeURIComponent(org)+"&employee_id=eq."+encodeURIComponent(employee.cloud_id)+"&requested_by=eq."+encodeURIComponent(session!.user.id)+"&from_date=eq."+encodeURIComponent(value.from_date)+"&to_date=eq."+encodeURIComponent(value.to_date),{method:"GET"},token) as any[];
     if(!Array.isArray(existing)||existing.length>1)throw new Error("The cloud has an ambiguous leave-request identity for this employee and date range.");
     let remoteId:string,remoteVersion:number;
     if(existing.length){
      const remoteHash=await sharedDomainFingerprint({employee_id:String(existing[0].employee_id),leave_type:String(existing[0].leave_type),from_date:String(existing[0].from_date),to_date:String(existing[0].to_date),reason:String(existing[0].reason),status:String(existing[0].status),decision_note:existing[0].decision_note||null});
      if(remoteHash!==await sharedDomainFingerprint(remoteValue)){await sharedDomainConflict("leave_request",key,"A cloud leave request already exists for this employee and date range with different details or a decision. Manual review is required.");result.conflicts++;continue;}
      remoteId=String(existing[0].id);remoteVersion=Number(existing[0].version);
     }else{
      const created=await api("/rest/v1/elitext_hr_leave_requests?select=id,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...remoteValue,requested_by:session!.user.id,decided_by:null})},token) as any[];
      if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the leave request.");
      remoteId=String(created[0].id);remoteVersion=Number(created[0].version);
     }
     const remoteHash=await sharedDomainFingerprint(remoteValue);
     await saveSharedDomainMap("leave_request",key,remoteId,remoteVersion,remoteHash);
     if(value.status!=="Pending"){await sharedDomainConflict("leave_request",key,"The desktop request already has a local decision. It was uploaded as Pending so an authorised cloud approver can record the decision without impersonation.");result.conflicts++;}
    }else if(map.sync_state!=="conflict"){
     const remote=await api("/rest/v1/elitext_hr_leave_requests?select=id,employee_id,leave_type,from_date,to_date,reason,status,decision_note,version&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
     if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud leave request is missing.");
     const r=remote[0],remoteValue={employee_id:String(r.employee_id),leave_type:String(r.leave_type),from_date:String(r.from_date),to_date:String(r.to_date),reason:String(r.reason),status:String(r.status),decision_note:r.decision_note||null},remoteHash=await sharedDomainFingerprint(remoteValue);
     if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("leave_request",key,"The leave request changed on both devices. Neither decision was overwritten.");result.conflicts++;continue;}
     if(remoteHash===hash&&hash!==map.last_synced_fingerprint){await saveSharedDomainMap("leave_request",key,map.cloud_id,Number(r.version),hash);continue;}
     if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
      const localEmployee=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=?",[org,await cloudDeviceId(),r.employee_id]);
      if(!localEmployee.length)throw new Error("The employee linked to this leave request is not downloaded.");
      await sharedApplyLocal(()=>xs("UPDATE leave_requests SET employee_id=?,type=?,from_date=?,to_date=?,reason=?,status=?,decision_note=?,decided_by=?,decided_at=? WHERE id=?",[Number(localEmployee[0].local_key),r.leave_type,r.from_date,r.to_date,r.reason,r.status,r.decision_note,r.status==="Pending"?null:session!.user.id,new Date().toISOString(),Number(row.id)]));
      await saveSharedDomainMap("leave_request",key,map.cloud_id,Number(r.version),remoteHash);
     }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
      const patched=await api("/rest/v1/elitext_hr_leave_requests?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,updated_by:session!.user.id})},token) as any[];
      if(!Array.isArray(patched)||patched.length!==1){await sharedDomainConflict("leave_request",key,"The leave request changed in the cloud during the update.");result.conflicts++;continue;}
      await saveSharedDomainMap("leave_request",key,map.cloud_id,Number(patched[0].version),hash);
     }
    }
   }catch(error){await sharedDomainFailure("leave_request",key,error);result.errors.push({entity:"leave_request",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
 if(await cloudPermission("payroll.prepare",token)){
  const rows=await q("SELECT * FROM employee_comp ORDER BY id LIMIT ?",[limit]);
  for(const row of rows){
   const key=String(row.id);if(!await sharedDomainDue("employee_compensation",key))continue;
   const map=await sharedDomainMap("employee_compensation",key);
   try{
    const employee=await employeeMap(Number(row.employee_id));if(!employee)throw new Error("Synchronise the employee before compensation history.");
    const value={employee_id:employee.cloud_id,effective_from:String(row.effective_from),basic_salary_cents:Number(row.basic_cents),regular_allowances_cents:Number(row.allowances_cents||0),note:row.note||null};
    const hash=await sharedDomainFingerprint(value);
    if(!map){
     const remote=await api("/rest/v1/elitext_payroll_compensation?select=id&on_conflict=organization_id,employee_id,effective_from",{method:"POST",headers:{"Prefer":"return=representation,resolution=ignore-duplicates"},body:JSON.stringify({organization_id:org,...value,created_by:session!.user.id})},token) as any[];
     if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud did not confirm the compensation record.");
     await saveSharedDomainMap("employee_compensation",key,String(remote[0].id),1,hash);
    }else if(map.sync_state!=="conflict"&&hash!==map.last_synced_fingerprint){
     await sharedDomainConflict("employee_compensation",key,"Compensation history is append-only. A locally changed historical entry requires a correction record, not an overwrite.");result.conflicts++;
    }
   }catch(error){await sharedDomainFailure("employee_compensation",key,error);result.errors.push({entity:"employee_compensation",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
  if(await cloudPermission("payroll.prepare",token)){
  const remoteRows=await apiPaged("/rest/v1/elitext_payroll_compensation?select=id,employee_id,effective_from,basic_salary_cents,regular_allowances_cents,note,created_by&organization_id=eq."+encodeURIComponent(org)+"&order=effective_from.asc&limit="+limit,limit,token) as any[];
  if(!Array.isArray(remoteRows))throw new Error("The cloud compensation history is invalid.");
  for(const remote of remoteRows){
   const existingMap=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee_compensation' AND cloud_id=?",[org,await cloudDeviceId(),remote.id]);
   if(existingMap.length)continue;
   const employee=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=? AND sync_state='synced'",[org,await cloudDeviceId(),remote.employee_id]);
   if(!employee.length)continue;
   const localEmployeeId=Number(employee[0].local_key),existing=await q("SELECT id,basic_cents,allowances_cents,note FROM employee_comp WHERE employee_id=? AND effective_from=?",[localEmployeeId,remote.effective_from]);
   const value={employee_id:String(remote.employee_id),effective_from:String(remote.effective_from),basic_salary_cents:Number(remote.basic_salary_cents),regular_allowances_cents:Number(remote.regular_allowances_cents||0),note:remote.note||null};
   const hash=await sharedDomainFingerprint(value);
   if(existing.length){
    const localValue={employee_id:String(remote.employee_id),effective_from:String(remote.effective_from),basic_salary_cents:Number(existing[0].basic_cents),regular_allowances_cents:Number(existing[0].allowances_cents||0),note:existing[0].note||null};
    if(await sharedDomainFingerprint(localValue)!==hash){result.errors.push({entity:"employee_compensation",localId:String(existing[0].id),message:"A different local compensation record exists for this employee and effective date. Manual review is required."});continue;}
    await saveSharedDomainMap("employee_compensation",String(existing[0].id),String(remote.id),1,hash);
   }else{
    await sharedApplyLocal(()=>xs("INSERT INTO employee_comp(employee_id,effective_from,basic_cents,allowances_cents,note,created_by) VALUES(?,?,?,?,?,?)",[localEmployeeId,value.effective_from,value.basic_salary_cents,value.regular_allowances_cents,value.note,remote.created_by||"cloud"]));
    const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");
    if(!localId)throw new Error("Downloaded compensation could not be mapped locally.");
    await saveSharedDomainMap("employee_compensation",localId,String(remote.id),1,hash);
   }
  }
 }
 if(canManageHr||canViewHr||canPayrollPrepare||canSelfRequest){
  const remoteLeaves=await apiPaged("/rest/v1/elitext_hr_leave_requests?select=id,employee_id,leave_type,from_date,to_date,reason,status,decision_note,version,requested_by,decided_by,decided_at,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=created_at.asc&limit="+limit,limit,token) as any[];
  if(!Array.isArray(remoteLeaves))throw new Error("The cloud leave-request list is invalid.");
  for(const remote of remoteLeaves){
   const mapped=await q("SELECT local_key,base_remote_version,last_synced_fingerprint,sync_state FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='leave_request' AND cloud_id=?",[org,await cloudDeviceId(),remote.id]);
   const employee=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=? AND sync_state='synced'",[org,await cloudDeviceId(),remote.employee_id]);
   if(!employee.length)continue;
   const localEmployeeId=Number(employee[0].local_key),value={employee_id:String(remote.employee_id),leave_type:String(remote.leave_type),from_date:String(remote.from_date),to_date:String(remote.to_date),reason:String(remote.reason),status:String(remote.status),decision_note:remote.decision_note||null},hash=await sharedDomainFingerprint(value);
   if(!mapped.length){
    const duplicate=await q("SELECT id FROM leave_requests WHERE employee_id=? AND from_date=? AND to_date=?",[localEmployeeId,remote.from_date,remote.to_date]);
    if(duplicate.length){result.errors.push({entity:"leave_request",localId:String(duplicate[0].id),message:"A local leave request matches this employee and date range but has no cloud mapping."});continue;}
    const holidays=await holidaySet(String(remote.from_date),String(remote.to_date)),days=workingDays(String(remote.from_date),String(remote.to_date),holidays);
    await sharedApplyLocal(()=>xs("INSERT INTO leave_requests(employee_id,type,from_date,to_date,days,status,reason,requested_by,decided_by,decided_at,decision_note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",[localEmployeeId,remote.leave_type,remote.from_date,remote.to_date,days,remote.status,remote.reason,remote.requested_by||null,remote.decided_by||null,remote.decided_at||null,remote.decision_note||null,remote.created_at]));
    const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");
    if(!localId)throw new Error("Downloaded leave request could not be mapped locally.");
    await saveSharedDomainMap("leave_request",localId,String(remote.id),Number(remote.version),hash);
   }else if(mapped[0].sync_state!=="conflict"&&Number(remote.version)>Number(mapped[0].base_remote_version)){
    const localId=Number(mapped[0].local_key),localRows=await q("SELECT * FROM leave_requests WHERE id=?",[localId]);
    if(!localRows.length)continue;
    const localEmployee=await employeeMap(Number(localRows[0].employee_id));
    const localValue={employee_id:localEmployee?.cloud_id||"",leave_type:String(localRows[0].type),from_date:String(localRows[0].from_date),to_date:String(localRows[0].to_date),reason:String(localRows[0].reason||""),status:String(localRows[0].status),decision_note:localRows[0].decision_note||null},localHash=await sharedDomainFingerprint(localValue);
    const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='leave_request' AND local_key=? AND status='pending' LIMIT 1",[org,await cloudDeviceId(),String(localId)]);
    if(localHash!==mapped[0].last_synced_fingerprint||pending.length){await sharedDomainConflict("leave_request",String(localId),"The local and cloud leave request changed independently. Neither decision was overwritten.");result.conflicts++;continue;}
    const holidays=await holidaySet(String(remote.from_date),String(remote.to_date)),days=workingDays(String(remote.from_date),String(remote.to_date),holidays);
    await sharedApplyLocal(()=>xs("UPDATE leave_requests SET employee_id=?,type=?,from_date=?,to_date=?,days=?,status=?,reason=?,decision_note=?,decided_by=?,decided_at=? WHERE id=?",[localEmployeeId,remote.leave_type,remote.from_date,remote.to_date,days,remote.status,remote.reason,remote.decision_note,remote.decided_by||null,remote.decided_at||null,localId]));
    await saveSharedDomainMap("leave_request",String(localId),String(remote.id),Number(remote.version),hash);
   }
  }
 }

}


async function syncInvoicesPaymentsAndAdjustments(token:string,limit:number,result:SharedDesktopSyncResult){
 const canManage=await cloudPermission("finance.manage",token),canView=canManage||await cloudPermission("finance.view",token);
 const canEditInvoices=canManage&&allowed("invoices.edit"),canEditPayments=canManage&&allowed("payments.edit");
 const canViewInvoices=(canManage&&(allowed("invoices.view")||allowed("invoices.edit")))||(await cloudPermission("finance.view",token)&&allowed("invoices.view"));
 const canViewPayments=(canManage&&(allowed("payments.view")||allowed("payments.edit")))||(await cloudPermission("finance.view",token)&&allowed("payments.view"));
 if(!canViewInvoices&&!canViewPayments)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const invoicePayload=async(row:any)=>{
  const client=await localCloudRecordMap("client",Number(row.client_id));if(!client||client.sync_state!=="synced")throw new Error("Synchronise the client before its invoice.");
  let snap:any={};try{snap=JSON.parse(String(row.snap||"{}"));}catch{throw new Error("The invoice client snapshot is invalid.");}
  const currency=String(snap.currency||snap.ccy||"USD").toUpperCase();
  if(!["USD","KES","GBP","EUR"].includes(currency))throw new Error("Unsupported invoice currency "+currency+".");
  let lines=await q("SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY id",[Number(row.id)]);
  if(!lines.length)lines=[{service_name:row.instructions||"Invoice item",description:row.notes||"",qty:1,unit:"unit",rate:Number(row.subtotal),discount_pct:0}];
  const remoteLines=lines.map((line:any)=>({description:(String(line.service_name||"Item")+(line.description?" — "+line.description:"")).slice(0,500),quantity:Number(line.qty),unit_price_cents:Math.round(Number(line.rate)*100),discount_cents:Math.round(Number(line.qty)*Number(line.rate)*100*Number(line.discount_pct||0)/100),tax_rate:Number(row.tax_rate||0),word_count:line.word_count==null?null:Number(line.word_count)}));
  const subtotal=remoteLines.reduce((sum:number,line:any)=>sum+Math.round(line.quantity*line.unit_price_cents)-line.discount_cents,0);
  const tax=remoteLines.reduce((sum:number,line:any)=>sum+Math.round((Math.round(line.quantity*line.unit_price_cents)-line.discount_cents)*line.tax_rate/100),0);
  if(Math.abs(subtotal-Math.round(Number(row.subtotal)*100))>1||Math.abs(subtotal+tax-Math.round(Number(row.total)*100))>1)throw new Error("The local invoice totals do not reconcile to its line items. It was not uploaded.");
  return {invoice:{invoice_number:String(row.number),client_id:client.cloud_id,issue_date:String(row.issue_date),due_date:String(row.due_date),currency,description:String(row.instructions||remoteLines[0]?.description||"Invoice").slice(0,500),notes:row.notes||null},lines:remoteLines,clientLocalId:Number(row.client_id)};
 };
 const invoiceHash=async(payload:any)=>sharedDomainFingerprint({invoice:payload.invoice,lines:payload.lines});
 const invoiceLineValue=(line:any)=>({description:String(line.description),quantity:Number(line.quantity),unit_price_cents:Number(line.unit_price_cents),discount_cents:Number(line.discount_cents),tax_rate:Number(line.tax_rate),word_count:line.word_count==null?null:Number(line.word_count)});
 const clearInvoiceLineMaps=async(localInvoiceId:number,localLineIds:number[])=>{
  for(const id of localLineIds)await xs("DELETE FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice_line' AND local_key=?",[org,device,String(id)]);
  await xs("DELETE FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice_line' AND local_key IN (SELECT DISTINCT local_key FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='invoice_line' AND parent_local_key=?)",[org,device,org,device,String(localInvoiceId)]);
 };
 const saveInvoiceLineMaps=async(localInvoiceId:number,localLineIds:number[],remoteLines:any[],payloadLines:any[])=>{
  if(remoteLines.length!==payloadLines.length)throw new Error("Invoice line mapping count does not match the confirmed cloud line set.");
  if(localLineIds.length===0&&remoteLines.length===1){
   await clearInvoiceLineMaps(localInvoiceId,localLineIds);
   await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type='invoice_line' AND parent_local_key=? AND status IN('pending','failed')",[org,device,String(localInvoiceId)]);
   return;
  }
  if(localLineIds.length!==remoteLines.length)throw new Error("Invoice line mapping count does not match the confirmed cloud line set.");
  await clearInvoiceLineMaps(localInvoiceId,localLineIds);
  for(let i=0;i<localLineIds.length;i++)await saveSharedDomainMap("invoice_line",String(localLineIds[i]),String(remoteLines[i].id),1,await sharedDomainFingerprint(payloadLines[i]));
  await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type='invoice_line' AND parent_local_key=? AND status IN('pending','failed')",[org,device,String(localInvoiceId)]);
 };
 const syncDraftInvoiceLinesToCloud=async(localInvoiceId:number,map:SharedDomainMap,remoteInvoice:any,payload:any,remoteLines:any[])=>{
  if(remoteInvoice.status!=="Draft")throw new Error("Issued invoices are immutable; draft line changes cannot be pushed.");
  const replaced=await api("/rest/v1/rpc/elitext_replace_draft_invoice_lines",{method:"POST",body:JSON.stringify({p_organization_id:org,p_invoice_id:map.cloud_id,p_expected_version:Number(remoteInvoice.version),p_invoice:payload.invoice,p_lines:payload.lines})},token) as any;
  if(!replaced||String(replaced.id)!==String(map.cloud_id)||!Number.isSafeInteger(Number(replaced.version)))throw new Error("The server-side draft invoice replacement did not return a valid confirmation.");
  const confirmed=await api("/rest/v1/elitext_finance_invoices?select=id,version,status,invoice_number,client_id,issue_date,due_date,currency,description,notes,subtotal_cents,tax_cents,total_cents&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
  const lines=await apiPaged("/rest/v1/elitext_finance_invoice_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,word_count,line_total_cents&organization_id=eq."+encodeURIComponent(org)+"&invoice_id=eq."+encodeURIComponent(map.cloud_id)+"&order=line_no.asc",limit,token) as any[];
  if(!Array.isArray(confirmed)||confirmed.length!==1||confirmed[0].status!=="Draft"||!Array.isArray(lines)||lines.length!==payload.lines.length)throw new Error("The replaced draft invoice could not be confirmed with its complete line set.");
  const r=confirmed[0],verified=await invoiceHash({invoice:{invoice_number:r.invoice_number,client_id:r.client_id,issue_date:r.issue_date,due_date:r.due_date,currency:r.currency,description:r.description,notes:r.notes},lines:lines.map(invoiceLineValue)});
  const hash=await invoiceHash(payload);
  if(verified!==hash)throw new Error("The server-confirmed invoice lines differ from the desktop draft.");
  const localLines=await q("SELECT id FROM invoice_items WHERE invoice_id=? ORDER BY id",[localInvoiceId]);
  for(const oldLine of remoteLines)await xs("DELETE FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice_line' AND cloud_id=?",[org,device,String(oldLine.id)]);
  await saveInvoiceLineMaps(localInvoiceId,localLines.map((line:any)=>Number(line.id)),lines,payload.lines);
  await saveSharedDomainMap("invoice",String(localInvoiceId),String(map.cloud_id),Number(r.version),verified);
 };
 const applyCloudDraftInvoice=async(localInvoiceId:number,remoteInvoice:any,remoteLines:any[],remoteHash:string)=>{
  if(remoteInvoice.status!=="Draft")throw new Error("Only cloud draft invoice line edits can be downloaded automatically.");
  if(!Array.isArray(remoteLines)||!remoteLines.length)throw new Error("The cloud draft invoice has no line items.");
  const taxRates=[...new Set(remoteLines.map((line:any)=>Number(line.tax_rate)))];
  if(taxRates.length!==1)throw new Error("The cloud draft uses multiple tax rates that the current desktop invoice editor cannot represent safely.");
  const client=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='client' AND cloud_id=? AND sync_state='synced'",[org,device,remoteInvoice.client_id]);
  if(!client.length)throw new Error("Synchronise the invoice client before applying its cloud draft edits.");
  const clientRows=await q("SELECT * FROM clients WHERE id=?",[Number(client[0].local_id)]);
  if(!clientRows.length)throw new Error("The mapped invoice client no longer exists locally.");
  const payloadLines=remoteLines.map(invoiceLineValue);
  const verifiedRemoteHash=await invoiceHash({invoice:{invoice_number:remoteInvoice.invoice_number,client_id:remoteInvoice.client_id,issue_date:remoteInvoice.issue_date,due_date:remoteInvoice.due_date,currency:remoteInvoice.currency,description:remoteInvoice.description,notes:remoteInvoice.notes||null},lines:payloadLines});
  if(verifiedRemoteHash!==remoteHash)throw new Error("The cloud draft changed while it was being prepared for download.");
  const oldLines=await q("SELECT id FROM invoice_items WHERE invoice_id=? ORDER BY id",[localInvoiceId]);
  const snap=JSON.stringify({name:clientRows[0].name||"",email:clientRows[0].email||"",phone:clientRows[0].phone||"",currency:String(remoteInvoice.currency),ccy:String(remoteInvoice.currency)});
  await xs("BEGIN IMMEDIATE");
  try{
   await sharedApplyLocal(async()=>{
    await clearInvoiceLineMaps(localInvoiceId,oldLines.map((line:any)=>Number(line.id)));
    await xs("DELETE FROM invoice_items WHERE invoice_id=?",[localInvoiceId]);
    await xs("UPDATE invoices SET number=?,client_id=?,issue_date=?,due_date=?,instructions=?,notes=?,discount=0,tax_rate=?,subtotal=?,total=?,status='draft',snap=? WHERE id=?",
     [remoteInvoice.invoice_number,Number(client[0].local_id),remoteInvoice.issue_date,remoteInvoice.due_date,remoteInvoice.description,remoteInvoice.notes||null,Number(taxRates[0]),Number(remoteInvoice.subtotal_cents)/100,Number(remoteInvoice.total_cents)/100,snap,localInvoiceId]);
    const localIds:number[]=[];
    for(const line of remoteLines){
     const qty=Number(line.quantity),rate=Number(line.unit_price_cents)/100,gross=qty*Number(line.unit_price_cents),discount=Number(line.discount_cents);
     await xs("INSERT INTO invoice_items(invoice_id,service_name,description,qty,unit,rate,discount_pct,total,word_count) VALUES(?,?,?,?,?,?,?,?,?)",
      [localInvoiceId,line.description,null,qty,line.word_count==null?"unit":"page",rate,gross>0?discount/gross*100:0,Number(line.line_total_cents||Math.round(gross-discount+Math.round((gross-discount)*Number(line.tax_rate)/100)))/100,line.word_count==null?null:Number(line.word_count)]);
     const inserted=await q("SELECT last_insert_rowid() AS id");localIds.push(Number(inserted[0]?.id));
    }
    await saveInvoiceLineMaps(localInvoiceId,localIds,remoteLines,payloadLines);
   });
   await xs("COMMIT");
  }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
 };

 if(canEditInvoices){
 const localInvoices=await q("SELECT * FROM invoices ORDER BY id LIMIT ?",[limit]);
  for(const row of localInvoices){
   const key=String(row.id);if(!await sharedDomainDue("invoice",key))continue;
   const map=await sharedDomainMap("invoice",key);
   try{
    const payload=await invoicePayload(row),hash=await invoiceHash(payload);
    if(row.status==="cancelled"&&!map){result.errors.push({entity:"invoice",localId:key,message:"A cancelled desktop invoice is not uploaded as a draft. Void it through the cloud invoice workflow first."});continue;}
    if(!map){
     const existing=await api("/rest/v1/elitext_finance_invoices?select=id,version,status,invoice_number,client_id,issue_date,due_date,currency,description,notes&organization_id=eq."+encodeURIComponent(org)+"&invoice_number=eq."+encodeURIComponent(payload.invoice.invoice_number),{method:"GET"},token) as any[];
     if(!Array.isArray(existing))throw new Error("The cloud invoice identity lookup is invalid.");
     if(existing.length){
      const r=existing[0],existingLines=await apiPaged("/rest/v1/elitext_finance_invoice_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,word_count&organization_id=eq."+encodeURIComponent(org)+"&invoice_id=eq."+encodeURIComponent(r.id)+"&order=line_no.asc",limit,token) as any[];
      const remoteHash=await invoiceHash({invoice:{invoice_number:r.invoice_number,client_id:r.client_id,issue_date:r.issue_date,due_date:r.due_date,currency:r.currency,description:r.description,notes:r.notes},lines:existingLines.map((l:any)=>({description:l.description,quantity:Number(l.quantity),unit_price_cents:Number(l.unit_price_cents),discount_cents:Number(l.discount_cents),tax_rate:Number(l.tax_rate),word_count:l.word_count==null?null:Number(l.word_count)}))});
      await saveSharedDomainMap("invoice",key,String(r.id),Number(r.version),remoteHash);
      if(remoteHash!==hash){await sharedDomainConflict("invoice",key,"An invoice with this number exists in the cloud with different content. Both copies were preserved.");result.conflicts++;continue;}
      const localLines=await q("SELECT id FROM invoice_items WHERE invoice_id=? ORDER BY id",[Number(row.id)]);
      if(existingLines.length!==payload.lines.length)throw new Error("The existing cloud invoice has a different line count.");
      await saveInvoiceLineMaps(Number(row.id),localLines.map((line:any)=>Number(line.id)),existingLines,payload.lines);
      if(row.status==="sent"&&r.status==="Draft"){
       const issued=await api("/rest/v1/elitext_finance_invoices?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(r.id)+"&version=eq."+Number(r.version),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Issued",updated_by:session!.user.id})},token) as any[];
       if(!Array.isArray(issued)||issued.length!==1)throw new Error("The server did not confirm invoice issuance.");
       await saveSharedDomainMap("invoice",key,String(r.id),Number(issued[0].version),hash);
      }
      continue;
     }
     const created=await api("/rest/v1/rpc/elitext_create_invoice_with_lines",{method:"POST",body:JSON.stringify({p_organization_id:org,p_invoice:payload.invoice,p_lines:payload.lines})},token) as string;
     if(typeof created!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(created))throw new Error("The server-side invoice creation workflow returned an invalid ID.");
     const remote=await api("/rest/v1/elitext_finance_invoices?select=id,version,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(created),{method:"GET"},token) as any[];
     if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud invoice could not be confirmed.");
     await saveSharedDomainMap("invoice",key,created,Number(remote[0].version),hash);
     const remoteLines=await apiPaged("/rest/v1/elitext_finance_invoice_lines?select=id,line_no&organization_id=eq."+encodeURIComponent(org)+"&invoice_id=eq."+encodeURIComponent(created)+"&order=line_no.asc",limit,token) as any[];
     const localLines=await q("SELECT id FROM invoice_items WHERE invoice_id=? ORDER BY id",[Number(row.id)]);
     if(!Array.isArray(remoteLines)||remoteLines.length!==payload.lines.length)throw new Error("The cloud invoice line count does not match the desktop invoice.");
     await saveInvoiceLineMaps(Number(row.id),localLines.map((line:any)=>Number(line.id)),remoteLines,payload.lines);
     if(row.status==="sent"){
      const issued=await api("/rest/v1/elitext_finance_invoices?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(created)+"&version=eq."+Number(remote[0].version),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Issued",updated_by:session!.user.id})},token) as any[];
      if(!Array.isArray(issued)||issued.length!==1)throw new Error("The server did not confirm invoice issuance.");
      await saveSharedDomainMap("invoice",key,created,Number(issued[0].version),hash);
     }
    }else if(map.sync_state!=="conflict"){
     const remote=await api("/rest/v1/elitext_finance_invoices?select=id,version,status,invoice_number,client_id,issue_date,due_date,currency,description,notes,subtotal_cents,tax_cents,total_cents&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
     if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud invoice is missing or inaccessible.");
     const r=remote[0],remoteLines=await apiPaged("/rest/v1/elitext_finance_invoice_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,word_count&organization_id=eq."+encodeURIComponent(org)+"&invoice_id=eq."+encodeURIComponent(map.cloud_id)+"&order=line_no.asc",limit,token) as any[];
     const remoteHash=await invoiceHash({invoice:{invoice_number:r.invoice_number,client_id:r.client_id,issue_date:r.issue_date,due_date:r.due_date,currency:r.currency,description:r.description,notes:r.notes},lines:remoteLines.map((l:any)=>({description:l.description,quantity:Number(l.quantity),unit_price_cents:Number(l.unit_price_cents),discount_cents:Number(l.discount_cents),tax_rate:Number(l.tax_rate),word_count:l.word_count==null?null:Number(l.word_count)}))});
     if(row.status==="sent"&&r.status==="Draft"){
      const issued=await api("/rest/v1/elitext_finance_invoices?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+Number(r.version),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Issued",updated_by:session!.user.id})},token) as any[];
      if(!Array.isArray(issued)||issued.length!==1){await sharedDomainConflict("invoice",key,"The invoice changed in the cloud before it could be issued.");result.conflicts++;continue;}
      await saveSharedDomainMap("invoice",key,map.cloud_id,Number(issued[0].version),hash);
      continue;
     }
     if(row.status==="cancelled"&&r.status!=="Void"){await sharedDomainConflict("invoice",key,"The desktop invoice is cancelled but the cloud invoice is not void. Use the cloud void workflow before resolving this conflict.");result.conflicts++;continue;}
     if(r.status==="Void"&&row.status!=="cancelled"){await sharedApplyLocal(()=>xs("UPDATE invoices SET status='cancelled' WHERE id=?",[Number(row.id)]));await saveSharedDomainMap("invoice",key,map.cloud_id,Number(r.version),remoteHash);continue;}
     if(row.status==="draft"&&r.status!=="Draft")await sharedApplyLocal(()=>xs("UPDATE invoices SET status='sent' WHERE id=?",[Number(row.id)]));
     if(remoteHash===map.last_synced_fingerprint&&hash===map.last_synced_fingerprint)await saveSharedDomainMap("invoice",key,map.cloud_id,Number(r.version),remoteHash);
     if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("invoice",key,"Invoice header or line items changed independently on both devices. Neither copy was overwritten.");result.conflicts++;continue;}
     if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
      if(r.status==="Draft")await applyCloudDraftInvoice(Number(row.id),r,remoteLines,remoteHash);
      else{
       const localStatus=String(row.status),remoteStatus=String(r.status);
       if(localStatus==="draft"&&remoteStatus!=="Draft")await sharedApplyLocal(()=>xs("UPDATE invoices SET status=? WHERE id=?",[remoteStatus==="Void"?"cancelled":"sent",Number(row.id)]));
      }
      await saveSharedDomainMap("invoice",key,map.cloud_id,Number(r.version),remoteHash);
     }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
      if(row.status==="draft"&&r.status==="Draft"){
       await syncDraftInvoiceLinesToCloud(Number(row.id),map,r,payload,remoteLines);
      }else if(row.status==="sent"&&r.status==="Draft"){
       const issued=await api("/rest/v1/elitext_finance_invoices?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+Number(r.version),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Issued",updated_by:session!.user.id})},token) as any[];
       if(!Array.isArray(issued)||issued.length!==1){await sharedDomainConflict("invoice",key,"Invoice changed in the cloud before it could be issued.");result.conflicts++;continue;}
       await saveSharedDomainMap("invoice",key,map.cloud_id,Number(issued[0].version),hash);
      }else if(row.status==="cancelled"){
       await sharedDomainConflict("invoice",key,"The desktop supports invoice cancellation but the cloud invoice must be voided through its controlled workflow. No direct status overwrite was attempted.");result.conflicts++;
      }else await sharedDomainConflict("invoice",key,"Invoice content changed locally after the cloud invoice left Draft status. No immutable invoice lines were overwritten.");
     }
    }
   }catch(error){await sharedDomainFailure("invoice",key,error);result.errors.push({entity:"invoice",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
 if(canViewInvoices){
const remoteInvoices=await apiPaged("/rest/v1/elitext_finance_invoices?select=id,invoice_number,client_id,issue_date,due_date,currency,description,notes,subtotal_cents,tax_cents,total_cents,status,version,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=issue_date.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteInvoices))throw new Error("The cloud invoice list is invalid.");
 for(const remote of remoteInvoices){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice' AND cloud_id=?",[org,device,remote.id]);
  try{
   const client=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='client' AND cloud_id=? AND sync_state='synced'",[org,device,remote.client_id]);
   if(!client.length)throw new Error("Download the invoice client before its invoice.");
   const lines=await apiPaged("/rest/v1/elitext_finance_invoice_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,word_count,line_total_cents&organization_id=eq."+encodeURIComponent(org)+"&invoice_id=eq."+encodeURIComponent(remote.id)+"&order=line_no.asc",limit,token) as any[];
   if(!Array.isArray(lines)||!lines.length)throw new Error("The cloud invoice has no readable line items.");
   const rates=[...new Set(lines.map((l:any)=>Number(l.tax_rate)))];if(rates.length>1)throw new Error("This invoice uses different tax rates per line, which the current desktop invoice editor cannot represent without losing detail.");
   const currency=String(remote.currency),status=remote.status==="Draft"?"draft":remote.status==="Void"?"cancelled":"sent";
   const remotePayload={invoice:{invoice_number:String(remote.invoice_number),client_id:String(remote.client_id),issue_date:String(remote.issue_date),due_date:String(remote.due_date),currency,description:remote.description,notes:remote.notes||null},lines:lines.map((l:any)=>({description:l.description,quantity:Number(l.quantity),unit_price_cents:Number(l.unit_price_cents),discount_cents:Number(l.discount_cents),tax_rate:Number(l.tax_rate),word_count:l.word_count==null?null:Number(l.word_count)}))};
   const remoteHash=await invoiceHash(remotePayload);
   if(found.length){
    const localId=String(found[0].local_key),map=await sharedDomainMap("invoice",localId),localRows=await q("SELECT * FROM invoices WHERE id=?",[Number(localId)]);
    if(!map||!localRows.length||map.sync_state==="conflict")continue;
    const localPayloadValue=await invoicePayload(localRows[0]),localHash=await invoiceHash(localPayloadValue);
    if(localHash===remoteHash){
     if(String(localRows[0].status)!==status)await sharedApplyLocal(()=>xs("UPDATE invoices SET status=? WHERE id=?",[status,Number(localId)]));
     await saveSharedDomainMap("invoice",localId,String(remote.id),Number(remote.version),remoteHash);continue;
    }
    if(localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
     if(remote.status!=="Draft"){await sharedDomainConflict("invoice",localId,"An issued or void cloud invoice has content that differs from the local copy. Immutable invoice lines were not overwritten.");result.conflicts++;continue;}
     await applyCloudDraftInvoice(Number(localId),remote,lines,remoteHash);
     await sharedApplyLocal(()=>xs("UPDATE invoices SET status=? WHERE id=?",[status,Number(localId)]));
     await saveSharedDomainMap("invoice",localId,String(remote.id),Number(remote.version),remoteHash);continue;
    }
    if(localHash!==map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
     await sharedDomainConflict("invoice",localId,"Local and cloud invoice content changed independently. Both versions were preserved.");result.conflicts++;continue;
    }
    result.errors.push({entity:"invoice",localId,message:"Local invoice content changed but this account does not have invoices.edit permission to publish it."});continue;
   }
   const clientRow=await q("SELECT * FROM clients WHERE id=?",[Number(client[0].local_id)]),snap=JSON.stringify({name:clientRow[0]?.name||"",email:clientRow[0]?.email||"",phone:clientRow[0]?.phone||"",currency,ccy:currency});
   const number=String(remote.invoice_number),duplicate=await q("SELECT id FROM invoices WHERE number=?",[number]);
   if(duplicate.length){result.errors.push({entity:"invoice",localId:String(duplicate[0].id),message:"A local invoice has this invoice number but no cloud mapping. Manual identity review is required."});continue;}
   await sharedApplyLocal(async()=>{
    await xs("INSERT INTO invoices(number,client_id,issue_date,due_date,instructions,notes,discount,tax_rate,subtotal,total,status,snap,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",[number,Number(client[0].local_id),remote.issue_date,remote.due_date,remote.description,remote.notes,0,rates[0]||0,Number(remote.subtotal_cents)/100,Number(remote.total_cents)/100,status,snap,remote.created_at]);
    const inserted=await q("SELECT last_insert_rowid() AS id"),localId=Number(inserted[0]?.id);if(!localId)throw new Error("Downloaded invoice could not be mapped locally.");
    for(const line of lines){
     const rate=Number(line.unit_price_cents)/100,qty=Number(line.quantity),gross=qty*Number(line.unit_price_cents),discount=Number(line.discount_cents),discountPct=gross>0?discount/gross*100:0;
     await xs("INSERT INTO invoice_items(invoice_id,service_name,description,qty,unit,rate,discount_pct,total,word_count) VALUES(?,?,?,?,?,?,?,?,?)",[localId,line.description,null,qty,line.word_count==null?"unit":"page",rate,discountPct,Number(line.line_total_cents)/100,line.word_count==null?null:Number(line.word_count)]);
     const localLine=await q("SELECT last_insert_rowid() AS id");
     await saveSharedDomainMap("invoice_line",String(localLine[0].id),String(line.id),1,await sharedDomainFingerprint({description:line.description,quantity:qty,unit_price_cents:Number(line.unit_price_cents),discount_cents:discount,tax_rate:Number(line.tax_rate),word_count:line.word_count==null?null:Number(line.word_count)}));
    }
    const payload={invoice:{invoice_number:number,client_id:String(remote.client_id),issue_date:remote.issue_date,due_date:remote.due_date,currency,description:remote.description,notes:remote.notes||null},lines:lines.map((l:any)=>({description:l.description,quantity:Number(l.quantity),unit_price_cents:Number(l.unit_price_cents),discount_cents:Number(l.discount_cents),tax_rate:Number(l.tax_rate),word_count:l.word_count==null?null:Number(l.word_count)}))};
    await saveSharedDomainMap("invoice",String(localId),String(remote.id),Number(remote.version),await invoiceHash(payload));
   });
  }catch(error){result.errors.push({entity:"invoice",localId:String(remote.id),message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
if(canEditPayments){
 const localPayments=await q("SELECT * FROM payments ORDER BY id LIMIT ?",[limit]);
 for(const payment of localPayments){
  const key=String(payment.id);if(!await sharedDomainDue("payment",key))continue;
  const map=await sharedDomainMap("payment",key);
  try{
   if(!map){
    if(!payment.reference)throw new Error("This payment has no reference. A unique reference is required by the cloud ledger.");
    const invoice=await sharedDomainMap("invoice",String(payment.invoice_id));if(!invoice)throw new Error("Synchronise the invoice before its payment.");
    const inv=await api("/rest/v1/elitext_finance_invoices?select=currency&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(invoice.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(inv)||inv.length!==1)throw new Error("The cloud invoice currency could not be verified.");
    const method=String(payment.method||"").toLowerCase().includes("wise")?"Wise":String(payment.method||"").toLowerCase().includes("mpesa")?"M-Pesa":String(payment.method||"").toLowerCase().includes("cash")?"Cash":String(payment.method||"").toLowerCase().includes("card")?"Card":String(payment.method||"").toLowerCase().includes("bank")?"Bank transfer":"Other";
    const value={invoice:invoice.cloud_id,amount_cents:Math.round(Number(payment.amount)*100),paid_at:payment.date,method,reference:String(payment.reference)};
    const existing=await api("/rest/v1/elitext_finance_payments?select=id,invoice_id,amount_cents,paid_at,method,reference&organization_id=eq."+encodeURIComponent(org)+"&reference=eq."+encodeURIComponent(String(payment.reference)),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The cloud payment lookup is invalid.");
    if(existing.length){
     const r=existing[0],remoteValue={invoice:String(r.invoice_id),amount_cents:Number(r.amount_cents),paid_at:String(r.paid_at),method:String(r.method),reference:String(r.reference)};
     await saveSharedDomainMap("payment",key,String(r.id),1,await sharedDomainFingerprint(remoteValue));
     if(await sharedDomainFingerprint(remoteValue)!==await sharedDomainFingerprint(value)){await sharedDomainConflict("payment",key,"A payment with this reference already exists in the cloud with different details. The payment was not duplicated.");result.conflicts++;}
    }else{
     const created=await api("/rest/v1/elitext_finance_payments?select=id",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,invoice_id:invoice.cloud_id,amount_cents:value.amount_cents,currency:inv[0].currency,paid_at:payment.date,method,reference:String(payment.reference),notes:payment.notes||null,recorded_by:session!.user.id})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the payment.");
     await saveSharedDomainMap("payment",key,String(created[0].id),1,await sharedDomainFingerprint(value));
    }
    const remoteInvoice=await api("/rest/v1/elitext_finance_invoices?select=version&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(invoice.cloud_id),{method:"GET"},token) as any[];
    const invMap=await sharedDomainMap("invoice",String(payment.invoice_id));if(remoteInvoice?.[0]&&invMap)await saveSharedDomainMap("invoice",String(payment.invoice_id),invoice.cloud_id,Number(remoteInvoice[0].version),invMap.last_synced_fingerprint);
   }
  }catch(error){await sharedDomainFailure("payment",key,error);result.errors.push({entity:"payment",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 if(canViewPayments){
const remotePayments=await apiPaged("/rest/v1/elitext_finance_payments?select=id,invoice_id,amount_cents,currency,paid_at,method,reference,notes,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=paid_at.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remotePayments))throw new Error("The cloud payment list is invalid.");
 for(const remote of remotePayments){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='payment' AND cloud_id=?",[org,device,remote.id]);if(found.length)continue;
  const invoice=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice' AND cloud_id=?",[org,device,remote.invoice_id]);if(!invoice.length)continue;
  const inv=await q("SELECT client_id FROM invoices WHERE id=?",[Number(invoice[0].local_key)]),duplicate=await q("SELECT id FROM payments WHERE reference=?",[remote.reference]);
  if(duplicate.length){result.errors.push({entity:"payment",localId:String(duplicate[0].id),message:"A local payment uses this reference but has no cloud mapping."});continue;}
  await sharedApplyLocal(async()=>{
   await xs("INSERT INTO payments(client_id,invoice_id,amount,date,reference,notes,overpay,method,created_at) VALUES(?,?,?,?,?,?,0,?,?)",[Number(inv[0].client_id),Number(invoice[0].local_key),Number(remote.amount_cents)/100,remote.paid_at,remote.reference,remote.notes,remote.method,remote.created_at]);
   const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");if(!localId)throw new Error("Downloaded payment could not be mapped locally.");
   await saveSharedDomainMap("payment",localId,String(remote.id),1,await sharedDomainFingerprint({invoice:remote.invoice_id,amount_cents:Number(remote.amount_cents),paid_at:remote.paid_at,method:remote.method,reference:String(remote.reference)}));
   const receipt=await q("SELECT id FROM receipts WHERE payment_id=?",[Number(localId)]);
   if(!receipt.length)await xs("INSERT INTO receipts(number,payment_id,created_at) VALUES(?,?,?)",["RCP-"+String(remote.id).slice(0,12),Number(localId),remote.created_at]);
  });
 }

 }
if(canEditInvoices){
 const localCredits=await q("SELECT * FROM credit_notes ORDER BY id LIMIT ?",[limit]);
 for(const credit of localCredits){
  const key=String(credit.id);if(String(credit.status).toLowerCase()==="draft")continue;if(!await sharedDomainDue("credit_note",key))continue;
  const map=await sharedDomainMap("credit_note",key);
  try{
   const invoice=await sharedDomainMap("invoice",String(credit.invoice_id));if(!invoice)throw new Error("Synchronise the original invoice before its credit note.");
   const inv=await q("SELECT tax_rate FROM invoices WHERE id=?",[Number(credit.invoice_id)]),lines=await q("SELECT * FROM credit_note_items WHERE credit_note_id=? ORDER BY line_no,id",[Number(credit.id)]);
   if(!lines.length)throw new Error("A credit note must contain at least one line.");
   const remoteLines=lines.map((line:any,i:number)=>({line_no:Number(line.line_no||i+1),description:String(line.description),quantity:Number(line.qty),unit_price_cents:Math.round(Number(line.rate)*100),discount_cents:Math.round(Number(line.qty)*Number(line.rate)*100*Number(line.discount_pct||0)/100),tax_rate:Number(inv[0]?.tax_rate||0)}));
   const subtotal=remoteLines.reduce((sum:number,line:any)=>sum+Math.round(line.quantity*line.unit_price_cents)-line.discount_cents,0),tax=remoteLines.reduce((sum:number,line:any)=>sum+Math.round((Math.round(line.quantity*line.unit_price_cents)-line.discount_cents)*line.tax_rate/100),0);
   if(Math.abs(subtotal-Math.round(Number(credit.subtotal)*100))>1||Math.abs(subtotal+tax-Math.round(Number(credit.total)*100))>1)throw new Error("The local credit note totals do not reconcile to its lines.");
   const value={invoice_id:invoice.cloud_id,credit_number:String(credit.number),issue_date:String(credit.issue_date),reason:String(credit.reason),currency:String(credit.ccy),lines:remoteLines},hash=await sharedDomainFingerprint(value);
   if(!map){
    const existing=await api("/rest/v1/elitext_finance_credit_notes?select=id,version,status,invoice_id,credit_number,issue_date,reason,currency&organization_id=eq."+encodeURIComponent(org)+"&credit_number=eq."+encodeURIComponent(String(credit.number)),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The cloud credit note identity lookup is invalid.");
    let remoteId="",remoteVersion=1,remoteStatus="Draft";
    if(existing.length){
     const r=existing[0],existingLines=await apiPaged("/rest/v1/elitext_finance_credit_note_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate&organization_id=eq."+encodeURIComponent(org)+"&credit_note_id=eq."+encodeURIComponent(r.id)+"&order=line_no.asc",limit,token) as any[];
     const remoteHash=await sharedDomainFingerprint({invoice_id:String(r.invoice_id),credit_number:String(r.credit_number),issue_date:String(r.issue_date),reason:String(r.reason),currency:String(r.currency),lines:existingLines.map((l:any)=>({line_no:Number(l.line_no),description:String(l.description),quantity:Number(l.quantity),unit_price_cents:Number(l.unit_price_cents),discount_cents:Number(l.discount_cents),tax_rate:Number(l.tax_rate)}))});
     remoteId=String(r.id);remoteVersion=Number(r.version);remoteStatus=String(r.status);
     await saveSharedDomainMap("credit_note",key,remoteId,remoteVersion,remoteHash);
     if(remoteHash!==hash){await sharedDomainConflict("credit_note",key,"A cloud credit note with this number has different content. Both copies were preserved.");result.conflicts++;continue;}
     for(let i=0;i<lines.length;i++)await saveSharedDomainMap("credit_note_line",String(lines[i].id),String(existingLines[i].id),1,await sharedDomainFingerprint(remoteLines[i]));
    }else{
     const createdId=await api("/rest/v1/rpc/elitext_issue_credit_note",{method:"POST",body:JSON.stringify({p_organization_id:org,p_invoice_id:invoice.cloud_id,p_credit_number:value.credit_number,p_issue_date:value.issue_date,p_reason:value.reason,p_lines:remoteLines})},token) as string;
     if(typeof createdId!=="string"||!createdId)throw new Error("The cloud did not confirm the atomic credit note issue.");
     remoteId=createdId;
     const confirmed=await api("/rest/v1/elitext_finance_credit_notes?select=id,version,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(remoteId),{method:"GET"},token) as any[];
     if(!Array.isArray(confirmed)||confirmed.length!==1||String(confirmed[0].status)!=="Issued")throw new Error("The cloud credit note could not be confirmed after atomic issue.");
     const confirmedLines=await apiPaged("/rest/v1/elitext_finance_credit_note_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate&organization_id=eq."+encodeURIComponent(org)+"&credit_note_id=eq."+encodeURIComponent(remoteId)+"&order=line_no.asc",limit,token) as any[];
     if(!Array.isArray(confirmedLines)||confirmedLines.length!==lines.length)throw new Error("The cloud credit note lines do not match the issued desktop document.");
     for(let i=0;i<lines.length;i++)await saveSharedDomainMap("credit_note_line",String(lines[i].id),String(confirmedLines[i].id),1,await sharedDomainFingerprint(remoteLines[i]));
     remoteVersion=Number(confirmed[0].version);remoteStatus=String(confirmed[0].status);
     await saveSharedDomainMap("credit_note",key,remoteId,remoteVersion,hash);
    }
    if(["issued","approved"].includes(String(credit.status).toLowerCase())&&remoteStatus==="Draft"){
     const issued=await api("/rest/v1/elitext_finance_credit_notes?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(remoteId)+"&version=eq."+remoteVersion,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Issued",updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(issued)||issued.length!==1)throw new Error("The cloud did not confirm credit note issuance.");
     await saveSharedDomainMap("credit_note",key,remoteId,Number(issued[0].version),hash);
    }else if(["void","voided"].includes(String(credit.status).toLowerCase())&&remoteStatus!=="Void")await sharedDomainConflict("credit_note",key,"Credit note voiding must use the controlled cloud workflow."); 
   }else if(map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_finance_credit_notes?select=id,version,status,invoice_id,credit_number,issue_date,reason,currency&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The mapped cloud credit note is missing.");
    const remoteLines=await apiPaged("/rest/v1/elitext_finance_credit_note_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate&organization_id=eq."+encodeURIComponent(org)+"&credit_note_id=eq."+encodeURIComponent(map.cloud_id)+"&order=line_no.asc",limit,token) as any[];
    const remoteHash=await sharedDomainFingerprint({invoice_id:String(remote[0].invoice_id),credit_number:String(remote[0].credit_number),issue_date:String(remote[0].issue_date),reason:String(remote[0].reason),currency:String(remote[0].currency),lines:remoteLines.map((l:any)=>({line_no:Number(l.line_no),description:String(l.description),quantity:Number(l.quantity),unit_price_cents:Number(l.unit_price_cents),discount_cents:Number(l.discount_cents),tax_rate:Number(l.tax_rate)}))});
    if(hash!==remoteHash){await sharedDomainConflict("credit_note",key,"Credit note content differs between the desktop and cloud. The immutable document was preserved for manual review.");result.conflicts++;continue;}
    await saveSharedDomainMap("credit_note",key,map.cloud_id,Number(remote[0].version),hash);
    if(["issued","approved"].includes(String(credit.status).toLowerCase())&&String(remote[0].status)==="Draft"){
     const issued=await api("/rest/v1/elitext_finance_credit_notes?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+Number(remote[0].version),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Issued",updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(issued)||issued.length!==1)throw new Error("The cloud did not confirm credit note issuance.");
     await saveSharedDomainMap("credit_note",key,map.cloud_id,Number(issued[0].version),hash);
    }else if(["void","voided"].includes(String(credit.status).toLowerCase())&&String(remote[0].status)!=="Void"){
     await sharedDomainConflict("credit_note",key,"Credit note voiding must use the controlled cloud workflow.");result.conflicts++;
    }
   }
  }catch(error){await sharedDomainFailure("credit_note",key,error);result.errors.push({entity:"credit_note",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 if(canEditPayments){
 const localRefunds=await q("SELECT * FROM refunds ORDER BY id LIMIT ?",[limit]);
 for(const refund of localRefunds){
  const key=String(refund.id);if(!await sharedDomainDue("refund",key))continue;
  const map=await sharedDomainMap("refund",key);
  try{
   const payment=await sharedDomainMap("payment",String(refund.payment_id)),invoice=await sharedDomainMap("invoice",String(refund.invoice_id));
   if(!payment||!invoice)throw new Error("Synchronise the original payment and invoice before its refund.");
   const value={payment_id:payment.cloud_id,invoice_id:invoice.cloud_id,amount_cents:Math.round(Number(refund.amount)*100),currency:String(refund.ccy),refunded_at:String(refund.date),method:String(refund.method),reference:String(refund.reference)};
   if(!value.reference)throw new Error("A refund requires a unique reference.");
   const hash=await sharedDomainFingerprint(value);
   if(!map){
    const existing=await api("/rest/v1/elitext_finance_refunds?select=id,payment_id,invoice_id,amount_cents,currency,refunded_at,method,reference&organization_id=eq."+encodeURIComponent(org)+"&reference=eq."+encodeURIComponent(value.reference),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The cloud refund identity lookup is invalid.");
    if(existing.length){
     const r=existing[0],remoteValue={payment_id:String(r.payment_id),invoice_id:String(r.invoice_id),amount_cents:Number(r.amount_cents),currency:String(r.currency),refunded_at:String(r.refunded_at),method:String(r.method),reference:String(r.reference)};
     await saveSharedDomainMap("refund",key,String(r.id),1,await sharedDomainFingerprint(remoteValue));
     if(await sharedDomainFingerprint(remoteValue)!==hash){await sharedDomainConflict("refund",key,"A refund with this reference already exists in the cloud with different details.");result.conflicts++;}
    }else{
     const created=await api("/rest/v1/elitext_finance_refunds?select=id",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...value,created_by:session!.user.id,notes:refund.notes||null})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the refund.");
     await saveSharedDomainMap("refund",key,String(created[0].id),1,hash);
    }
    const remoteInvoice=await api("/rest/v1/elitext_finance_invoices?select=version&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(invoice.cloud_id),{method:"GET"},token) as any[];
    if(remoteInvoice?.[0])await saveSharedDomainMap("invoice",String(refund.invoice_id),invoice.cloud_id,Number(remoteInvoice[0].version),invoice.last_synced_fingerprint);
   }else if(map.sync_state!=="conflict"&&hash!==map.last_synced_fingerprint){
    await sharedDomainConflict("refund",key,"Refund records are immutable after posting. A changed local refund needs a correcting record.");result.conflicts++;
   }
  }catch(error){await sharedDomainFailure("refund",key,error);result.errors.push({entity:"refund",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 if(canViewInvoices){
const remoteCredits=await apiPaged("/rest/v1/elitext_finance_credit_notes?select=id,version,invoice_id,credit_number,issue_date,reason,currency,subtotal_cents,tax_cents,total_cents,status,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=issue_date.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteCredits))throw new Error("The cloud credit note list is invalid.");
 for(const remote of remoteCredits){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='credit_note' AND cloud_id=?",[org,device,remote.id]);
  const invoice=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice' AND cloud_id=?",[org,device,remote.invoice_id]);if(!invoice.length)continue;
  const lines=await apiPaged("/rest/v1/elitext_finance_credit_note_lines?select=id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_total_cents&organization_id=eq."+encodeURIComponent(org)+"&credit_note_id=eq."+encodeURIComponent(remote.id)+"&order=line_no.asc",limit,token) as any[];
  if(!Array.isArray(lines))throw new Error("Cloud credit note lines are invalid.");
  const normalized=lines.map((line:any,i:number)=>({line_no:Number(line.line_no||i+1),description:String(line.description),quantity:Number(line.quantity),unit_price_cents:Number(line.unit_price_cents),discount_cents:Number(line.discount_cents),tax_rate:Number(line.tax_rate)}));
  const remoteValue={invoice_id:String(remote.invoice_id),credit_number:String(remote.credit_number),issue_date:String(remote.issue_date),reason:String(remote.reason),currency:String(remote.currency),lines:normalized};
  const remoteHash=await sharedDomainFingerprint(remoteValue),status=remote.status==="Draft"?"draft":remote.status==="Void"?"void":"issued";
  if(found.length){
   const localId=String(found[0].local_key),map=await sharedDomainMap("credit_note",localId),local=await q("SELECT * FROM credit_notes WHERE id=?",[Number(localId)]);
   if(!map||!local.length||map.sync_state==="conflict")continue;
   const invoiceTax=await q("SELECT tax_rate FROM invoices WHERE id=?",[Number(local[0].invoice_id)]);
   const localLines=await q("SELECT * FROM credit_note_items WHERE credit_note_id=? ORDER BY line_no,id",[Number(localId)]);
   const localValue={invoice_id:String(remote.invoice_id),credit_number:String(local[0].number),issue_date:String(local[0].issue_date),reason:String(local[0].reason),currency:String(local[0].ccy),lines:localLines.map((line:any,i:number)=>({line_no:Number(line.line_no||i+1),description:String(line.description),quantity:Number(line.qty),unit_price_cents:Math.round(Number(line.rate)*100),discount_cents:Math.round(Number(line.qty)*Number(line.rate)*100*Number(line.discount_pct||0)/100),tax_rate:Number(invoiceTax[0]?.tax_rate||0)}))};
   const localHash=await sharedDomainFingerprint(localValue);
   if(localHash!==remoteHash){
    await sharedDomainConflict("credit_note",localId,"The credit note content changed locally or in the cloud after synchronisation. The immutable document was preserved for manual review.");result.conflicts++;continue;
   }
   if(String(local[0].status)!==status)await sharedApplyLocal(()=>xs("UPDATE credit_notes SET status=? WHERE id=?",[status,Number(localId)]));
   await saveSharedDomainMap("credit_note",localId,String(remote.id),Number(remote.version||1),remoteHash);
   continue;
  }
  await sharedApplyLocal(async()=>{
   await xs("INSERT INTO credit_notes(number,invoice_id,issue_date,reason,ccy,subtotal,tax,total,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",[remote.credit_number,Number(invoice[0].local_key),remote.issue_date,remote.reason,remote.currency,Number(remote.subtotal_cents)/100,Number(remote.tax_cents)/100,Number(remote.total_cents)/100,status,remote.created_at]);
   const local=await q("SELECT last_insert_rowid() AS id"),localId=String(local[0]?.id||"");if(!localId)throw new Error("Downloaded credit note could not be mapped locally.");
   for(let i=0;i<lines.length;i++){const line=lines[i];await xs("INSERT INTO credit_note_items(credit_note_id,line_no,description,qty,rate,discount_pct,total) VALUES(?,?,?,?,?,?,?)",[Number(localId),line.line_no,line.description,Number(line.quantity),Number(line.unit_price_cents)/100,Number(line.discount_cents)/(Number(line.quantity)*Number(line.unit_price_cents)||1)*100,Number(line.line_total_cents)/100]);const ll=await q("SELECT last_insert_rowid() AS id");await saveSharedDomainMap("credit_note_line",String(ll[0].id),String(line.id),1,await sharedDomainFingerprint(normalized[i]));}
   await saveSharedDomainMap("credit_note",localId,String(remote.id),Number(remote.version||1),remoteHash);
  });
 }
 }
if(canViewPayments){
const remoteRefunds=await apiPaged("/rest/v1/elitext_finance_refunds?select=id,payment_id,invoice_id,amount_cents,currency,refunded_at,method,reference,notes,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=refunded_at.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteRefunds))throw new Error("The cloud refund list is invalid.");
 for(const remote of remoteRefunds){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='refund' AND cloud_id=?",[org,device,remote.id]);if(found.length)continue;
  const payment=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='payment' AND cloud_id=?",[org,device,remote.payment_id]),invoice=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='invoice' AND cloud_id=?",[org,device,remote.invoice_id]);
  if(!payment.length||!invoice.length)continue;
  await sharedApplyLocal(async()=>{
   await xs("INSERT INTO refunds(payment_id,invoice_id,amount,ccy,date,method,reference,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)",[Number(payment[0].local_key),Number(invoice[0].local_key),Number(remote.amount_cents)/100,remote.currency,remote.refunded_at,remote.method,remote.reference,remote.notes,remote.created_at]);
   const local=await q("SELECT last_insert_rowid() AS id");await saveSharedDomainMap("refund",String(local[0].id),String(remote.id),1,await sharedDomainFingerprint({payment:remote.payment_id,invoice:remote.invoice_id,amount_cents:Number(remote.amount_cents),date:remote.refunded_at,reference:remote.reference}));
  });
 }
}


}
async function syncBankReconciliations(token:string,limit:number,result:SharedDesktopSyncResult){
 const canManage=await cloudPermission("accounting.manage",token),canView=await cloudPermission("accounting.view",token);
 if(!canManage&&!canView)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const localPayload=async(id:number)=>{
  const head=await q("SELECT * FROM reconciliations WHERE id=?",[id]);if(!head.length)throw new Error("The local bank reconciliation is missing.");
  const account=await sharedDomainMap("account",String(head[0].account_id));if(!account)throw new Error("Synchronise the bank account before its reconciliation.");
  const accountRows=await q("SELECT ccy FROM accounts WHERE id=?",[Number(head[0].account_id)]),currency=String(accountRows[0]?.ccy||"KES");
  const lines=await q("SELECT * FROM statement_lines WHERE recon_id=? ORDER BY date,ref,id",[id]);
  const amountTotal=lines.reduce((sum:number,line:any)=>sum+Number(line.amount_cents||0),0);
  const closing=Number(head[0].statement_cents),opening=closing-amountTotal;
  const normalized=[];
  for(const line of lines){
   let matched:string|null=null;
   if(line.ledger_line_id){const map=await sharedDomainMap("journal_line",String(line.ledger_line_id));if(!map)throw new Error("Synchronise the matching posted journal before this bank reconciliation.");matched=map.cloud_id;}
   normalized.push({date:String(line.date),description:String(line.description||""),reference:line.ref||null,amount_cents:Number(line.amount_cents),status:line.status==="Matched"?"Matched":line.status==="Ignored"?"Excluded":"Unmatched",matched_journal_line_id:matched});
  }
  normalized.sort((a:any,b:any)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {account_id:account.cloud_id,statement_date:String(head[0].statement_date),opening_balance_cents:opening,closing_balance_cents:closing,currency,lines:normalized};
 };
 if(canManage){
  const localRows=await q("SELECT id,status FROM reconciliations ORDER BY statement_date,id LIMIT ?",[limit]);
  for(const row of localRows){
   const key=String(row.id);if(!await sharedDomainDue("bank_reconciliation",key))continue;
   const map=await sharedDomainMap("bank_reconciliation",key);
   try{
    const payload=await localPayload(Number(row.id)),hash=await sharedDomainFingerprint(payload);
    if(!map){
     const existingHeaders=await api("/rest/v1/elitext_accounting_bank_reconciliations?select=id,account_id,statement_date,opening_balance_cents,closing_balance_cents,currency,status,version&organization_id=eq."+encodeURIComponent(org)+"&account_id=eq."+encodeURIComponent(payload.account_id)+"&statement_date=eq."+encodeURIComponent(payload.statement_date),{method:"GET"},token) as any[];
     if(!Array.isArray(existingHeaders)||existingHeaders.length>1)throw new Error("The cloud has an ambiguous bank reconciliation identity for this account and statement date.");
     let header:any;
     if(existingHeaders.length){
      header=existingHeaders[0];
      if(Number(header.opening_balance_cents)!==payload.opening_balance_cents||Number(header.closing_balance_cents)!==payload.closing_balance_cents||String(header.currency)!==payload.currency){
       await sharedDomainConflict("bank_reconciliation",key,"A cloud reconciliation already exists for this bank account and date with different statement balances. Neither copy was overwritten.");result.conflicts++;continue;
      }
     }else{
      const created=await api("/rest/v1/elitext_accounting_bank_reconciliations?select=id,account_id,statement_date,opening_balance_cents,closing_balance_cents,currency,status,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,account_id:payload.account_id,statement_date:payload.statement_date,opening_balance_cents:payload.opening_balance_cents,closing_balance_cents:payload.closing_balance_cents,currency:payload.currency,created_by:session!.user.id})},token) as any[];
      if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the bank reconciliation.");
      header=created[0];
     }
     const remoteId=String(header.id),localLines=await q("SELECT * FROM statement_lines WHERE recon_id=? ORDER BY date,ref,id",[Number(row.id)]);
     const localCandidates:any[]=[];
     for(const line of localLines){const journalMap=line.ledger_line_id?await sharedDomainMap("journal_line",String(line.ledger_line_id)):null;localCandidates.push({line,matched:journalMap?.cloud_id||null});}
     const existingLines=await apiPaged("/rest/v1/elitext_accounting_bank_statement_lines?select=id,statement_date,description,reference,amount_cents,matched_journal_line_id,status&organization_id=eq."+encodeURIComponent(org)+"&reconciliation_id=eq."+encodeURIComponent(remoteId),limit,token) as any[];
     if(!Array.isArray(existingLines))throw new Error("The existing cloud statement lines are invalid.");
     const unused=[...existingLines];let lineConflict=false;
     for(const remoteValue of payload.lines){
      const localIndex=localCandidates.findIndex((candidate:any)=>String(candidate.line.date)===remoteValue.date&&String(candidate.line.description||"")===remoteValue.description&&String(candidate.line.ref||"")===String(remoteValue.reference||"")&&Number(candidate.line.amount_cents)===remoteValue.amount_cents&&(candidate.line.status==="Matched"?"Matched":candidate.line.status==="Ignored"?"Excluded":"Unmatched")===remoteValue.status&&String(candidate.matched||"")===String(remoteValue.matched_journal_line_id||""));
      if(localIndex<0)throw new Error("A local bank statement line could not be matched to its canonical sync snapshot.");
      const localLine=localCandidates.splice(localIndex,1)[0].line,description=remoteValue.description||"Statement transaction";
      const matchIndex=unused.findIndex((line:any)=>String(line.statement_date)===remoteValue.date&&String(line.description)===description&&String(line.reference||"")===String(remoteValue.reference||"")&&Number(line.amount_cents)===remoteValue.amount_cents);
      let remoteLine:any;
      if(matchIndex>=0)remoteLine=unused.splice(matchIndex,1)[0];
      else{
       if(header.status!=="Draft")throw new Error("The cloud reconciliation is already completed and is missing a local statement line.");
       const createdLine=await api("/rest/v1/elitext_accounting_bank_statement_lines?select=id,status,statement_date,description,reference,amount_cents,matched_journal_line_id",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,reconciliation_id:remoteId,statement_date:remoteValue.date,description,reference:remoteValue.reference,amount_cents:remoteValue.amount_cents,status:remoteValue.status==="Excluded"?"Excluded":"Unmatched",created_by:session!.user.id})},token) as any[];
       if(!Array.isArray(createdLine)||createdLine.length!==1)throw new Error("The cloud did not confirm a bank statement line.");
       remoteLine=createdLine[0];
      }
      if(remoteLine.status==="Matched"){
       if(remoteValue.status!=="Matched"||String(remoteLine.matched_journal_line_id)!==String(remoteValue.matched_journal_line_id)){await sharedDomainConflict("bank_reconciliation",key,"A cloud statement line is already matched differently from the desktop. The match was not changed.");result.conflicts++;lineConflict=true;continue;}
      }else if(remoteValue.status==="Matched"){
       if(remoteLine.status==="Excluded"){await sharedDomainConflict("bank_reconciliation",key,"The cloud has excluded a statement line that the desktop has matched. The cloud exclusion was not overwritten.");result.conflicts++;lineConflict=true;continue;}
       if(!remoteValue.matched_journal_line_id)throw new Error("A matched bank statement line has no mapped posted journal line.");
       await api("/rest/v1/rpc/elitext_match_bank_statement_line",{method:"POST",body:JSON.stringify({p_organization_id:org,p_reconciliation_id:remoteId,p_statement_line_id:remoteLine.id,p_journal_line_id:remoteValue.matched_journal_line_id})},token);
      }else if(remoteValue.status==="Excluded"&&remoteLine.status==="Unmatched"){
       await api("/rest/v1/elitext_accounting_bank_statement_lines?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(remoteLine.id)+"&status=eq.Unmatched",{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({status:"Excluded"})},token);
       const confirmedExcluded=await api("/rest/v1/elitext_accounting_bank_statement_lines?select=id,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(remoteLine.id),{method:"GET"},token) as any[];
       if(!Array.isArray(confirmedExcluded)||confirmedExcluded.length!==1||confirmedExcluded[0].status!=="Excluded")throw new Error("The cloud did not confirm the excluded statement line.");
      }else if(remoteValue.status==="Unmatched"&&remoteLine.status==="Excluded"){
       await sharedDomainConflict("bank_reconciliation",key,"The cloud statement line is excluded while the desktop still marks it unmatched. Manual review is required.");result.conflicts++;lineConflict=true;continue;
      }
      await saveSharedDomainMap("bank_statement_line",String(localLine.id),String(remoteLine.id),1,await sharedDomainFingerprint(remoteValue));
     }
     if(lineConflict)continue;
     if(unused.length){await sharedDomainConflict("bank_reconciliation",key,"The cloud reconciliation contains statement lines that are absent from the desktop copy. Both statement histories were preserved.");result.conflicts++;continue;}
     if(row.status==="Done"&&header.status==="Draft"){
      if(payload.lines.some((line:any)=>line.status!=="Matched")){await sharedDomainConflict("bank_reconciliation",key,"The local reconciliation is complete but contains ignored or unmatched lines; the cloud requires every line to be matched.");result.conflicts++;continue;}
      const completed=await api("/rest/v1/rpc/elitext_complete_bank_reconciliation",{method:"POST",body:JSON.stringify({p_organization_id:org,p_reconciliation_id:remoteId})},token) as any;
      if(!completed||completed.status!=="Completed")throw new Error("The server did not confirm reconciliation completion.");
      header=completed;
     }
     const confirmedLines=await apiPaged("/rest/v1/elitext_accounting_bank_statement_lines?select=id,status,matched_journal_line_id&organization_id=eq."+encodeURIComponent(org)+"&reconciliation_id=eq."+encodeURIComponent(remoteId),limit,token) as any[];
     if(!Array.isArray(confirmedLines)||confirmedLines.length!==localLines.length)throw new Error("The complete cloud statement line set could not be confirmed.");
     await saveSharedDomainMap("bank_reconciliation",key,remoteId,Number(header.version||1),hash);
    }
   }catch(error){await sharedDomainFailure("bank_reconciliation",key,error);result.errors.push({entity:"bank_reconciliation",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
 if(canView){
  const remoteRows=await apiPaged("/rest/v1/elitext_accounting_bank_reconciliations?select=id,account_id,statement_date,opening_balance_cents,closing_balance_cents,currency,status,version,created_by,created_at,completed_at&organization_id=eq."+encodeURIComponent(org)+"&order=statement_date.asc&limit="+limit,limit,token) as any[];
  if(!Array.isArray(remoteRows))throw new Error("The cloud bank reconciliation list is invalid.");
  for(const remote of remoteRows){
   const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='bank_reconciliation' AND cloud_id=?",[org,device,remote.id]);
   try{
    const account=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='account' AND cloud_id=? AND sync_state='synced'",[org,device,remote.account_id]);
    if(!account.length)throw new Error("The bank account for this reconciliation is not mapped locally.");
    const lines=await apiPaged("/rest/v1/elitext_accounting_bank_statement_lines?select=id,statement_date,description,reference,amount_cents,matched_journal_line_id,status,created_at&organization_id=eq."+encodeURIComponent(org)+"&reconciliation_id=eq."+encodeURIComponent(remote.id)+"&order=statement_date.asc,created_at.asc,id.asc",limit,token) as any[];
    if(!Array.isArray(lines))throw new Error("The cloud bank statement lines are invalid.");
    const lineSortKey=(line:any)=>JSON.stringify({date:String(line.statement_date),description:String(line.description),reference:line.reference||null,amount_cents:Number(line.amount_cents),status:line.status==="Excluded"?"Excluded":line.status,matched_journal_line_id:line.matched_journal_line_id||null});
    lines.sort((a:any,b:any)=>lineSortKey(a).localeCompare(lineSortKey(b)));
    const payload={account_id:String(remote.account_id),statement_date:String(remote.statement_date),opening_balance_cents:Number(remote.opening_balance_cents),closing_balance_cents:Number(remote.closing_balance_cents),currency:String(remote.currency),lines:[] as any[]};
    for(const line of lines){
     let localLedgerLineId:number|null=null;
     if(line.matched_journal_line_id){
      const journalLine=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='journal_line' AND cloud_id=? AND sync_state='synced'",[org,device,line.matched_journal_line_id]);
      if(!journalLine.length)throw new Error("Download the matching posted journal before this completed reconciliation.");
      localLedgerLineId=Number(journalLine[0].local_key);
     }
     payload.lines.push({date:String(line.statement_date),description:String(line.description),reference:line.reference||null,amount_cents:Number(line.amount_cents),status:line.status==="Excluded"?"Ignored":line.status,matched_journal_line_id:line.matched_journal_line_id||null});
     line.localLedgerLineId=localLedgerLineId;
    }
    const hash=await sharedDomainFingerprint(payload);
    if(found.length){
     const localId=Number(found[0].local_key),map=await sharedDomainMap("bank_reconciliation",String(localId));
     if(!map||map.sync_state==="conflict")continue;
     const local=await localPayload(localId),localHash=await sharedDomainFingerprint(local),localHead=await q("SELECT status FROM reconciliations WHERE id=?",[localId]);
     const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type IN('bank_reconciliation','bank_statement_line') AND (local_key=? OR parent_local_key=?) AND status='pending' LIMIT 1",[org,device,String(localId),String(localId)]);
     if(hash===map.last_synced_fingerprint&&localHash===map.last_synced_fingerprint){
      if(remote.status==="Completed"&&String(localHead[0]?.status)!=="Done"){
       await sharedApplyLocal(()=>xs("UPDATE reconciliations SET status='Done',done_at=? WHERE id=?",[remote.completed_at||new Date().toISOString(),localId]));
      }else if(remote.status==="Draft"&&String(localHead[0]?.status)==="Done"){
       await sharedDomainConflict("bank_reconciliation",String(localId),"The desktop shows a completed reconciliation but the cloud is still Draft. Manual review is required.");result.conflicts++;continue;
      }
      await saveSharedDomainMap("bank_reconciliation",String(localId),String(remote.id),Number(remote.version),hash);
      continue;
     }
     if(pending.length||(hash!==map.last_synced_fingerprint&&localHash!==map.last_synced_fingerprint&&hash!==localHash)){
      await sharedDomainConflict("bank_reconciliation",String(localId),"The cloud statement or matching status changed while this desktop also has local reconciliation changes. Neither version was overwritten.");result.conflicts++;continue;
     }
     if(hash===localHash&&hash!==map.last_synced_fingerprint){
      await saveSharedDomainMap("bank_reconciliation",String(localId),String(remote.id),Number(remote.version),hash);
      continue;
     }
     if(localHash===map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint){
      await xs("BEGIN IMMEDIATE");
      try{
       await sharedApplyLocal(async()=>{
        for(let i=0;i<lines.length;i++){
         const line=lines[i],mappedLine=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='bank_statement_line' AND cloud_id=?",[org,device,line.id]);
         let localLineId:number;
         if(mappedLine.length)localLineId=Number(mappedLine[0].local_key);
         else{
          await xs("INSERT INTO statement_lines(recon_id,date,description,ref,amount_cents,ledger_line_id,status) VALUES(?,?,?,?,?,?,?)",[localId,line.statement_date,line.description,line.reference,line.amount_cents,line.localLedgerLineId,line.status==="Excluded"?"Ignored":line.status]);
          const createdLine=await q("SELECT last_insert_rowid() AS id");localLineId=Number(createdLine[0]?.id);
          if(!localLineId)throw new Error("A new cloud statement line could not be imported.");
          await saveSharedDomainMap("bank_statement_line",String(localLineId),String(line.id),1,await sharedDomainFingerprint(payload.lines[i]));
         }
         await xs("UPDATE statement_lines SET date=?,description=?,ref=?,amount_cents=?,ledger_line_id=?,status=? WHERE id=? AND recon_id=?",[line.statement_date,line.description,line.reference,line.amount_cents,line.localLedgerLineId,line.status==="Excluded"?"Ignored":line.status,localLineId,localId]);
         await saveSharedDomainMap("bank_statement_line",String(localLineId),String(line.id),1,await sharedDomainFingerprint(payload.lines[i]));
        }
        await xs("UPDATE reconciliations SET statement_cents=?,status=?,done_at=? WHERE id=?",[remote.closing_balance_cents,remote.status==="Completed"?"Done":"Draft",remote.completed_at||null,localId]);
       });
       await xs("COMMIT");
      }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
      await saveSharedDomainMap("bank_reconciliation",String(localId),String(remote.id),Number(remote.version),hash);
     }else if(hash===map.last_synced_fingerprint&&localHash!==map.last_synced_fingerprint){
      await sharedDomainConflict("bank_reconciliation",String(localId),"Local bank reconciliation edits cannot overwrite the cloud matching workflow. Review the cloud matches and restore or correct the local statement.");result.conflicts++;
     }
     continue;
    }
    const duplicate=await q("SELECT id FROM reconciliations WHERE account_id=? AND statement_date=? AND statement_cents=?",[Number(account[0].local_key),remote.statement_date,remote.closing_balance_cents]);
    if(duplicate.length){result.errors.push({entity:"bank_reconciliation",localId:String(duplicate[0].id),message:"A local reconciliation matches the cloud statement date and closing balance but has no mapping. Manual identity review is required."});continue;}
    await xs("BEGIN IMMEDIATE");
    try{
     await sharedApplyLocal(async()=>{
      await xs("INSERT INTO reconciliations(account_id,statement_date,statement_cents,status,by_user,created_at,done_at) VALUES(?,?,?,?,?,?,?)",[Number(account[0].local_key),remote.statement_date,remote.closing_balance_cents,remote.status==="Completed"?"Done":"Draft",remote.created_by||"cloud",remote.created_at,remote.completed_at||null]);
      const inserted=await q("SELECT last_insert_rowid() AS id"),localId=Number(inserted[0]?.id);if(!localId)throw new Error("Downloaded reconciliation could not be created locally.");
      for(let i=0;i<lines.length;i++){
       const line=lines[i],localLedgerLineId=line.localLedgerLineId;
       await xs("INSERT INTO statement_lines(recon_id,date,description,ref,amount_cents,ledger_line_id,status) VALUES(?,?,?,?,?,?,?)",[localId,line.statement_date,line.description,line.reference,line.amount_cents,localLedgerLineId,line.status==="Excluded"?"Ignored":line.status]);
       const localLine=await q("SELECT last_insert_rowid() AS id");
       await saveSharedDomainMap("bank_statement_line",String(localLine[0].id),String(line.id),1,await sharedDomainFingerprint(payload.lines[i]));
      }
      await saveSharedDomainMap("bank_reconciliation",String(localId),String(remote.id),Number(remote.version),hash);
     });
     await xs("COMMIT");
    }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
   }catch(error){result.errors.push({entity:"bank_reconciliation",localId:String(remote.id),message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
}


async function syncPayrollRuns(token:string,limit:number,result:SharedDesktopSyncResult){
 const canPrepare=await cloudPermission("payroll.prepare",token);
 const canApprove=await cloudPermission("payroll.approve",token),canApproveL1=await cloudPermission("payroll.approve_l1",token);
 const canView=canPrepare||await cloudPermission("payroll.view",token)||canApprove||canApproveL1||await cloudPermission("payroll.pay",token)||await cloudPermission("payroll.config",token);
 const canPay=await cloudPermission("payroll.pay",token);
 const canAccountingPost=await cloudPermission("accounting.post",token);
 if(!canPrepare&&!canView&&!canApprove&&!canApproveL1&&!canPay)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const localSlipPayload=async(runId:number)=>{
  const rows=await q("SELECT * FROM payslips WHERE run_id=? ORDER BY employee_id",[runId]),out:any[]=[];
  for(const row of rows){
   const employee=await sharedDomainMap("employee",String(row.employee_id));if(!employee)throw new Error("Synchronise every employee before the payroll run.");
   let flags:any=[];try{flags=JSON.parse(String(row.flags||"[]"));}catch{throw new Error("A payslip contains invalid calculation flags.");}
   out.push({employee_id:employee.cloud_id,basic_cents:Number(row.basic_cents),allowances_cents:Number(row.allowances_cents),piece_cents:Number(row.piece_cents),bonus_cents:Number(row.bonus_cents),overtime_cents:Number(row.overtime_cents),gross_cents:Number(row.gross_cents),nssf_cents:Number(row.nssf_cents),nssf_employer_cents:Number(row.nssf_er_cents),shif_cents:Number(row.shif_cents),ahl_cents:Number(row.ahl_cents),ahl_employer_cents:Number(row.ahl_er_cents),nita_cents:Number(row.nita_cents),taxable_cents:Number(row.taxable_cents),tax_cents:Number(row.tax_cents),relief_cents:Number(row.relief_cents),paye_cents:Number(row.paye_cents),other_deductions_cents:Number(row.other_ded_cents),net_cents:Number(row.net_cents),employer_cost_cents:Number(row.employer_cost_cents),flags});
  }
  return out;
 };
 const fingerprint=(period:string,paramsId:string,required:number,slips:any[])=>sharedDomainFingerprint({period,parameters_id:paramsId,required_approvals:required,slips:[...slips].sort((a,b)=>String(a.employee_id).localeCompare(String(b.employee_id)))});
 if(canPrepare||canApprove||canApproveL1||canPay){
  const localRuns=await q("SELECT * FROM payroll_runs ORDER BY period LIMIT ?",[limit]);
  for(const run of localRuns){
   const key=String(run.id),runDue=await sharedDomainDue("payroll_run",key);
   const map=await sharedDomainMap("payroll_run",key);
   if(!map&&!canPrepare)continue;
   if(map?.sync_state==="conflict")continue;
   let cloudRunId=map?.cloud_id||"";
   const pendingRunEvents=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='payroll_run' AND local_key=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) LIMIT 1",[org,device,key]);
   const localSlipIds=await q("SELECT id FROM payslips WHERE run_id=?",[Number(run.id)]);let hasPendingSlipEvent=false;
   for(const slip of localSlipIds){if(await sharedDomainDue("payslip",String(slip.id))){const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='payslip' AND local_key=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) LIMIT 1",[org,device,String(slip.id)]);if(pending.length){hasPendingSlipEvent=true;break;}}}
   if(!runDue&&!hasPendingSlipEvent)continue;
   if(map&&!pendingRunEvents.length&&!hasPendingSlipEvent)continue;
   const canPushRunStatus=runDue&&(!map||pendingRunEvents.length>0);
   try{
    let params=await sharedDomainMap("payroll_parameter",String(run.params_from)),parameterCloudId=params?.cloud_id||"";
    if(!parameterCloudId&&map){
     const existingRun=await api("/rest/v1/elitext_payroll_runs?select=id,parameters_id&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
     if(Array.isArray(existingRun)&&existingRun.length===1)parameterCloudId=String(existingRun[0].parameters_id||"");
    }
    if(!parameterCloudId)throw new Error("Synchronise the effective-dated statutory parameters before preparing a new payroll run.");
    const slips=await localSlipPayload(Number(run.id)),hash=await fingerprint(String(run.period),parameterCloudId,Number(run.required_levels||1),slips);
    if(!map){
     const existingRuns=await api("/rest/v1/elitext_payroll_runs?select=id,parameters_id,version,status,required_approvals&organization_id=eq."+encodeURIComponent(org)+"&period=eq."+encodeURIComponent(String(run.period)),{method:"GET"},token) as any[];
     if(!Array.isArray(existingRuns)||existingRuns.length>1)throw new Error("The cloud payroll period has an ambiguous run identity.");
     let remoteRun:any;
     if(existingRuns.length){
      remoteRun=existingRuns[0];
      if(String(remoteRun.parameters_id)!==String(parameterCloudId)||Number(remoteRun.required_approvals)!==Math.max(1,Math.min(2,Number(run.required_levels||1)))){
       await sharedDomainConflict("payroll_run",key,"A cloud payroll run already exists for this period with different statutory parameters or approval levels. Neither run was overwritten.");result.conflicts++;continue;
      }
      const remoteSlips=await apiPaged("/rest/v1/elitext_payroll_slips?select=id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remoteRun.id),limit,token) as any[];
      const remoteHash=await fingerprint(String(run.period),String(remoteRun.parameters_id),Number(remoteRun.required_approvals),remoteSlips.map((s:any)=>({employee_id:String(s.employee_id),basic_cents:Number(s.basic_cents),allowances_cents:Number(s.allowances_cents),piece_cents:Number(s.piece_cents),bonus_cents:Number(s.bonus_cents),overtime_cents:Number(s.overtime_cents),gross_cents:Number(s.gross_cents),nssf_cents:Number(s.nssf_cents),nssf_employer_cents:Number(s.nssf_employer_cents),shif_cents:Number(s.shif_cents),ahl_cents:Number(s.ahl_cents),ahl_employer_cents:Number(s.ahl_employer_cents),nita_cents:Number(s.nita_cents),taxable_cents:Number(s.taxable_cents),tax_cents:Number(s.tax_cents),relief_cents:Number(s.relief_cents),paye_cents:Number(s.paye_cents),other_deductions_cents:Number(s.other_deductions_cents),net_cents:Number(s.net_cents),employer_cost_cents:Number(s.employer_cost_cents),flags:s.flags||[]})));
      if(remoteHash!==hash){await sharedDomainConflict("payroll_run",key,"A cloud payroll run already exists for this period with different payslip calculations. The existing payroll was preserved.");result.conflicts++;continue;}
      cloudRunId=String(remoteRun.id);
     }else{
      const created=await api("/rest/v1/rpc/elitext_create_payroll_run",{method:"POST",body:JSON.stringify({p_organization_id:org,p_period:String(run.period),p_parameters_id:params.cloud_id,p_required_approvals:Math.max(1,Math.min(2,Number(run.required_levels||1))),p_slips:slips})},token) as string;
      if(typeof created!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(created))throw new Error("The server-side payroll preparation workflow returned an invalid ID.");
      cloudRunId=created;
      const confirmed=await api("/rest/v1/elitext_payroll_runs?select=id,parameters_id,version,status,required_approvals&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(created),{method:"GET"},token) as any[];
      if(!Array.isArray(confirmed)||confirmed.length!==1)throw new Error("The prepared payroll run could not be confirmed.");
      remoteRun=confirmed[0];
     }
     await saveSharedDomainMap("payroll_run",key,cloudRunId,Number(remoteRun.version),hash);
     const remoteSlips=await apiPaged("/rest/v1/elitext_payroll_slips?select=id,employee_id&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(cloudRunId),limit,token) as any[];
     const localRows=await q("SELECT id,employee_id FROM payslips WHERE run_id=?",[Number(run.id)]);
     if(!Array.isArray(remoteSlips)||remoteSlips.length!==localRows.length)throw new Error("The prepared payroll slip count does not match the local run.");
     for(const local of localRows){const emp=await sharedDomainMap("employee",String(local.employee_id)),remoteSlip=remoteSlips.find((s:any)=>s.employee_id===emp?.cloud_id);if(!remoteSlip)throw new Error("A prepared payslip could not be mapped to its employee.");await saveSharedDomainMap("payslip",String(local.id),String(remoteSlip.id),1,await sharedDomainFingerprint({run:cloudRunId,employee:emp!.cloud_id}));}
    }else if(map.sync_state!=="conflict"&&hash!==map.last_synced_fingerprint){
     const remoteRun=await api("/rest/v1/elitext_payroll_runs?select=id,parameters_id,version,status,required_approvals&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
     if(!Array.isArray(remoteRun)||remoteRun.length!==1)throw new Error("The mapped cloud payroll run is missing.");
     const remoteSlips=await apiPaged("/rest/v1/elitext_payroll_slips?select=employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(map.cloud_id),limit,token) as any[];
     const remoteHash=await fingerprint(String(run.period),String(remoteRun[0].parameters_id),Number(remoteRun[0].required_approvals),remoteSlips.map((s:any)=>({employee_id:String(s.employee_id),basic_cents:Number(s.basic_cents),allowances_cents:Number(s.allowances_cents),piece_cents:Number(s.piece_cents),bonus_cents:Number(s.bonus_cents),overtime_cents:Number(s.overtime_cents),gross_cents:Number(s.gross_cents),nssf_cents:Number(s.nssf_cents),nssf_employer_cents:Number(s.nssf_employer_cents),shif_cents:Number(s.shif_cents),ahl_cents:Number(s.ahl_cents),ahl_employer_cents:Number(s.ahl_employer_cents),nita_cents:Number(s.nita_cents),taxable_cents:Number(s.taxable_cents),tax_cents:Number(s.tax_cents),relief_cents:Number(s.relief_cents),paye_cents:Number(s.paye_cents),other_deductions_cents:Number(s.other_deductions_cents),net_cents:Number(s.net_cents),employer_cost_cents:Number(s.employer_cost_cents),flags:s.flags||[]})));
     if(remoteHash===hash)await saveSharedDomainMap("payroll_run",key,map.cloud_id,Number(remoteRun[0].version),hash);
     else{await sharedDomainConflict("payroll_run",key,"Prepared payroll calculations are immutable. Local and cloud payslip calculations still differ; create a correcting run rather than overwriting either record.");result.conflicts++;continue;}
    }
    if(map)cloudRunId=map.cloud_id;
    if(map?.sync_state==='conflict')continue;
    if(canPrepare&&canPushRunStatus&&(run.status==="Reviewed"||run.status==="Approved"||run.status==="Paid")){
     const localReviewer=String(run.reviewed_by||"");
     const identity=await q("SELECT email FROM users WHERE username=?",[localReviewer]);
     if(!identity.length||String(identity[0].email||"").toLowerCase()!==String(session!.user.email||"").toLowerCase()){
      await sharedDomainConflict("payroll_run",key,"The desktop review was performed by a different user. It has not been attributed to the current cloud user; review this run in the cloud.");result.conflicts++;
     }else{
      const remote=await api("/rest/v1/elitext_payroll_runs?select=id,version,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(cloudRunId),{method:"GET"},token) as any[];
      if(Array.isArray(remote)&&remote.length===1&&remote[0].status==="Prepared"){
       const reviewed=await api("/rest/v1/rpc/elitext_review_payroll_run",{method:"POST",body:JSON.stringify({p_organization_id:org,p_run_id:remote[0].id,p_expected_version:remote[0].version})},token) as any;
       await saveSharedDomainMap("payroll_run",key,String(remote[0].id),Number(reviewed.version),hash);
      }
     }
    }
    if(canPushRunStatus&&(canApprove||canApproveL1)&&["Reviewed","Approved","Paid","Cancelled"].includes(String(run.status))){
     const approvals=await q("SELECT level,decision,by_user FROM approval_steps WHERE kind='payroll' AND ref_id=? ORDER BY level",[Number(run.id)]);
     const remoteApprovals=await apiPaged("/rest/v1/elitext_payroll_approvals?select=id,level,decision,decided_by&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(cloudRunId)+"&order=level.asc&limit="+limit,limit,token) as any[];
     if(!Array.isArray(remoteApprovals))throw new Error("The cloud payroll approval history is invalid.");
     for(const approval of approvals){
      const level=Number(approval.level),decision=String(approval.decision||"Approved"),existing=remoteApprovals.find((item:any)=>Number(item.level)===level);
      if(existing){
       if(String(existing.decision)!==decision){await sharedDomainConflict("payroll_run",key,"The desktop and cloud contain different decisions for payroll approval level "+level+". Neither approval was overwritten.");result.conflicts++;break;}
       continue;
      }
      const actor=String(approval.by_user||""),identity=actor?await q("SELECT email FROM users WHERE username=?",[actor]):[];
      if(!identity.length||String(identity[0].email||"").toLowerCase()!==String(session!.user.email||"").toLowerCase()){
       await sharedDomainConflict("payroll_run",key,"Payroll approval level "+level+" was performed by another user. Sign in as that approver to record the same decision in the cloud.");result.conflicts++;break;
      }
      const expectedLevel=remoteApprovals.length+1;
      if(level!==expectedLevel){await sharedDomainConflict("payroll_run",key,"Payroll approval level "+level+" cannot be replayed before level "+expectedLevel+" is recorded in the cloud.");result.conflicts++;break;}
      const permissionForLevel=Number(run.required_levels||1)===2&&level===1?canApproveL1:canApprove;
      if(!permissionForLevel){result.errors.push({entity:"payroll_approval",localId:key,message:level===1?"This approval needs payroll.approve_l1 permission.":"Final payroll approval needs payroll.approve permission."});break;}
      const remote=await api("/rest/v1/elitext_payroll_runs?select=id,version,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(cloudRunId),{method:"GET"},token) as any[];
      if(!Array.isArray(remote)||remote.length!==1||remote[0].status!=="Reviewed"){result.errors.push({entity:"payroll_approval",localId:key,message:"The cloud payroll run is not awaiting this approval level. Synchronise its review and earlier approvals first."});break;}
      const approved=await api("/rest/v1/rpc/elitext_approve_payroll_run",{method:"POST",body:JSON.stringify({p_organization_id:org,p_run_id:remote[0].id,p_expected_version:remote[0].version,p_decision:decision,p_note:"Approval synced from desktop after verifying the original local approver"})},token) as any;
      if(!approved||!Number.isFinite(Number(approved.version)))throw new Error("The cloud did not confirm the payroll approval.");
      remoteApprovals.push({level,decision,decided_by:session!.user.id});
      await saveSharedDomainMap("payroll_run",key,String(remote[0].id),Number(approved.version),hash);
     }
    }
    if((run.status==="Paid"||hasPendingSlipEvent)&&!canPay){await sharedDomainConflict("payroll_run",key,"Payroll payment history requires payroll.pay permission and has not been synchronised.");result.conflicts++;}
    if((run.status==="Paid"||hasPendingSlipEvent)&&canPay){
     const remoteSlips=await apiPaged("/rest/v1/elitext_payroll_slips?select=id,payment_status&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(cloudRunId),limit,token) as any[];
     const localPaid=await q("SELECT id,pay_ref,status FROM payslips WHERE run_id=? AND status='Paid'",[Number(run.id)]);
     for(const local of localPaid){
      const slipMap=await sharedDomainMap("payslip",String(local.id)),remoteSlip=remoteSlips?.find((s:any)=>s.id===slipMap?.cloud_id);
      if(remoteSlip&&remoteSlip.payment_status==="Unpaid"){
       if(!String(local.pay_ref||"").trim())throw new Error("A paid desktop payslip has no payment reference.");
       await api("/rest/v1/rpc/elitext_mark_payroll_slip_paid",{method:"POST",body:JSON.stringify({p_organization_id:org,p_slip_id:remoteSlip.id,p_reference:String(local.pay_ref)})},token);
      }
     }
    }
    // When this desktop's own payroll journal is already in the cloud ledger, posting the
    // server's payroll journal as well would record the same payroll twice.
    const ownJournal=await q("SELECT m.cloud_id FROM journal_entries je JOIN sync_shared_record_map m ON m.entity_type='journal_entry' AND m.local_key=CAST(je.id AS TEXT) WHERE m.organization_id=? AND m.device_id=? AND m.sync_state='synced' AND je.source='payroll_accrual' AND je.source_id=? AND je.status='posted' LIMIT 1",[org,device,String(run.id)]);
    if(canAccountingPost&&!ownJournal.length){
     const cloudState=await api("/rest/v1/elitext_payroll_runs?select=id,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(cloudRunId),{method:"GET"},token) as any[];
     if(!Array.isArray(cloudState)||cloudState.length!==1)throw new Error("The cloud payroll status could not be verified before ledger posting.");
     if(["Approved","Paid"].includes(String(cloudState[0].status))){
      await api("/rest/v1/rpc/elitext_post_payroll_to_ledger",{method:"POST",body:JSON.stringify({p_organization_id:org,p_run_id:cloudRunId})},token);
      const posted=await api("/rest/v1/elitext_payroll_run_journals?select=journal_id&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(cloudRunId),{method:"GET"},token) as any[];
      if(!Array.isArray(posted)||posted.length!==1)throw new Error("The payroll ledger posting was not confirmed.");
     }
    }
    if(run.remitted_at&&run.remit_ref&&canPay){
     const totals=await q("SELECT COALESCE(SUM(paye_cents),0) paye,COALESCE(SUM(nssf_cents+nssf_er_cents),0) nssf,COALESCE(SUM(shif_cents),0) shif,COALESCE(SUM(ahl_cents+ahl_er_cents),0) ahl,COALESCE(SUM(nita_cents),0) nita FROM payslips WHERE run_id=?",[Number(run.id)]);
     for(const type of ["PAYE","NSSF","SHIF","AHL","NITA"]){
      const amount=Number(totals[0][type.toLowerCase()]||0);if(amount<=0)continue;
      const reference=String(run.remit_ref)+"-"+type;
      const existing=await api("/rest/v1/elitext_payroll_remittances?select=id,amount_cents,paid_at,reference&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(cloudRunId)+"&contribution_type=eq."+type,{method:"GET"},token) as any[];
      if(Array.isArray(existing)&&existing.length){if(Number(existing[0].amount_cents)!==amount||String(existing[0].paid_at)!==String(run.remitted_at)||String(existing[0].reference)!==reference)result.errors.push({entity:"payroll_remittance",localId:key,message:"A cloud statutory remittance differs from the desktop record for "+type+"."});}
      else await api("/rest/v1/rpc/elitext_record_payroll_remittance",{method:"POST",body:JSON.stringify({p_organization_id:org,p_run_id:cloudRunId,p_type:type,p_amount_cents:amount,p_paid_at:String(run.remitted_at),p_reference:reference})},token);
     }
    }
   }catch(error){await sharedDomainFailure("payroll_run",key,error);for(const slip of localSlipIds)await sharedDomainFailure("payslip",String(slip.id),error);result.errors.push({entity:"payroll_run",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
 if(canView){
  const remoteRuns=await apiPaged("/rest/v1/elitext_payroll_runs?select=id,period,parameters_id,status,required_approvals,gross_total_cents,net_total_cents,employer_cost_total_cents,prepared_by,prepared_at,reviewed_by,reviewed_at,approved_by,approved_at,paid_at,version,created_at,parameters_effective_from&organization_id=eq."+encodeURIComponent(org)+"&order=period.asc&limit="+limit,limit,token) as any[];
  if(!Array.isArray(remoteRuns))throw new Error("The cloud payroll run list is invalid.");
  for(const remote of remoteRuns){
   const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='payroll_run' AND cloud_id=?",[org,device,remote.id]);
   if(found.length){
    const localKey=String(found[0].local_key),localRun=(await q("SELECT * FROM payroll_runs WHERE id=?",[Number(found[0].local_key)]))[0],runMap=await sharedDomainMap("payroll_run",localKey);
    if(!localRun||!runMap||runMap.sync_state==="conflict")continue;
    try{
     const pendingRun=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='payroll_run' AND local_key=? AND status='pending' LIMIT 1",[org,device,localKey]);
     if(pendingRun.length)continue;
     const localSlipRows=await q("SELECT id FROM payslips WHERE run_id=?",[Number(localKey)]);let hasPendingSlip=false;
     for(const slip of localSlipRows){const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='payslip' AND local_key=? AND status='pending' LIMIT 1",[org,device,String(slip.id)]);if(pending.length){hasPendingSlip=true;break;}}
     if(hasPendingSlip)continue;
     const paramsMap=await sharedDomainMap("payroll_parameter",String(localRun.params_from));if(!paramsMap)throw new Error("The local payroll parameter mapping is missing.");
     const localSlips=await localSlipPayload(Number(localKey)),localHash=await fingerprint(String(localRun.period),paramsMap.cloud_id,Number(localRun.required_levels||1),localSlips);
     const remoteSlips=await apiPaged("/rest/v1/elitext_payroll_slips?select=id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags,payment_status,paid_at,payment_reference,version&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remote.id),limit,token) as any[];
     if(!Array.isArray(remoteSlips)||!remoteSlips.length)throw new Error("The mapped cloud payroll run has no readable payslips.");
     const remoteHash=await fingerprint(String(remote.period),String(remote.parameters_id),Number(remote.required_approvals),remoteSlips.map((s:any)=>({employee_id:String(s.employee_id),basic_cents:Number(s.basic_cents),allowances_cents:Number(s.allowances_cents),piece_cents:Number(s.piece_cents),bonus_cents:Number(s.bonus_cents),overtime_cents:Number(s.overtime_cents),gross_cents:Number(s.gross_cents),nssf_cents:Number(s.nssf_cents),nssf_employer_cents:Number(s.nssf_employer_cents),shif_cents:Number(s.shif_cents),ahl_cents:Number(s.ahl_cents),ahl_employer_cents:Number(s.ahl_employer_cents),nita_cents:Number(s.nita_cents),taxable_cents:Number(s.taxable_cents),tax_cents:Number(s.tax_cents),relief_cents:Number(s.relief_cents),paye_cents:Number(s.paye_cents),other_deductions_cents:Number(s.other_deductions_cents),net_cents:Number(s.net_cents),employer_cost_cents:Number(s.employer_cost_cents),flags:s.flags||[]})));
     if(localHash!==runMap.last_synced_fingerprint||remoteHash!==runMap.last_synced_fingerprint){await sharedDomainConflict("payroll_run",localKey,"Payroll calculations changed on one side after initial sync. The run was preserved for manual review.");result.conflicts++;continue;}
     const approvals=await apiPaged("/rest/v1/elitext_payroll_approvals?select=level,decision,note,decided_by,decided_at&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remote.id)+"&order=level.asc",limit,token) as any[];
     const remittances=await apiPaged("/rest/v1/elitext_payroll_remittances?select=paid_at,reference&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remote.id)+"&order=paid_at.desc",limit,token) as any[];
     const localStatus=remote.status==="Prepared"?"Draft":String(remote.status),currentLevel=approvals.length?Math.max(...approvals.map((a:any)=>Number(a.level))):0;
     await sharedApplyLocal(async()=>{
      await xs("UPDATE payroll_runs SET status=?,prepared_by=?,prepared_at=?,reviewed_by=?,reviewed_at=?,approved_by=?,approved_at=?,current_level=? WHERE id=?",[localStatus,remote.prepared_by,remote.prepared_at,remote.reviewed_by,remote.reviewed_at,remote.approved_by,remote.approved_at,currentLevel,Number(localKey)]);
      for(const slip of remoteSlips){
       const slipMap=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='payslip' AND cloud_id=? AND sync_state='synced'",[org,device,slip.id]);
       if(!slipMap.length)throw new Error("A mapped payroll slip is missing its local identity.");
       await xs("UPDATE payslips SET status=?,paid_at=?,pay_ref=? WHERE id=?",[slip.payment_status,slip.paid_at,slip.payment_reference,Number(slipMap[0].local_key)]);
       await saveSharedDomainMap("payslip",String(slipMap[0].local_key),String(slip.id),Number(slip.version||1),await sharedDomainFingerprint({run:String(remote.id),employee:String(slip.employee_id)}));
      }
      for(const approval of approvals){
       const exists=await q("SELECT id FROM approval_steps WHERE kind='payroll' AND ref_id=? AND level=? AND decision=? AND by_user=?",[Number(localKey),approval.level,approval.decision,String(approval.decided_by)]);
       if(!exists.length)await xs("INSERT INTO approval_steps(kind,ref_id,level,decision,by_user,note,at) VALUES('payroll',?,?,?,?,?,?)",[Number(localKey),approval.level,approval.decision,String(approval.decided_by),approval.note||null,approval.decided_at]);
      }
      if(remittances.length){const reference=String(remittances[0].reference||"").replace(/-(PAYE|NSSF|SHIF|AHL|NITA)$/,"");await xs("UPDATE payroll_runs SET remitted_at=?,remit_ref=? WHERE id=?",[remittances[0].paid_at,reference,Number(localKey)]);}
     });
     await saveSharedDomainMap("payroll_run",localKey,String(remote.id),Number(remote.version),remoteHash);
    }catch(error){result.errors.push({entity:"payroll_run",localId:localKey,message:String((error as Error)?.message||error).slice(0,500)});}
    continue;
   }
   if(remote.status==="Cancelled"){result.errors.push({entity:"payroll_run",localId:String(remote.id),message:"Cancelled cloud payroll runs are retained in the cloud and are not imported into the local active payroll history."});continue;}
   try{
    const param=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='payroll_parameter' AND cloud_id=?",[org,device,remote.parameters_id]);
    if(!param.length)throw new Error("Download the statutory parameter set before the payroll run.");
    const remoteSlips=await apiPaged("/rest/v1/elitext_payroll_slips?select=id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_employer_cents,shif_cents,ahl_cents,ahl_employer_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_deductions_cents,net_cents,employer_cost_cents,flags,payment_status,paid_at,payment_reference&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remote.id),limit,token) as any[];
    if(!Array.isArray(remoteSlips)||!remoteSlips.length)throw new Error("The cloud payroll run has no readable payslips.");
    const employees:any[]=[];
    for(const slip of remoteSlips){const employee=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=? AND sync_state='synced'",[org,device,slip.employee_id]);if(!employee.length)throw new Error("Download all employees before importing the payroll run.");employees.push(Number(employee[0].local_key));}
    const localStatus=remote.status==="Prepared"?"Draft":remote.status;
    await xs("BEGIN IMMEDIATE");
    try{
     await sharedApplyLocal(async()=>{
      await xs("INSERT INTO payroll_runs(period,status,params_from,prepared_by,prepared_at,reviewed_by,reviewed_at,approved_by,approved_at,remitted_at,remit_ref,required_levels,current_level,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",[remote.period,localStatus,String(param[0].local_key),remote.prepared_by,remote.prepared_at,remote.reviewed_by,remote.reviewed_at,remote.approved_by,remote.approved_at,null,null,remote.required_approvals,0,remote.created_at]);
      const inserted=await q("SELECT last_insert_rowid() AS id"),localRunId=Number(inserted[0]?.id);if(!localRunId)throw new Error("Downloaded payroll run could not be created locally.");
      for(let i=0;i<remoteSlips.length;i++){
       const slip=remoteSlips[i],values=[localRunId,employees[i],slip.basic_cents,slip.allowances_cents,slip.piece_cents,slip.bonus_cents,slip.overtime_cents,slip.gross_cents,slip.nssf_cents,slip.nssf_employer_cents,slip.shif_cents,slip.ahl_cents,slip.ahl_employer_cents,slip.nita_cents,slip.taxable_cents,slip.tax_cents,slip.relief_cents,slip.paye_cents,slip.other_deductions_cents,slip.net_cents,slip.employer_cost_cents,JSON.stringify(slip.flags||[]),slip.payment_status,slip.paid_at,slip.payment_reference];
       await xs("INSERT INTO payslips(run_id,employee_id,basic_cents,allowances_cents,piece_cents,bonus_cents,overtime_cents,gross_cents,nssf_cents,nssf_er_cents,shif_cents,ahl_cents,ahl_er_cents,nita_cents,taxable_cents,tax_cents,relief_cents,paye_cents,other_ded_cents,net_cents,employer_cost_cents,flags,status,paid_at,pay_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",values);
       const localSlip=await q("SELECT last_insert_rowid() AS id");
       await saveSharedDomainMap("payslip",String(localSlip[0].id),String(slip.id),1,await sharedDomainFingerprint({run:String(remote.id),employee:String(slip.employee_id)}));
      }
      const approvals=await api("/rest/v1/elitext_payroll_approvals?select=level,decision,note,decided_by,decided_at&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remote.id)+"&order=level.asc",{method:"GET"},token) as any[];
      if(Array.isArray(approvals)){
       for(const approval of approvals){
        const existingApproval=await q("SELECT id FROM approval_steps WHERE kind='payroll' AND ref_id=? AND level=? AND decision=? AND by_user=?",[localRunId,approval.level,approval.decision,String(approval.decided_by)]);
        if(!existingApproval.length)await xs("INSERT INTO approval_steps(kind,ref_id,level,decision,by_user,note,at) VALUES('payroll',?,?,?,?,?,?)",[localRunId,approval.level,approval.decision,String(approval.decided_by),approval.note||null,approval.decided_at]);
       }
       if(approvals.length)await xs("UPDATE payroll_runs SET current_level=? WHERE id=?",[Math.max(...approvals.map((a:any)=>Number(a.level))),localRunId]);
      }
      const remittances=await api("/rest/v1/elitext_payroll_remittances?select=paid_at,reference&organization_id=eq."+encodeURIComponent(org)+"&run_id=eq."+encodeURIComponent(remote.id)+"&order=paid_at.desc",{method:"GET"},token) as any[];
      if(Array.isArray(remittances)&&remittances.length){
       const reference=String(remittances[0].reference||"").replace(/-(PAYE|NSSF|SHIF|AHL|NITA)$/,"");
       await xs("UPDATE payroll_runs SET remitted_at=?,remit_ref=? WHERE id=?",[remittances[0].paid_at,reference,localRunId]);
      }
      await saveSharedDomainMap("payroll_run",String(localRunId),String(remote.id),Number(remote.version),await fingerprint(String(remote.period),String(remote.parameters_id),Number(remote.required_approvals),remoteSlips.map((s:any)=>({employee_id:s.employee_id,basic_cents:Number(s.basic_cents),allowances_cents:Number(s.allowances_cents),piece_cents:Number(s.piece_cents),bonus_cents:Number(s.bonus_cents),overtime_cents:Number(s.overtime_cents),gross_cents:Number(s.gross_cents),nssf_cents:Number(s.nssf_cents),nssf_employer_cents:Number(s.nssf_employer_cents),shif_cents:Number(s.shif_cents),ahl_cents:Number(s.ahl_cents),ahl_employer_cents:Number(s.ahl_employer_cents),nita_cents:Number(s.nita_cents),taxable_cents:Number(s.taxable_cents),tax_cents:Number(s.tax_cents),relief_cents:Number(s.relief_cents),paye_cents:Number(s.paye_cents),other_deductions_cents:Number(s.other_deductions_cents),net_cents:Number(s.net_cents),employer_cost_cents:Number(s.employer_cost_cents),flags:s.flags||[]}))));
     });
     await xs("COMMIT");
    }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
   }catch(error){result.errors.push({entity:"payroll_run",localId:String(remote.id),message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
}


async function syncPayrollParameters(token:string,limit:number,result:SharedDesktopSyncResult){
 const canPrepare=await cloudPermission("payroll.prepare",token),canConfigure=await cloudPermission("payroll.config",token);
 if(!canPrepare&&!canConfigure)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const localGroups=await q("SELECT effective_from FROM payroll_params GROUP BY effective_from ORDER BY effective_from LIMIT ?",[limit]);
 const toParameters=async(eff:string)=>{
  const rows=await q("SELECT key,value FROM payroll_params WHERE effective_from=? ORDER BY key",[eff]),parameters:any={};
  for(const row of rows){try{parameters[String(row.key)]=JSON.parse(String(row.value));}catch{throw new Error("Invalid local payroll parameter JSON for "+eff+" / "+row.key);}}
  return parameters;
 };
 for(const group of localGroups){
  const key=String(group.effective_from);if(!await sharedDomainDue("payroll_parameter",key))continue;
  const map=await sharedDomainMap("payroll_parameter",key);
  try{
   const parameters=await toParameters(key),value={effective_from:key,parameters},hash=await sharedDomainFingerprint(value);
   if(!map&&canConfigure){
    const existing=await api("/rest/v1/elitext_payroll_parameters?select=id,version,effective_from,parameters&organization_id=eq."+encodeURIComponent(org)+"&effective_from=eq."+encodeURIComponent(key),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The cloud payroll parameter lookup is invalid.");
    if(existing.length){
     const r=existing[0],remoteHash=await sharedDomainFingerprint({effective_from:String(r.effective_from),parameters:r.parameters});
     await saveSharedDomainMap("payroll_parameter",key,String(r.id),Number(r.version),remoteHash);
     if(remoteHash!==hash){await sharedDomainConflict("payroll_parameter",key,"Payroll parameters already exist in the cloud with different effective-date values.");result.conflicts++;}
    }else{
     const created=await api("/rest/v1/elitext_payroll_parameters?select=id,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...value,source_note:"Synced from desktop",created_by:session!.user.id,updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm payroll parameters.");
     await saveSharedDomainMap("payroll_parameter",key,String(created[0].id),Number(created[0].version),hash);
    }
   }else if(map&&canConfigure&&map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_payroll_parameters?select=id,version,effective_from,parameters&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud payroll parameter record is missing.");
    const r=remote[0],remoteHash=await sharedDomainFingerprint({effective_from:String(r.effective_from),parameters:r.parameters});
    if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("payroll_parameter",key,"Payroll parameters changed independently on both devices. No statutory settings were overwritten.");result.conflicts++;continue;}
    if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
     await sharedApplyLocal(async()=>{await xs("DELETE FROM payroll_params WHERE effective_from=?",[key]);for(const [k,v] of Object.entries(r.parameters||{}))await xs("INSERT INTO payroll_params(effective_from,key,value) VALUES(?,?,?)",[key,k,JSON.stringify(v)]);});
     await saveSharedDomainMap("payroll_parameter",key,map.cloud_id,Number(r.version),remoteHash);
    }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
     const updated=await api("/rest/v1/elitext_payroll_parameters?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({parameters,updated_by:session!.user.id,source_note:"Updated from desktop"})},token) as any[];
     if(!Array.isArray(updated)||updated.length!==1){await sharedDomainConflict("payroll_parameter",key,"Payroll parameters changed in the cloud during the update.");result.conflicts++;continue;}
     await saveSharedDomainMap("payroll_parameter",key,map.cloud_id,Number(updated[0].version),hash);
    }
   }
   if(canConfigure)await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type='payroll_parameter' AND status='pending' AND last_error IS NULL AND next_attempt_at IS NULL AND local_key LIKE ?",[org,device,key+":%"]);
  }catch(error){await sharedDomainFailure("payroll_parameter",key,error);result.errors.push({entity:"payroll_parameter",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 if(canPrepare){
  const remoteRows=await apiPaged("/rest/v1/elitext_payroll_parameters?select=id,version,effective_from,parameters&organization_id=eq."+encodeURIComponent(org)+"&order=effective_from.asc&limit="+limit,limit,token) as any[];
  if(!Array.isArray(remoteRows))throw new Error("The cloud payroll parameter list is invalid.");
  for(const r of remoteRows){
   const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='payroll_parameter' AND cloud_id=?",[org,device,r.id]);
   const key=String(r.effective_from),localRows=await q("SELECT key,value FROM payroll_params WHERE effective_from=?",[key]),remoteValue={effective_from:key,parameters:r.parameters},remoteHash=await sharedDomainFingerprint(remoteValue);
   if(found.length){
    const map=await sharedDomainMap("payroll_parameter",key);if(!map||map.sync_state==="conflict")continue;
    if(!localRows.length){
     await sharedApplyLocal(async()=>{for(const [k,v] of Object.entries(r.parameters||{}))await xs("INSERT INTO payroll_params(effective_from,key,value) VALUES(?,?,?)",[key,k,JSON.stringify(v)]);});
     await saveSharedDomainMap("payroll_parameter",key,String(r.id),Number(r.version),remoteHash);continue;
    }
    const local=await toParameters(key),localHash=await sharedDomainFingerprint({effective_from:key,parameters:local});
    if(remoteHash===map.last_synced_fingerprint&&localHash===map.last_synced_fingerprint)continue;
    if(remoteHash===localHash){await saveSharedDomainMap("payroll_parameter",key,String(r.id),Number(r.version),remoteHash);continue;}
    if(localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
     await sharedApplyLocal(async()=>{await xs("DELETE FROM payroll_params WHERE effective_from=?",[key]);for(const [k,v] of Object.entries(r.parameters||{}))await xs("INSERT INTO payroll_params(effective_from,key,value) VALUES(?,?,?)",[key,k,JSON.stringify(v)]);});
     await saveSharedDomainMap("payroll_parameter",key,String(r.id),Number(r.version),remoteHash);
    }else if(remoteHash!==map.last_synced_fingerprint&&localHash!==map.last_synced_fingerprint){
     await sharedDomainConflict("payroll_parameter",key,"Local and cloud statutory parameters changed independently. Payroll preparation is blocked until the effective-date settings are reviewed.");result.conflicts++;
    }else result.errors.push({entity:"payroll_parameter",localId:key,message:"Local statutory settings changed but this account does not have payroll.config permission to publish them."});
    continue;
   }
   if(localRows.length){const local=await toParameters(key),localHash=await sharedDomainFingerprint({effective_from:key,parameters:local});if(localHash!==remoteHash){result.errors.push({entity:"payroll_parameter",localId:key,message:"Local and cloud statutory parameters differ for this effective date. Resolve before payroll is prepared."});continue;}}
   else await sharedApplyLocal(async()=>{for(const [k,v] of Object.entries(r.parameters||{}))await xs("INSERT INTO payroll_params(effective_from,key,value) VALUES(?,?,?)",[key,k,JSON.stringify(v)]);});
   await saveSharedDomainMap("payroll_parameter",key,String(r.id),Number(r.version),remoteHash);
  }
 }
}


async function adoptSeedAccount(localId:number,local:AccountValue,remote:AccountValue):Promise<boolean>{
 if(!isSameSeedAccount(local,remote))return false;
 await sharedApplyLocal(()=>xs("UPDATE accounts SET name=?,ccy=? WHERE id=?",[remote.name,remote.currency,localId]));
 return true;
}
/** Earlier builds flagged built-in accounts as conflicts only because the two seed sets word them differently. */
async function healSeedAccountConflicts(token:string){
 const org=membership!.organization_id,device=await cloudDeviceId();
 const value=(r:any):AccountValue=>({code:String(r.code),name:String(r.name),account_type:String(r.type||r.account_type),currency:r.ccy||r.currency||null,is_cash:!!r.is_cash,is_system:!!(r.system??r.is_system),active:!!r.active});
 const conflicts=await q("SELECT local_key,cloud_id FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='account' AND sync_state='conflict'",[org,device]);
 for(const conflict of conflicts){
  const local=await q("SELECT * FROM accounts WHERE id=?",[Number(conflict.local_key)]);if(!local.length)continue;
  const remote=await api("/rest/v1/elitext_accounting_accounts?select=id,code,name,account_type,currency,is_cash,is_system,active,updated_at&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(String(conflict.cloud_id)),{method:"GET"},token) as any[];
  if(!Array.isArray(remote)||remote.length!==1||!await adoptSeedAccount(Number(conflict.local_key),value(local[0]),value(remote[0])))continue;
  await saveSharedDomainMap("account",String(conflict.local_key),String(remote[0].id),Math.max(1,Date.parse(remote[0].updated_at)||1),await sharedDomainFingerprint(value(remote[0])));
  await xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type='account' AND local_key=? AND status IN('conflict','pending','failed')",[org,device,String(conflict.local_key)]);
 }
}
/** True when the database posted this journal for a document this desktop holds and posts itself. */
async function isDuplicateOfLocalDocument(journal:{journal_number:string;source_id:string|null}):Promise<boolean>{
 if(!journal.source_id||!isServerFinanceJournal(String(journal.journal_number)))return false;
 const rows=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND cloud_id=? AND entity_type IN("+FINANCE_DOCUMENT_ENTITIES.map(()=>"?").join(",")+") LIMIT 1",[membership!.organization_id,await cloudDeviceId(),journal.source_id,...FINANCE_DOCUMENT_ENTITIES]);
 return rows.length>0;
}
async function syncAccountingJournals(token:string,limit:number,result:SharedDesktopSyncResult){
 const canPost=await cloudPermission("accounting.post",token),canView=await cloudPermission("accounting.view",token);
 if(!canPost&&!canView)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const accountCloudValue=(r:any)=>({code:String(r.code),name:String(r.name),account_type:String(r.account_type),currency:r.currency||null,is_cash:!!r.is_cash,is_system:!!r.is_system,active:!!r.active});
 const accountLocalValue=(r:any)=>({code:String(r.code),name:String(r.name),account_type:String(r.type),currency:r.ccy||null,is_cash:!!r.is_cash,is_system:!!r.system,active:!!r.active});
 const ensureLocalAccountMapping=async(cloudAccountId:string):Promise<number>=>{
  const existingMap=await q("SELECT local_key,sync_state FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='account' AND cloud_id=?",[org,device,cloudAccountId]);
  if(existingMap[0]?.sync_state==="conflict")throw new Error("The referenced cloud account is already marked as a conflict; resolve the chart-of-accounts conflict before importing this journal.");
  if(existingMap.length){
   const local=await q("SELECT id FROM accounts WHERE id=?",[Number(existingMap[0].local_key)]);
   if(local.length)return Number(local[0].id);
  }
  const remoteRows=await api("/rest/v1/elitext_accounting_accounts?select=id,code,name,account_type,currency,is_cash,is_system,active,updated_at&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(cloudAccountId),{method:"GET"},token) as any[];
  if(!Array.isArray(remoteRows)||remoteRows.length!==1)throw new Error("The journal references a cloud chart-of-accounts entry that is not readable on this device.");
  const remote=remoteRows[0],remoteValue=accountCloudValue(remote),remoteHash=await sharedDomainFingerprint(remoteValue);
  const duplicate=await q("SELECT * FROM accounts WHERE code=?",[remote.code]);
  let localId:number;
  if(duplicate.length){
   const localValue=accountLocalValue(duplicate[0]);
   if(await sharedDomainFingerprint(localValue)!==remoteHash&&!await adoptSeedAccount(Number(duplicate[0].id),localValue,remoteValue))throw new Error("Cloud account "+remote.code+" differs from the local chart of accounts. Both ledgers were preserved; reconcile that account before importing this journal.");
   localId=Number(duplicate[0].id);
  }else{
   await sharedApplyLocal(()=>xs("INSERT INTO accounts(code,name,type,ccy,is_cash,system,active) VALUES(?,?,?,?,?,?,?)",[remote.code,remote.name,remote.account_type,remote.currency,remote.is_cash?1:0,remote.is_system?1:0,remote.active?1:0]));
   const inserted=await q("SELECT last_insert_rowid() AS id");
   localId=Number(inserted[0]?.id||0);
   if(!localId)throw new Error("The referenced cloud account could not be created locally.");
  }
  await saveSharedDomainMap("account",String(localId),String(remote.id),Math.max(1,Date.parse(remote.updated_at)||1),remoteHash);
  return localId;
 };
 const localPayload=async(id:number)=>{
  const heads=await q("SELECT * FROM journal_entries WHERE id=?",[id]);if(!heads.length)throw new Error("The local journal no longer exists.");
  const lines=await q("SELECT jl.*,a.code AS account_code FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id WHERE jl.entry_id=? ORDER BY jl.id",[id]);
  if(lines.length<2)throw new Error("A posted journal must contain at least two lines.");
  const normalized=lines.map((l:any)=>({account_code:String(l.account_code),currency:String(l.ccy),debit_cents:Number(l.orig_debit||0),credit_cents:Number(l.orig_credit||0),memo:l.memo||null})).sort((a:any,b:any)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {journal_number:String(heads[0].number),journal_date:String(heads[0].date),memo:String(heads[0].memo||""),currency:String(heads[0].ccy),kes_per_usd:Number(heads[0].rate),source:String(heads[0].source||"manual"),source_id:heads[0].source_id||null,lines:normalized};
 };
 const remotePayload=async(r:any)=>{
  const lines=await apiPaged("/rest/v1/elitext_accounting_journal_lines?select=id,account_id,debit_original_cents,credit_original_cents,currency,memo&organization_id=eq."+encodeURIComponent(org)+"&journal_id=eq."+encodeURIComponent(r.id)+"&order=created_at.asc,id.asc",limit,token) as any[];
  if(!Array.isArray(lines)||lines.length<2)throw new Error("The cloud journal has an incomplete line set.");
  const mapped:any[]=[];
  for(const line of lines){
   const localAccountId=await ensureLocalAccountMapping(String(line.account_id));
   const localAccount=await q("SELECT code FROM accounts WHERE id=?",[localAccountId]);
   if(!localAccount.length)throw new Error("A journal account mapping points to a missing local account.");
   mapped.push({id:String(line.id),account_code:String(localAccount[0].code),currency:String(line.currency),debit_cents:Number(line.debit_original_cents),credit_cents:Number(line.credit_original_cents),memo:line.memo||null});
  }
  const normalized=mapped.map(({id,...line})=>line).sort((a:any,b:any)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {journal_number:String(r.journal_number),journal_date:String(r.journal_date),memo:String(r.memo),currency:String(r.currency),kes_per_usd:Number(r.kes_per_usd),source:String(r.source),source_id:r.source_id||null,lines:normalized};
 };
 if(canPost){
  const localJournals=await q("SELECT id,status FROM journal_entries WHERE status IN('posted','reversed') ORDER BY id LIMIT ?",[limit]);
  for(const row of localJournals){
   const key=String(row.id);if(!await sharedDomainDue("journal_entry",key))continue;
   const map=await sharedDomainMap("journal_entry",key);
   try{
    const payload=await localPayload(Number(row.id)),hash=await sharedDomainFingerprint(payload);
    if(!map){
     const existing=await api("/rest/v1/elitext_accounting_journals?select=id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status&organization_id=eq."+encodeURIComponent(org)+"&journal_number=eq."+encodeURIComponent(payload.journal_number),{method:"GET"},token) as any[];
     if(!Array.isArray(existing))throw new Error("The cloud journal lookup is invalid.");
     if(existing.length){
      const remote=existing[0],remotePayloadValue=await remotePayload(remote),remoteHash=await sharedDomainFingerprint(remotePayloadValue);
      await saveSharedDomainMap("journal_entry",key,String(remote.id),1,remoteHash);
      if(remoteHash!==hash){await sharedDomainConflict("journal_entry",key,"A journal with this number already exists in the cloud with different lines. Both ledgers were preserved.");result.conflicts++;}
     }else{
      const remoteId=await api("/rest/v1/rpc/elitext_post_accounting_journal",{method:"POST",body:JSON.stringify({p_organization_id:org,p_journal_number:payload.journal_number,p_journal_date:payload.journal_date,p_memo:payload.memo,p_currency:payload.currency,p_kes_per_usd:payload.kes_per_usd,p_source:payload.source,p_source_id:payload.source_id,p_lines:payload.lines})},token) as string;
      if(typeof remoteId!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(remoteId))throw new Error("The server-side journal posting workflow returned an invalid ID.");
      const confirmed=await api("/rest/v1/elitext_accounting_journals?select=id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(remoteId),{method:"GET"},token) as any[];
      if(!Array.isArray(confirmed)||confirmed.length!==1||confirmed[0].status!=="posted")throw new Error("The posted journal could not be confirmed in the cloud.");
      const remoteLines=await apiPaged("/rest/v1/elitext_accounting_journal_lines?select=id,account_id,debit_original_cents,credit_original_cents,currency,memo&organization_id=eq."+encodeURIComponent(org)+"&journal_id=eq."+encodeURIComponent(remoteId),limit,token) as any[];
      const localLines=await q("SELECT jl.id,jl.account_id,a.code AS account_code,jl.ccy,jl.orig_debit,jl.orig_credit,jl.memo FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id WHERE jl.entry_id=? ORDER BY jl.id",[Number(row.id)]);
      if(!Array.isArray(remoteLines)||remoteLines.length!==localLines.length)throw new Error("The posted journal line count does not match the local journal.");
      const unused=[...remoteLines];
      for(const localLine of localLines){
       const account=await sharedDomainMap("account",String(localLine.account_id));
       if(!account)throw new Error("A journal line account has no cloud mapping.");
       const index=unused.findIndex((line:any)=>String(line.currency)===String(localLine.ccy)&&Number(line.debit_original_cents)===Number(localLine.orig_debit||0)&&Number(line.credit_original_cents)===Number(localLine.orig_credit||0)&&String(line.memo||"")===String(localLine.memo||"")&&String(line.account_id)===account.cloud_id);
       if(index<0)throw new Error("A posted journal line could not be matched to its cloud counterpart.");
       const remoteLine=unused.splice(index,1)[0];
       await saveSharedDomainMap("journal_line",String(localLine.id),String(remoteLine.id),1,await sharedDomainFingerprint({account_code:localLine.account_code,currency:localLine.ccy,debit_cents:Number(localLine.orig_debit||0),credit_cents:Number(localLine.orig_credit||0),memo:localLine.memo||null}));
      }
      await saveSharedDomainMap("journal_entry",key,remoteId,1,hash);
     }
    }else if(map.sync_state!=="conflict"&&hash!==map.last_synced_fingerprint){
     const remote=await api("/rest/v1/elitext_accounting_journals?select=id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
     if(!Array.isArray(remote)||remote.length!==1||remote[0].status!=="posted")throw new Error("The mapped posted journal is missing or inaccessible.");
     const remoteHash=await sharedDomainFingerprint(await remotePayload(remote[0]));
     if(remoteHash===hash)await saveSharedDomainMap("journal_entry",key,map.cloud_id,map.base_remote_version,hash);
     else{await sharedDomainConflict("journal_entry",key,"Posted journals are immutable. Local and cloud content still differ; post a correcting journal rather than overwriting either ledger.");result.conflicts++;}
    }
   }catch(error){await sharedDomainFailure("journal_entry",key,error);result.errors.push({entity:"journal_entry",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
 if(canView){
  const remoteJournals=await apiPaged("/rest/v1/elitext_accounting_journals?select=id,journal_number,journal_date,memo,currency,kes_per_usd,source,source_id,status,created_by,created_at&organization_id=eq."+encodeURIComponent(org)+"&status=eq.posted&order=journal_date.asc,journal_number.asc&limit="+limit,limit,token) as any[];
  if(!Array.isArray(remoteJournals))throw new Error("The cloud posted-journal list is invalid.");
  for(const remote of remoteJournals){
   const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='journal_entry' AND cloud_id=?",[org,device,remote.id]);if(found.length)continue;
   try{
    if(await isDuplicateOfLocalDocument(remote))continue;
    const payload=await remotePayload(remote),hash=await sharedDomainFingerprint(payload),duplicate=await q("SELECT id FROM journal_entries WHERE number=?",[remote.journal_number]);
    if(duplicate.length){const localHash=await sharedDomainFingerprint(await localPayload(Number(duplicate[0].id)));if(localHash!==hash){result.errors.push({entity:"journal_entry",localId:String(duplicate[0].id),message:"A local journal has the same number but different content; manual ledger review is required."});continue;}await saveSharedDomainMap("journal_entry",String(duplicate[0].id),String(remote.id),1,hash);continue;}
    const remoteLines=await apiPaged("/rest/v1/elitext_accounting_journal_lines?select=id,account_id,debit_base_cents,credit_base_cents,debit_original_cents,credit_original_cents,currency,memo&organization_id=eq."+encodeURIComponent(org)+"&journal_id=eq."+encodeURIComponent(remote.id)+"&order=created_at.asc,id.asc",limit,token) as any[];
    if(!Array.isArray(remoteLines)||remoteLines.length!==payload.lines.length)throw new Error("The cloud journal lines could not be downloaded completely.");
    await xs("BEGIN IMMEDIATE");
    try{
     await sharedApplyLocal(async()=>{
      await xs("INSERT INTO journal_entries(number,date,memo,ccy,rate,source,source_id,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,'pending',?,?)",[remote.journal_number,remote.journal_date,remote.memo,remote.currency,remote.kes_per_usd,remote.source,remote.source_id,remote.created_by||"cloud",remote.created_at]);
      const inserted=await q("SELECT last_insert_rowid() AS id"),localId=Number(inserted[0]?.id);if(!localId)throw new Error("Downloaded journal could not be created locally.");
      for(let i=0;i<remoteLines.length;i++){
       const line=remoteLines[i],account=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='account' AND cloud_id=? AND sync_state='synced'",[org,device,line.account_id]);
       if(!account.length)throw new Error("A journal account is not mapped locally.");
       const localAccountId=Number(account[0].local_key);
       await xs("INSERT INTO journal_lines(entry_id,account_id,debit_kes,credit_kes,orig_debit,orig_credit,ccy,memo) VALUES(?,?,?,?,?,?,?,?)",[localId,localAccountId,line.debit_base_cents,line.credit_base_cents,line.debit_original_cents,line.credit_original_cents,line.currency,line.memo]);
       const lineId=await q("SELECT last_insert_rowid() AS id");
       await saveSharedDomainMap("journal_line",String(lineId[0].id),String(line.id),1,await sharedDomainFingerprint({account_code:payload.lines[i].account_code,currency:line.currency,debit_cents:Number(line.debit_original_cents),credit_cents:Number(line.credit_original_cents),memo:line.memo||null}));
      }
      await xs("UPDATE journal_entries SET status='posted' WHERE id=?",[localId]);
      await saveSharedDomainMap("journal_entry",String(localId),String(remote.id),1,hash);
     });
     await xs("COMMIT");
    }catch(error){await xs("ROLLBACK").catch(()=>{});throw error;}
   }catch(error){result.errors.push({entity:"journal_entry",localId:String(remote.id),message:String((error as Error)?.message||error).slice(0,500)});}
  }
 }
}


async function syncAccountingMasterData(token:string,limit:number,result:SharedDesktopSyncResult){
 const canManage=await cloudPermission("accounting.manage",token),canView=canManage||await cloudPermission("accounting.view",token);
 if(!canView)return;
 const org=membership!.organization_id,device=await cloudDeviceId(),version=(v:string)=>Math.max(1,Date.parse(v)||1);
 const accountValue=(r:any)=>({code:String(r.code),name:String(r.name),account_type:String(r.type||r.account_type),currency:r.ccy||r.currency||null,is_cash:!!r.is_cash,is_system:!!(r.system??r.is_system),active:!!r.active});
 await healSeedAccountConflicts(token);
 if(canManage){
 const accounts=await q("SELECT * FROM accounts ORDER BY code LIMIT ?",[limit]);
 for(const row of accounts){
  const key=String(row.id);if(!await sharedDomainDue("account",key))continue;
  const map=await sharedDomainMap("account",key),value=accountValue(row),hash=await sharedDomainFingerprint(value);
  try{
   if(!map){
    const found=await api("/rest/v1/elitext_accounting_accounts?select=id,code,name,account_type,currency,is_cash,is_system,active,updated_at&organization_id=eq."+encodeURIComponent(org)+"&code=eq."+encodeURIComponent(String(row.code)),{method:"GET"},token) as any[];
    if(!Array.isArray(found))throw new Error("The cloud chart-of-accounts lookup is invalid.");
    if(found.length){
     const r=found[0],remoteHash=await sharedDomainFingerprint(accountValue(r));
     await saveSharedDomainMap("account",key,String(r.id),version(r.updated_at),remoteHash);
     if(remoteHash!==hash&&!await adoptSeedAccount(Number(row.id),value,accountValue(r))){await sharedDomainConflict("account",key,"An account with this code already exists in the cloud with different settings.");result.conflicts++;}
    }else{
     const created=await api("/rest/v1/elitext_accounting_accounts?select=id,updated_at",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...value,created_by:session!.user.id})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the chart-of-accounts entry.");
     await saveSharedDomainMap("account",key,String(created[0].id),version(created[0].updated_at),hash);
    }
   }else if(map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_accounting_accounts?select=id,code,name,account_type,currency,is_cash,is_system,active,updated_at&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud account is missing or inaccessible.");
    const r=remote[0],remoteHash=await sharedDomainFingerprint(accountValue(r));
    if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("account",key,"The chart-of-accounts entry changed on both devices.");result.conflicts++;continue;}
    if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
     await sharedApplyLocal(()=>xs("UPDATE accounts SET name=?,type=?,ccy=?,is_cash=?,system=?,active=? WHERE id=?",[r.name,r.account_type,r.currency,r.is_cash?1:0,r.is_system?1:0,r.active?1:0,Number(row.id)]));
     await saveSharedDomainMap("account",key,map.cloud_id,version(r.updated_at),remoteHash);
    }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
     const patched=await api("/rest/v1/elitext_accounting_accounts?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&updated_at=eq."+encodeURIComponent(String(r.updated_at)),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value})},token) as any[];
     if(!Array.isArray(patched)||patched.length!==1){await sharedDomainConflict("account",key,"The chart-of-accounts entry changed in the cloud during the update.");result.conflicts++;continue;}
     await saveSharedDomainMap("account",key,map.cloud_id,version(patched[0].updated_at),hash);
    }
   }
  }catch(error){await sharedDomainFailure("account",key,error);result.errors.push({entity:"account",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 const remoteAccounts=await apiPaged("/rest/v1/elitext_accounting_accounts?select=id,code,name,account_type,currency,is_cash,is_system,active,updated_at,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=code.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteAccounts))throw new Error("The cloud chart of accounts is invalid.");
 for(const r of remoteAccounts){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='account' AND cloud_id=?",[org,device,r.id]);
  const value={code:String(r.code),name:String(r.name),account_type:String(r.account_type),currency:r.currency||null,is_cash:!!r.is_cash,is_system:!!r.is_system,active:!!r.active},hash=await sharedDomainFingerprint(value);
  if(found.length){
   const localId=String(found[0].local_key),map=await sharedDomainMap("account",localId);if(!map||map.sync_state==="conflict")continue;
   const localRows=await q("SELECT * FROM accounts WHERE id=?",[Number(localId)]);if(!localRows.length)continue;
   const localHash=await sharedDomainFingerprint(accountValue(localRows[0])),remoteVersion=version(r.updated_at);
   if(localHash===hash){await saveSharedDomainMap("account",localId,String(r.id),remoteVersion,hash);continue;}
   if(localHash===map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint){
    if(String(localRows[0].code)!==String(r.code)){await sharedDomainConflict("account",localId,"A cloud chart-of-accounts code changed. Account codes are stable ledger identities and cannot be silently rewritten.");result.conflicts++;continue;}
    await sharedApplyLocal(()=>xs("UPDATE accounts SET name=?,type=?,ccy=?,is_cash=?,system=?,active=? WHERE id=?",[r.name,r.account_type,r.currency,r.is_cash?1:0,r.is_system?1:0,r.active?1:0,Number(localId)]));
    await saveSharedDomainMap("account",localId,String(r.id),remoteVersion,hash);continue;
   }
   if(localHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint){
    await sharedDomainConflict("account",localId,"Local and cloud chart-of-accounts settings changed independently. Both copies were preserved.");result.conflicts++;continue;
   }
   result.errors.push({entity:"account",localId,message:"Local account settings changed but this account does not have accounting.manage permission to publish them."});continue;
  }
  const duplicate=await q("SELECT id FROM accounts WHERE code=?",[r.code]);
  if(duplicate.length){const local=await q("SELECT * FROM accounts WHERE id=?",[Number(duplicate[0].id)]);if(await sharedDomainFingerprint(accountValue(local[0]))!==hash&&!await adoptSeedAccount(Number(duplicate[0].id),accountValue(local[0]),value)){result.errors.push({entity:"account",localId:String(duplicate[0].id),message:"A local account with this code differs from the cloud chart of accounts."});continue;}await saveSharedDomainMap("account",String(duplicate[0].id),String(r.id),version(r.updated_at),hash);}
  else{await sharedApplyLocal(()=>xs("INSERT INTO accounts(code,name,type,ccy,is_cash,system,active) VALUES(?,?,?,?,?,?,?)",[r.code,r.name,r.account_type,r.currency,r.is_cash?1:0,r.is_system?1:0,r.active?1:0]));const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");if(!localId)throw new Error("Downloaded account could not be mapped locally.");await saveSharedDomainMap("account",localId,String(r.id),version(r.updated_at),hash);}
 }
 if(canManage){
 const rates=await q("SELECT * FROM exchange_rates ORDER BY date LIMIT ?",[limit]);
 for(const row of rates){
  const key=String(row.id);if(!await sharedDomainDue("exchange_rate",key))continue;
  const map=await sharedDomainMap("exchange_rate",key),value={effective_date:String(row.date),kes_per_usd:Number(row.kes_per_usd),note:row.note||null},hash=await sharedDomainFingerprint(value);
  try{
   if(!map){
    const found=await api("/rest/v1/elitext_accounting_exchange_rates?select=id,effective_date,kes_per_usd,note&organization_id=eq."+encodeURIComponent(org)+"&effective_date=eq."+encodeURIComponent(value.effective_date),{method:"GET"},token) as any[];
    if(!Array.isArray(found))throw new Error("The cloud exchange-rate lookup is invalid.");
    if(found.length){const r=found[0],remoteHash=await sharedDomainFingerprint({effective_date:String(r.effective_date),kes_per_usd:Number(r.kes_per_usd),note:r.note||null});await saveSharedDomainMap("exchange_rate",key,String(r.id),1,remoteHash);if(remoteHash!==hash){await sharedDomainConflict("exchange_rate",key,"An exchange rate already exists for this effective date with different values.");result.conflicts++;}}
    else{const created=await api("/rest/v1/elitext_accounting_exchange_rates?select=id",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...value,created_by:session!.user.id})},token) as any[];if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the exchange rate.");await saveSharedDomainMap("exchange_rate",key,String(created[0].id),1,hash);}
   }else if(map.sync_state!=="conflict"&&hash!==map.last_synced_fingerprint){await sharedDomainConflict("exchange_rate",key,"Exchange-rate history is append-only; a changed local rate needs a new effective date.");result.conflicts++;}
  }catch(error){await sharedDomainFailure("exchange_rate",key,error);result.errors.push({entity:"exchange_rate",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 const remoteRates=await apiPaged("/rest/v1/elitext_accounting_exchange_rates?select=id,effective_date,kes_per_usd,note,created_by,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=effective_date.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteRates))throw new Error("The cloud exchange-rate history is invalid.");
 for(const r of remoteRates){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='exchange_rate' AND cloud_id=?",[org,device,r.id]);if(found.length)continue;
  const duplicate=await q("SELECT id,kes_per_usd,note FROM exchange_rates WHERE date=?",[r.effective_date]),value={effective_date:String(r.effective_date),kes_per_usd:Number(r.kes_per_usd),note:r.note||null},hash=await sharedDomainFingerprint(value);
  if(duplicate.length){const localHash=await sharedDomainFingerprint({effective_date:String(r.effective_date),kes_per_usd:Number(duplicate[0].kes_per_usd),note:duplicate[0].note||null});if(localHash!==hash){result.errors.push({entity:"exchange_rate",localId:String(duplicate[0].id),message:"A local exchange rate differs from the cloud rate for this effective date."});continue;}await saveSharedDomainMap("exchange_rate",String(duplicate[0].id),String(r.id),1,hash);}
  else{await sharedApplyLocal(()=>xs("INSERT INTO exchange_rates(date,kes_per_usd,note,created_by,created_at) VALUES(?,?,?,?,?)",[r.effective_date,r.kes_per_usd,r.note,r.created_by||"cloud",r.created_at]));const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");if(!localId)throw new Error("Downloaded exchange rate could not be mapped locally.");await saveSharedDomainMap("exchange_rate",localId,String(r.id),1,hash);}
 }
}


async function syncFinanceSuppliersAndExpenses(token:string,limit:number,result:SharedDesktopSyncResult){
 const canManage=await cloudPermission("finance.manage",token),canView=canManage||await cloudPermission("finance.view",token);
 const canEditSuppliers=canManage&&allowed("suppliers.edit"),canSubmitExpenses=canManage&&allowed("expenses.submit"),canApproveExpenses=canManage&&(allowed("expenses.approve")||allowed("expenses.approve_final")),canPayExpenses=canManage&&allowed("expenses.pay");
 const canViewSuppliers=(canManage&&allowed("suppliers.edit"))||(await cloudPermission("finance.view",token)&&(allowed("suppliers.view")||allowed("suppliers.edit")));
 const canViewExpenses=(canManage&&(allowed("expenses.view")||allowed("expenses.submit")||allowed("expenses.approve")||allowed("expenses.approve_final")||allowed("expenses.pay")))||(await cloudPermission("finance.view",token)&&(allowed("expenses.view")||allowed("expenses.submit")||allowed("expenses.approve")||allowed("expenses.approve_final")||allowed("expenses.pay")));
 if(!canViewSuppliers&&!canViewExpenses)return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const timestampVersion=(v:string)=>Math.max(1,Date.parse(v)||1);
 const supplierValue=(r:any)=>({supplier_code:r.code??r.supplier_code??null,name:String(r.name),contact_name:r.contact??r.contact_name??null,email:r.email||null,phone:r.phone||null,kra_pin:r.kra_pin||null,currency:String(r.ccy||r.currency||"KES"),payment_terms_days:Number(r.terms_days??r.payment_terms_days??30),notes:r.notes||null,active:!!r.active});
 if(canEditSuppliers){
 const suppliers=await q("SELECT * FROM suppliers ORDER BY id LIMIT ?",[limit]);
 for(const row of suppliers){
  const key=String(row.id);if(!await sharedDomainDue("supplier",key))continue;
  const map=await sharedDomainMap("supplier",key),value=supplierValue(row),hash=await sharedDomainFingerprint(value);
  try{
   if(!map){
    const identityFilter=row.code?"&supplier_code=eq."+encodeURIComponent(String(row.code)):"&name=eq."+encodeURIComponent(String(row.name));
     const found=await api("/rest/v1/elitext_finance_suppliers?select=id,supplier_code,name,contact_name,email,phone,kra_pin,currency,payment_terms_days,notes,active,version&organization_id=eq."+encodeURIComponent(org)+identityFilter,{method:"GET"},token) as any[];
    if(!Array.isArray(found))throw new Error("The cloud supplier lookup is invalid.");
    if(found.length){
     const r=found[0],remoteHash=await sharedDomainFingerprint(supplierValue(r));
     await saveSharedDomainMap("supplier",key,String(r.id),timestampVersion(r.updated_at),remoteHash);
     if(remoteHash!==hash){await sharedDomainConflict("supplier",key,"A supplier with this name exists in the cloud with different details. Both copies were preserved.");result.conflicts++;}
    }else{
     const created=await api("/rest/v1/elitext_finance_suppliers?select=id,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...value,created_by:session!.user.id,updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the supplier.");
     await saveSharedDomainMap("supplier",key,String(created[0].id),Number(created[0].version),hash);
    }
   }else if(map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_finance_suppliers?select=id,supplier_code,name,contact_name,email,phone,kra_pin,currency,payment_terms_days,notes,active,version&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud supplier is missing or inaccessible.");
    const r=remote[0],remoteHash=await sharedDomainFingerprint(supplierValue(r)),remoteVersion=Number(r.version);
    if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("supplier",key,"Supplier details changed independently on both devices. Neither copy was overwritten.");result.conflicts++;continue;}
    if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
     await sharedApplyLocal(()=>xs("UPDATE suppliers SET code=?,name=?,contact=?,email=?,phone=?,kra_pin=?,ccy=?,terms_days=?,notes=?,active=? WHERE id=?",[r.supplier_code,r.name,r.contact_name,r.email,r.phone,r.kra_pin,r.currency,r.payment_terms_days,r.notes,Number(r.active),Number(row.id)]));
     await saveSharedDomainMap("supplier",key,map.cloud_id,remoteVersion,remoteHash);
    }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
     const patched=await api("/rest/v1/elitext_finance_suppliers?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(patched)||patched.length!==1){await sharedDomainConflict("supplier",key,"Supplier details changed in the cloud during the update.");result.conflicts++;continue;}
     await saveSharedDomainMap("supplier",key,map.cloud_id,Number(patched[0].version),hash);
    }
   }
  }catch(error){await sharedDomainFailure("supplier",key,error);result.errors.push({entity:"supplier",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 }
 if(canViewSuppliers){
const remoteSuppliers=await apiPaged("/rest/v1/elitext_finance_suppliers?select=id,supplier_code,name,contact_name,email,phone,kra_pin,currency,payment_terms_days,notes,active,version,updated_at,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=created_at.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteSuppliers))throw new Error("The cloud supplier list is invalid.");
 for(const r of remoteSuppliers){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='supplier' AND cloud_id=?",[org,device,r.id]);
  const value=supplierValue(r),hash=await sharedDomainFingerprint(value);
  if(found.length){
   const localId=String(found[0].local_key),map=await sharedDomainMap("supplier",localId);if(!map||map.sync_state==="conflict")continue;
   const localRows=await q("SELECT * FROM suppliers WHERE id=?",[Number(localId)]);if(!localRows.length)continue;
   const localValue=supplierValue(localRows[0]),localHash=await sharedDomainFingerprint(localValue);
   if(localHash===hash){await saveSharedDomainMap("supplier",localId,String(r.id),timestampVersion(r.updated_at),hash);continue;}
   if(localHash===map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint){
    await sharedApplyLocal(()=>xs("UPDATE suppliers SET code=?,name=?,contact=?,email=?,phone=?,kra_pin=?,ccy=?,terms_days=?,notes=?,active=? WHERE id=?",[r.supplier_code,r.name,r.contact_name,r.email,r.phone,r.kra_pin,r.currency,r.payment_terms_days,r.notes,Number(r.active),Number(localId)]));
    await saveSharedDomainMap("supplier",localId,String(r.id),timestampVersion(r.updated_at),hash);continue;
   }
   if(localHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint){
    await sharedDomainConflict("supplier",localId,"Local and cloud supplier details changed independently. Both copies were preserved.");result.conflicts++;continue;
   }
   result.errors.push({entity:"supplier",localId,message:"Local supplier details changed but this account does not have suppliers.edit permission to publish them."});continue;
  }
  const duplicate=await q("SELECT id FROM suppliers WHERE (code IS NOT NULL AND code=?) OR name=?",[r.supplier_code,r.name]);
  if(duplicate.length){
   const local=await q("SELECT * FROM suppliers WHERE id=?",[Number(duplicate[0].id)]);
   if(await sharedDomainFingerprint(supplierValue(local[0]))!==hash){result.errors.push({entity:"supplier",localId:String(duplicate[0].id),message:"A local supplier with this name differs from the cloud copy; manual identity review is required."});continue;}
   await saveSharedDomainMap("supplier",String(duplicate[0].id),String(r.id),Number(r.version),hash);
  }else{
   await sharedApplyLocal(()=>xs("INSERT INTO suppliers(code,name,contact,email,phone,kra_pin,ccy,terms_days,notes,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",[r.supplier_code,r.name,r.contact_name,r.email,r.phone,r.kra_pin,r.currency,r.payment_terms_days,r.notes,Number(r.active),r.created_at]));
   const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");
   if(!localId)throw new Error("Downloaded supplier could not be mapped locally.");
   await saveSharedDomainMap("supplier",localId,String(r.id),Number(r.version),hash);
  }
 }
 }
const expenseStatus=(status:string)=>status==="Submitted"?"Recorded":status==="Recorded"?"Submitted":status;
 const expenseValue=(r:any,supplierCloudId:string|null)=>({supplier_id:supplierCloudId,description:String(r.description),category:String(r.category),amount_cents:Number(r.amount_cents),currency:String(r.ccy||r.currency||"KES"),expense_date:String(r.date||r.expense_date),status:expenseStatus(String(r.status)),reference:r.bill_ref||r.reference||r.number||null,notes:r.reject_reason||r.notes||null,paid_from:r.paid_from||null,paid_at:r.paid_at||null,payment_reference:r.pay_ref||r.payment_reference||null,cancelled_at:r.cancelled_at||null,cancel_reason:r.cancel_reason||null});
 const expenses=await q("SELECT * FROM expenses WHERE status<>'Draft' ORDER BY id LIMIT ?",[limit]);
 for(const row of expenses){
  const expenseState=String(row.status||"");
  const maySyncExpense=expenseState==="Paid"?canPayExpenses:expenseState==="Cancelled"?(canApproveExpenses||canPayExpenses):["Approved","Rejected"].includes(expenseState)?canApproveExpenses:canSubmitExpenses;
  if(!maySyncExpense)continue;
  const key=String(row.id);if(!await sharedDomainDue("expense",key))continue;
  const map=await sharedDomainMap("expense",key);
  try{
   const supplier=row.supplier_id?await sharedDomainMap("supplier",String(row.supplier_id)):null;
   if(row.supplier_id&&!supplier)throw new Error("Synchronise the supplier before its expense.");
   const terminal=["Paid","Cancelled"].includes(String(row.status));
   const actor=String(row.status)==="Paid"?String(row.paid_by||""):String(row.status)==="Cancelled"?String(row.cancelled_by||""):"";
   let actorMatches=false;
   if(actor){const identity=await q("SELECT email FROM users WHERE username=?",[actor]);actorMatches=!!identity.length&&String(identity[0].email||"").toLowerCase()===String(session!.user.email||"").toLowerCase();}
   if(terminal&&!actorMatches){await sharedDomainConflict("expense",key,"The original payment or cancellation actor is not the currently authenticated cloud user. The terminal expense state was not attributed to another person.");result.conflicts++;continue;}
   let reviewActor="";
   if(["Approved","Rejected"].includes(String(row.status))){
    const decisions=await q("SELECT by_user FROM expense_approvals WHERE expense_id=? AND decision IN('Approved','Rejected') ORDER BY id DESC LIMIT 1",[Number(row.id)]);
    reviewActor=String(decisions[0]?.by_user||"");
    const identity=reviewActor?await q("SELECT email FROM users WHERE username=?",[reviewActor]):[];
    if(!identity.length||String(identity[0].email||"").toLowerCase()!==String(session!.user.email||"").toLowerCase()){
     await sharedDomainConflict("expense",key,"The final expense approval or rejection was performed by a different user. The cloud record was not attributed to the current user.");result.conflicts++;continue;
    }
   }
   const value=expenseValue(row,supplier?.cloud_id||null),hash=await sharedDomainFingerprint(value);
   const cloudValue={...value,paid_by:String(row.status)==="Paid"?session!.user.id:null,cancelled_by:String(row.status)==="Cancelled"?session!.user.id:null,updated_by:session!.user.id};
   if(!map){
    const existing=await api("/rest/v1/elitext_finance_expenses?select=id,supplier_id,description,category,amount_cents,currency,expense_date,status,reference,notes,paid_from,paid_at,payment_reference,paid_by,cancelled_at,cancel_reason,cancelled_by,updated_by,updated_at,version&organization_id=eq."+encodeURIComponent(org)+"&reference=eq."+encodeURIComponent(String(value.reference||"")),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The cloud expense idempotency lookup is invalid.");
    if(existing.length>1)throw new Error("More than one cloud expense uses this reference; manual identity review is required.");
    if(existing.length){
     const remoteHash=await sharedDomainFingerprint(expenseValue(existing[0],existing[0].supplier_id||null));
     if(remoteHash!==hash){await sharedDomainConflict("expense",key,"An expense with this reference already exists in the cloud with different details. Both records were preserved.");result.conflicts++;continue;}
     await saveSharedDomainMap("expense",key,String(existing[0].id),timestampVersion(existing[0].updated_at),hash);
    }else{
     const created=await api("/rest/v1/elitext_finance_expenses?select=id,updated_at,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...cloudValue,created_by:session!.user.id,reviewed_by:reviewActor?session!.user.id:null})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The cloud did not confirm the expense.");
     await saveSharedDomainMap("expense",key,String(created[0].id),timestampVersion(created[0].updated_at),hash);
    }
   }else if(map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_finance_expenses?select=id,supplier_id,description,category,amount_cents,currency,expense_date,status,reference,notes,paid_from,paid_at,payment_reference,paid_by,cancelled_at,cancel_reason,cancelled_by,updated_by,updated_at&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The cloud expense is missing or inaccessible.");
    const r=remote[0],remoteHash=await sharedDomainFingerprint(expenseValue(r,r.supplier_id||null));
    if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("expense",key,"The expense changed independently on both devices. Neither copy was overwritten.");result.conflicts++;continue;}
    if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
     const localSupplier=r.supplier_id?await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='supplier' AND cloud_id=?",[org,device,r.supplier_id]):[];
     if(r.supplier_id&&!localSupplier.length)throw new Error("The cloud expense supplier is not mapped locally.");
     await sharedApplyLocal(()=>xs("UPDATE expenses SET supplier_id=?,description=?,category=?,amount_cents=?,ccy=?,date=?,status=?,bill_ref=?,reject_reason=?,paid_from=?,paid_at=?,pay_ref=?,paid_by=?,cancelled_by=?,cancelled_at=?,cancel_reason=? WHERE id=?",[localSupplier.length?Number(localSupplier[0].local_key):null,r.description,r.category,r.amount_cents,r.currency,r.expense_date,expenseStatus(r.status),r.reference,r.notes,r.paid_from,r.paid_at,r.payment_reference,r.paid_by,r.cancelled_by,r.cancelled_at,r.cancel_reason,Number(row.id)]));
     await saveSharedDomainMap("expense",key,map.cloud_id,timestampVersion(r.updated_at),remoteHash);
    }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
     const patched=await api("/rest/v1/elitext_finance_expenses?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&updated_at=eq."+encodeURIComponent(String(r.updated_at)),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...cloudValue,reviewed_by:reviewActor?session!.user.id:null})},token) as any[];
     if(!Array.isArray(patched)||patched.length!==1){await sharedDomainConflict("expense",key,"The expense changed in the cloud during the update.");result.conflicts++;continue;}
     await saveSharedDomainMap("expense",key,map.cloud_id,timestampVersion(patched[0].updated_at),hash);
    }
   }
  }catch(error){await sharedDomainFailure("expense",key,error);result.errors.push({entity:"expense",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 if(canViewExpenses){
const remoteExpenses=await apiPaged("/rest/v1/elitext_finance_expenses?select=id,supplier_id,description,category,amount_cents,currency,expense_date,status,reference,notes,paid_from,paid_at,payment_reference,paid_by,cancelled_at,cancel_reason,cancelled_by,updated_by,updated_at,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=created_at.asc&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteExpenses))throw new Error("The cloud expense list is invalid.");
 for(const r of remoteExpenses){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='expense' AND cloud_id=?",[org,device,r.id]);
  const supplier=r.supplier_id?await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='supplier' AND cloud_id=?",[org,device,r.supplier_id]):[];
  if(r.supplier_id&&!supplier.length)continue;
  if(found.length){
   const localId=String(found[0].local_key),map=await sharedDomainMap("expense",localId);if(!map||map.sync_state==="conflict")continue;
   const localRows=await q("SELECT * FROM expenses WHERE id=?",[Number(localId)]);if(!localRows.length)continue;
   const localSupplier=localRows[0].supplier_id?await sharedDomainMap("supplier",String(localRows[0].supplier_id)):null;
   const localValue=expenseValue(localRows[0],localSupplier?.cloud_id||null),remoteValue=expenseValue(r,r.supplier_id||null);
   const localHash=await sharedDomainFingerprint(localValue),remoteHash=await sharedDomainFingerprint(remoteValue);
   if(localHash===remoteHash){await saveSharedDomainMap("expense",localId,String(r.id),timestampVersion(r.updated_at),remoteHash);continue;}
   if(localHash===map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
    await sharedApplyLocal(()=>xs("UPDATE expenses SET supplier_id=?,description=?,category=?,amount_cents=?,ccy=?,date=?,status=?,bill_ref=?,reject_reason=?,paid_from=?,paid_at=?,pay_ref=?,paid_by=?,cancelled_by=?,cancelled_at=?,cancel_reason=? WHERE id=?",[supplier.length?Number(supplier[0].local_key):null,r.description,r.category,r.amount_cents,r.currency,r.expense_date,expenseStatus(r.status),r.reference,r.notes,r.paid_from,r.paid_at,r.payment_reference,r.paid_by,r.cancelled_by,r.cancelled_at,r.cancel_reason,Number(localId)]));
    await saveSharedDomainMap("expense",localId,String(r.id),timestampVersion(r.updated_at),remoteHash);continue;
   }
   if(localHash!==map.last_synced_fingerprint&&remoteHash!==map.last_synced_fingerprint){
    await sharedDomainConflict("expense",localId,"Local and cloud expense details changed independently. Neither copy was overwritten.");result.conflicts++;continue;
   }
   result.errors.push({entity:"expense",localId,message:"Local expense details changed but this account does not have the required expense permission to publish them."});continue;
  }
  const number=String(r.reference||("CLOUD-"+String(r.id).slice(0,8))),localDuplicate=await q("SELECT id FROM expenses WHERE number=?",[number]);
  const value={supplier_id:r.supplier_id||null,description:String(r.description),category:String(r.category),amount_cents:Number(r.amount_cents),currency:String(r.currency),expense_date:String(r.expense_date),status:String(r.status),reference:r.reference||null,notes:r.notes||null,paid_from:r.paid_from||null,paid_at:r.paid_at||null,payment_reference:r.payment_reference||null,cancelled_at:r.cancelled_at||null,cancel_reason:r.cancel_reason||null},hash=await sharedDomainFingerprint(value);
  if(localDuplicate.length){result.errors.push({entity:"expense",localId:String(localDuplicate[0].id),message:"A local expense has the same reference but no cloud mapping; manual identity review is required."});continue;}
  await sharedApplyLocal(()=>xs("INSERT INTO expenses(number,date,category,description,supplier,supplier_id,amount_cents,ccy,status,bill_ref,reject_reason,created_by,created_at,paid_from,paid_at,pay_ref,paid_by,cancelled_by,cancelled_at,cancel_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",[number,r.expense_date,r.category,r.description,null,supplier.length?Number(supplier[0].local_key):null,r.amount_cents,r.currency,expenseStatus(r.status),r.reference,r.notes,r.created_by,r.created_at,r.paid_from,r.paid_at,r.payment_reference,r.paid_by,r.cancelled_by,r.cancelled_at,r.cancel_reason]));
  const inserted=await q("SELECT last_insert_rowid() AS id"),localId=String(inserted[0]?.id||"");
  if(!localId)throw new Error("Downloaded expense could not be mapped locally.");
  await saveSharedDomainMap("expense",localId,String(r.id),timestampVersion(r.updated_at),hash);
 }
}


}
async function syncSensitiveEmployeeProfiles(token:string,limit:number,result:SharedDesktopSyncResult){
 if(!await cloudPermission("payroll.prepare",token))return;
 const org=membership!.organization_id,device=await cloudDeviceId();
 const splitBankInfo=(value:any)=>{const text=String(value||""),separator=" — ",index=text.indexOf(separator);return index<0?{bank_name:null,bank_account:text||null}:{bank_name:text.slice(0,index)||null,bank_account:text.slice(index+separator.length)||null};};
 const joinBankInfo=(name:any,account:any)=>name&&account?String(name)+" — "+String(account):String(name||account||"")||null;
 const employees=await q("SELECT * FROM employees ORDER BY id LIMIT ?",[limit]);
 for(const employee of employees){
  const key=String(employee.id);if(!await sharedDomainDue("employee_payroll_profile",key))continue;
  const employeeMap=await sharedDomainMap("employee",key);
  if(!employeeMap||employeeMap.sync_state!=="synced")continue;
  const map=await sharedDomainMap("employee_payroll_profile",key);
  const bank=splitBankInfo(employee.bank_info),value={employee_id:employeeMap.cloud_id,id_number:employee.id_number||null,kra_pin:employee.kra_pin||null,nssf_number:employee.nssf_no||null,shif_number:employee.shif_no||null,bank_name:bank.bank_name,bank_account:bank.bank_account,resident:!!Number(employee.resident),insurance_premiums_cents:Number(employee.insurance_cents||0),other_deductions_cents:Number(employee.other_ded_cents||0),paye_exemption:employee.paye_exempt||null,nssf_exemption:employee.nssf_exempt||null,shif_exemption:employee.shif_exempt||null,ahl_exemption:employee.ahl_exempt||null};
  const hash=await sharedDomainFingerprint(value);
  try{
   if(!map){
    const existing=await api("/rest/v1/elitext_payroll_tax_profiles?select=id,version,id_number,kra_pin,nssf_number,shif_number,bank_name,bank_account,resident,insurance_premiums_cents,other_deductions_cents,paye_exemption,nssf_exemption,shif_exemption,ahl_exemption&organization_id=eq."+encodeURIComponent(org)+"&employee_id=eq."+encodeURIComponent(employeeMap.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(existing))throw new Error("The restricted payroll profile lookup is invalid.");
    if(existing.length){
     const r=existing[0],remoteValue={employee_id:employeeMap.cloud_id,id_number:r.id_number||null,kra_pin:r.kra_pin||null,nssf_number:r.nssf_number||null,shif_number:r.shif_number||null,bank_name:r.bank_name||null,bank_account:r.bank_account||null,resident:!!r.resident,insurance_premiums_cents:Number(r.insurance_premiums_cents||0),other_deductions_cents:Number(r.other_deductions_cents||0),paye_exemption:r.paye_exemption||null,nssf_exemption:r.nssf_exemption||null,shif_exemption:r.shif_exemption||null,ahl_exemption:r.ahl_exemption||null};
     const remoteHash=await sharedDomainFingerprint(remoteValue);
     await saveSharedDomainMap("employee_payroll_profile",key,String(r.id),Number(r.version),remoteHash);
     if(remoteHash!==hash){await sharedDomainConflict("employee_payroll_profile",key,"A payroll profile already exists in the cloud and differs from this desktop. Both copies were preserved.");result.conflicts++;}
    }else{
     const created=await api("/rest/v1/elitext_payroll_tax_profiles?select=id,version",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,...value,created_by:session!.user.id,updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("The restricted payroll profile upload was not confirmed.");
     await saveSharedDomainMap("employee_payroll_profile",key,String(created[0].id),Number(created[0].version),hash);
    }
   }else if(map.sync_state!=="conflict"){
    const remote=await api("/rest/v1/elitext_payroll_tax_profiles?select=id,version,id_number,kra_pin,nssf_number,shif_number,bank_name,bank_account,resident,insurance_premiums_cents,other_deductions_cents,paye_exemption,nssf_exemption,shif_exemption,ahl_exemption&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
    if(!Array.isArray(remote)||remote.length!==1)throw new Error("The restricted payroll profile is missing or inaccessible.");
    const r=remote[0],remoteValue={employee_id:employeeMap.cloud_id,id_number:r.id_number||null,kra_pin:r.kra_pin||null,nssf_number:r.nssf_number||null,shif_number:r.shif_number||null,bank_name:r.bank_name||null,bank_account:r.bank_account||null,resident:!!r.resident,insurance_premiums_cents:Number(r.insurance_premiums_cents||0),other_deductions_cents:Number(r.other_deductions_cents||0),paye_exemption:r.paye_exemption||null,nssf_exemption:r.nssf_exemption||null,shif_exemption:r.shif_exemption||null,ahl_exemption:r.ahl_exemption||null},remoteHash=await sharedDomainFingerprint(remoteValue);
    if(remoteHash!==map.last_synced_fingerprint&&hash!==map.last_synced_fingerprint&&remoteHash!==hash){await sharedDomainConflict("employee_payroll_profile",key,"The restricted payroll profile changed on both devices. Neither copy was overwritten.");result.conflicts++;continue;}
    if(remoteHash===hash&&hash!==map.last_synced_fingerprint){await saveSharedDomainMap("employee_payroll_profile",key,map.cloud_id,Number(r.version),hash);continue;}
    if(remoteHash!==map.last_synced_fingerprint&&hash===map.last_synced_fingerprint){
     await sharedApplyLocal(()=>xs("UPDATE employees SET id_number=?,kra_pin=?,nssf_no=?,shif_no=?,bank_info=?,resident=?,insurance_cents=?,other_ded_cents=?,paye_exempt=?,nssf_exempt=?,shif_exempt=?,ahl_exempt=? WHERE id=?",[r.id_number,r.kra_pin,r.nssf_number,r.shif_number,joinBankInfo(r.bank_name,r.bank_account),Number(r.resident),Number(r.insurance_premiums_cents),Number(r.other_deductions_cents),r.paye_exemption,r.nssf_exemption,r.shif_exemption,r.ahl_exemption,Number(employee.id)]));
     await saveSharedDomainMap("employee_payroll_profile",key,map.cloud_id,Number(r.version),remoteHash);
    }else if(hash!==map.last_synced_fingerprint&&remoteHash===map.last_synced_fingerprint){
     const updated=await api("/rest/v1/elitext_payroll_tax_profiles?organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,updated_by:session!.user.id})},token) as any[];
     if(!Array.isArray(updated)||updated.length!==1){await sharedDomainConflict("employee_payroll_profile",key,"The payroll profile changed in the cloud during the update.");result.conflicts++;continue;}
     await saveSharedDomainMap("employee_payroll_profile",key,map.cloud_id,Number(updated[0].version),hash);
    }
   }
  }catch(error){await sharedDomainFailure("employee_payroll_profile",key,error);result.errors.push({entity:"employee_payroll_profile",localId:key,message:String((error as Error)?.message||error).slice(0,500)});}
 }
 const remoteRows=await apiPaged("/rest/v1/elitext_payroll_tax_profiles?select=id,employee_id,version,id_number,kra_pin,nssf_number,shif_number,bank_name,bank_account,resident,insurance_premiums_cents,other_deductions_cents,paye_exemption,nssf_exemption,shif_exemption,ahl_exemption&organization_id=eq."+encodeURIComponent(org)+"&limit="+limit,limit,token) as any[];
 if(!Array.isArray(remoteRows))throw new Error("The restricted payroll profile list is invalid.");
 for(const r of remoteRows){
  const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee_payroll_profile' AND cloud_id=?",[org,device,r.id]);
  if(found.length)continue;
  const employee=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=? AND sync_state='synced'",[org,device,r.employee_id]);
  if(!employee.length)continue;
  const localId=Number(employee[0].local_key),localRows=await q("SELECT * FROM employees WHERE id=?",[localId]);
  if(!localRows.length)continue;
  const local=localRows[0],remoteValue={employee_id:String(r.employee_id),id_number:r.id_number||null,kra_pin:r.kra_pin||null,nssf_number:r.nssf_number||null,shif_number:r.shif_number||null,bank_name:r.bank_name||null,bank_account:r.bank_account||null,resident:!!r.resident,insurance_premiums_cents:Number(r.insurance_premiums_cents||0),other_deductions_cents:Number(r.other_deductions_cents||0),paye_exemption:r.paye_exemption||null,nssf_exemption:r.nssf_exemption||null,shif_exemption:r.shif_exemption||null,ahl_exemption:r.ahl_exemption||null};
  const localValue={employee_id:String(r.employee_id),id_number:local.id_number||null,kra_pin:local.kra_pin||null,nssf_number:local.nssf_no||null,shif_number:local.shif_no||null,...splitBankInfo(local.bank_info),resident:!!Number(local.resident),insurance_premiums_cents:Number(local.insurance_cents||0),other_deductions_cents:Number(local.other_ded_cents||0),paye_exemption:local.paye_exempt||null,nssf_exemption:local.nssf_exempt||null,shif_exemption:local.shif_exempt||null,ahl_exemption:local.ahl_exempt||null};
  const remoteHash=await sharedDomainFingerprint(remoteValue),localHash=await sharedDomainFingerprint(localValue);
  const localProfileEmpty=!local.id_number&&!local.kra_pin&&!local.nssf_no&&!local.shif_no&&!local.bank_info&&Number(local.insurance_cents||0)===0&&Number(local.other_ded_cents||0)===0&&!local.paye_exempt&&!local.nssf_exempt&&!local.shif_exempt&&!local.ahl_exempt;
  if(localHash!==remoteHash&&!localProfileEmpty){result.errors.push({entity:"employee_payroll_profile",localId:String(localId),message:"A cloud payroll profile exists for this employee but the local profile differs. Resolve the identity before applying sensitive details."});continue;}
  if(localHash!==remoteHash){
   await sharedApplyLocal(()=>xs("UPDATE employees SET id_number=?,kra_pin=?,nssf_no=?,shif_no=?,bank_info=?,resident=?,insurance_cents=?,other_ded_cents=?,paye_exempt=?,nssf_exempt=?,shif_exempt=?,ahl_exempt=? WHERE id=?",[r.id_number,r.kra_pin,r.nssf_number,r.shif_number,r.bank_account,Number(r.resident),Number(r.insurance_premiums_cents),Number(r.other_deductions_cents),r.paye_exemption,r.nssf_exemption,r.shif_exemption,r.ahl_exemption,localId]));
  }
  await saveSharedDomainMap("employee_payroll_profile",String(localId),String(r.id),Number(r.version),remoteHash);
 }
}


export async function listSharedDesktopSyncConflicts():Promise<{entityType:"order_instruction";localId:number;label:string;updatedAt:string|null;message:string}[]>{
 if(!cloudConnected())return [];
 const rows=await q("SELECT local_key,MAX(created_at) AS updated_at,MAX(last_error) AS last_error FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND status='conflict' GROUP BY local_key ORDER BY MAX(created_at) DESC",[membership!.organization_id,await cloudDeviceId()]);
 const output:any[]=[];
 for(const row of rows){
  const localId=Number(row.local_key);
  const orders=await q("SELECT number,title FROM orders WHERE id=?",[localId]);
  output.push({entityType:"order_instruction",localId,label:String(orders[0]?.number||orders[0]?.title||("Order "+localId)),updatedAt:row.updated_at?String(row.updated_at):null,message:String(row.last_error||"Instruction versions differ.")});
 }
 return output;
}

export async function listSharedDomainSyncIssues():Promise<{entityType:string;localId:string;status:string;attempts:number;lastError:string|null;nextRetryAt:string|null;updatedAt:string|null}[]>{
 if(!cloudConnected())return [];
 const org=membership!.organization_id,device=await cloudDeviceId();
 const rows=await q("SELECT o.entity_type,o.local_key,o.status,o.attempt_count,o.last_error,o.next_attempt_at,o.created_at FROM sync_shared_outbox o JOIN (SELECT entity_type,local_key,MAX(id) id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND (status IN('conflict','failed') OR last_error IS NOT NULL OR next_attempt_at IS NOT NULL) GROUP BY entity_type,local_key) latest ON latest.id=o.id ORDER BY o.id DESC LIMIT 100",[org,device]) as any[];
 return rows.map(row=>({entityType:String(row.entity_type),localId:String(row.local_key),status:String(row.status),attempts:Number(row.attempt_count||0),lastError:row.last_error||null,nextRetryAt:row.next_attempt_at||null,updatedAt:row.created_at||null}));
}
export async function retrySharedDomainSyncIssue(entityType:string,localId:string):Promise<void>{
 if(!cloudConnected())throw new Error("Connect the cloud account before retrying synchronisation.");
 if(!entityType.trim()||!localId.trim())throw new Error("A sync record type and local ID are required.");
 const org=membership!.organization_id,device=await cloudDeviceId();
 const rows=await q("SELECT status FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? ORDER BY id DESC LIMIT 1",[org,device,entityType,localId]);
 if(!rows.length)throw new Error("The queued sync issue no longer exists.");
 if(rows[0].status==="conflict"){
  await xs("UPDATE sync_shared_record_map SET sync_state='synced',last_error=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND sync_state='conflict'",[org,device,entityType,localId]);
  await xs("UPDATE sync_shared_outbox SET status='pending',attempt_count=0,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND status='conflict'",[org,device,entityType,localId]);
  return;
 }
 await xs("UPDATE sync_shared_outbox SET status='pending',attempt_count=0,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND status IN('pending','failed')",[org,device,entityType,localId]);
}

export async function resolveSharedDesktopSyncConflict(localOrderId:number,choice:"local"|"cloud"):Promise<void>{
 if(!session||!membership)throw new Error("Connect the cloud account before resolving shared-record conflicts.");
 if(!Number.isSafeInteger(localOrderId)||localOrderId<1)throw new Error("A valid local order ID is required.");
 if(choice!=="local"&&choice!=="cloud")throw new Error("Choose the local or cloud instruction version.");
 const device=await cloudDeviceId(),org=membership.organization_id,token=await accessToken(),localKey=String(localOrderId);
 const orderMap=await localCloudRecordMap("order",localOrderId);
 if(!orderMap||orderMap.sync_state!=="synced")throw new Error("The parent order mapping is unavailable. Synchronise the order first.");
 const localRows=await q("SELECT instructions FROM orders WHERE id=?",[localOrderId]);
 if(!localRows.length)throw new Error("The local order no longer exists.");
 const remoteRows=await api("/rest/v1/elitext_order_instructions?select=order_id,instructions,version&organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id),{method:"GET"},token) as any[];
 if(!Array.isArray(remoteRows)||remoteRows.length!==1)throw new Error("The cloud instruction record is missing or inaccessible. Automatic resolution is disabled.");
 let remote=remoteRows[0];
 if(choice==="local"){
  const localValue=String(localRows[0].instructions||""),version=Number(remote.version);
  await api("/rest/v1/elitext_order_instructions?organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id)+"&version=eq."+version,{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({instructions:localValue,updated_by:session.user.id})},token);
  const confirmed=await api("/rest/v1/elitext_order_instructions?select=instructions,version&organization_id=eq."+encodeURIComponent(org)+"&order_id=eq."+encodeURIComponent(orderMap.cloud_id),{method:"GET"},token) as any[];
  if(!Array.isArray(confirmed)||confirmed.length!==1||Number(confirmed[0].version)!==version+1||String(confirmed[0].instructions||"")!==localValue)throw new Error("The local instruction version could not be confirmed in the cloud.");
  remote=confirmed[0];
 }else{
  await xs("INSERT INTO sync_metadata(key,value) VALUES('cloud_sync_apply','1') ON CONFLICT(key) DO UPDATE SET value='1'");
  try{await xs("UPDATE orders SET instructions=? WHERE id=?",[String(remote.instructions||""),localOrderId])}
  finally{await xs("UPDATE sync_metadata SET value='0' WHERE key='cloud_sync_apply'");}
 }
 await xs("INSERT INTO sync_shared_record_map(organization_id,device_id,entity_type,local_key,cloud_id,base_remote_version,last_synced_fingerprint,sync_state,last_error) VALUES(?,?, 'order_instruction',?,?,?,?, 'synced',NULL) ON CONFLICT(organization_id,device_id,entity_type,local_key) DO UPDATE SET cloud_id=excluded.cloud_id,base_remote_version=excluded.base_remote_version,last_synced_fingerprint=excluded.last_synced_fingerprint,sync_state='synced',last_error=NULL,updated_at=CURRENT_TIMESTAMP",
  [org,device,localKey,orderMap.cloud_id,Number(remote.version),await operationalFingerprint({instructions:String(remote.instructions||"")})]);
 await xs("UPDATE sync_shared_outbox SET status='synced',last_error=NULL,synced_at=CURRENT_TIMESTAMP,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type='order_instruction' AND local_key=? AND status IN('pending','conflict','failed')",[org,device,localKey]);
}


/** Bidirectional V14 production master and task sync. All writes are version checked;
 * unresolved divergent edits remain in the shared outbox as conflicts. */
async function syncProductionTaskRecords(token:string,limit:number,result:SharedDesktopSyncResult){
 if(!session||!membership)return;
 const org=membership.organization_id,device=await cloudDeviceId();
 const canWriterView=await cloudPermission("writers.view",token)||allowed("portal.writer"),canWriterManage=await cloudPermission("writers.manage",token);
 const canTaskView=await cloudPermission("tasks.view_all",token)||allowed("tasks.manage")||allowed("portal.writer");
 const canTaskManage=await cloudPermission("tasks.manage",token);
 if(!canWriterView&&!canWriterManage&&!canTaskView&&!canTaskManage)return;
 const profiles=await apiPaged("/rest/v1/elitext_member_profiles?select=user_id,display_name&organization_id=eq."+encodeURIComponent(org),limit,token,"user_id") as any[];
 const localUserForCloud=async(id:string|null)=>{
  if(!id)return null;
  const profile=profiles.find((p:any)=>p.user_id===id);
  if(!profile?.display_name)return null;
  const users=await q("SELECT id,username,full_name FROM users WHERE active=1 AND lower(trim(full_name))=lower(trim(?))",[profile.display_name]);
  return users.length===1?users[0]:null;
 };
 const cloudUserForLocal=async(username:string|null)=>{
  if(!username)return null;
  if(username===me()?.username)return session!.user.id;
  const users=await q("SELECT full_name FROM users WHERE lower(username)=lower(?) AND active=1",[username]);
  if(users.length!==1)return null;
  const matches=profiles.filter((p:any)=>String(p.display_name||"").trim().toLowerCase()===String(users[0].full_name||"").trim().toLowerCase());
  return matches.length===1?String(matches[0].user_id):null;
 };
 const fail=(entity:string,key:string,error:unknown)=>result.errors.push({entity,localId:key,message:String((error as Error)?.message||error).slice(0,500)});
 const ack=async(entity:string,key:string)=>xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND status='pending'",[org,device,entity,key]);
 const linkJournal=async(localId:number,cloudDistributionId:string)=>{const journals=await q("SELECT id FROM journal_entries WHERE source='owner_distribution' AND source_id=? AND status='posted' ORDER BY id DESC LIMIT 1",[String(localId)]);if(!journals.length)return;const journalMap=await sharedDomainMap("journal_entry",String(journals[0].id));if(journalMap?.cloud_id)await api("/rest/v1/rpc/elitext_link_owner_distribution_journal",{method:"POST",body:JSON.stringify({p_organization_id:org,p_distribution_id:cloudDistributionId,p_journal_id:journalMap.cloud_id})},token);};

 const fingerprint=(v:any)=>sharedDomainFingerprint(v);
 const canAssignOrders=await cloudPermission("orders.assign",token),canUpdateStages=await cloudPermission("orders.update_stage",token),canReviewOrders=await cloudPermission("orders.review",token)||canUpdateStages;
 if(canAssignOrders||canUpdateStages||canReviewOrders||allowed("orders.view")||allowed("portal.writer")){
  const workflows=await apiPaged("/rest/v1/elitext_order_workflows?select=order_id,assigned_to,production_stage,paused_from_stage,version,updated_at&organization_id=eq."+encodeURIComponent(org)+"&order=updated_at.asc",limit,token,"order_id") as any[];
  const cloudOrders=await apiPaged("/rest/v1/elitext_orders?select=id,version,pages_submitted,pages_approved,status&organization_id=eq."+encodeURIComponent(org),limit,token) as any[];
  if(canAssignOrders||canUpdateStages||canReviewOrders||allowed("portal.writer")){
   const localOrders=await q("SELECT id,writer_id,status,pages_submitted,pages_approved FROM orders ORDER BY id LIMIT ?",[limit]);
   for(const order of localOrders){
    try{
     const localOrderId=Number(order.id),orderMap=await localCloudRecordMap("order",localOrderId);
     if(!orderMap||orderMap.sync_state!=="synced")continue;
     const remoteOrder=cloudOrders.find((r:any)=>r.id===orderMap.cloud_id);
     let wf=workflows.find((w:any)=>w.order_id===orderMap.cloud_id),createdWorkflow=false;
     let localAssignedTo:string|null=wf?.assigned_to||null;
     if(canAssignOrders&&order.writer_id){
      const writer=await q("SELECT user_id FROM writers WHERE id=?",[order.writer_id]);
      if(writer[0]?.user_id){const user=await q("SELECT username FROM users WHERE id=?",[writer[0].user_id]);localAssignedTo=await cloudUserForLocal(String(user[0]?.username||""));}
      if(!localAssignedTo)throw new Error("The assigned writer is not linked to a cloud team member.");
     }
     if(!wf&&canAssignOrders){
      const initialized=await api("/rest/v1/rpc/elitext_assign_order",{method:"POST",body:JSON.stringify({p_organization_id:org,p_order_id:orderMap.cloud_id,p_assigned_to:order.writer_id?localAssignedTo:null,p_expected_version:0})},token) as any;
      if(!initialized||String(initialized.order_id)!==String(orderMap.cloud_id)||!Number.isSafeInteger(Number(initialized.version)))throw new Error("The shared production workflow could not be initialized for this order.");
      wf=initialized;workflows.push(initialized);createdWorkflow=true;localAssignedTo=initialized.assigned_to||null;
     }
     if(!wf)continue;
     const localStageByStatus:Record<string,string>={New:"Not Started",Assigned:"Drafting","In Progress":"Editing",Submitted:"Quality Review",Revision:"Revision","Revision requested":"Revision",Approved:"Ready for Delivery",Completed:"Delivered",Delivered:"Delivered",Paused:"Paused"};
     const desiredStage=localStageByStatus[String(order.status)]||wf.production_stage;
     const localValue={assigned_to:localAssignedTo,production_stage:desiredStage,paused_from_stage:wf.paused_from_stage||null};
     const remoteValue={assigned_to:wf.assigned_to||null,production_stage:String(wf.production_stage),paused_from_stage:wf.paused_from_stage||null};
     const localHash=await fingerprint(localValue),remoteHash=await fingerprint(remoteValue);
     const workflowMap=await sharedDomainMap("production_workflow",String(localOrderId));
     if(workflowMap?.sync_state==="conflict")continue;
     let pushLocal=createdWorkflow;
     if(workflowMap){
      const localChanged=localHash!==workflowMap.last_synced_fingerprint;
      const remoteChanged=remoteHash!==workflowMap.last_synced_fingerprint;
      if(localChanged&&remoteChanged&&localHash!==remoteHash){
       await sharedDomainConflict("production_workflow",String(localOrderId),"Local state: "+desiredStage+" / assignee "+(localAssignedTo||"unassigned")+". Cloud state: "+wf.production_stage+" / assignee "+(wf.assigned_to||"unassigned")+". Neither side was overwritten; reconcile both copies, then recheck this issue.");
       continue;
      }
      pushLocal=localChanged&&!remoteChanged;
     }
     let version=Number(wf.version),current=String(wf.production_stage);
     const moveStage=async(stage:string)=>{
      if(!canUpdateStages)throw new Error("This account cannot update the shared production stage.");
      const moved=await api("/rest/v1/rpc/elitext_update_order_stage",{method:"POST",body:JSON.stringify({p_organization_id:org,p_order_id:orderMap.cloud_id,p_stage:stage,p_expected_version:version})},token) as any;
      if(moved?.version)version=Number(moved.version);current=stage;Object.assign(wf,moved);
     };
     const ensureStage=async(target:string)=>{
      if(current===target)return;
      const next:Record<string,string[]>={"Not Started":["Drafting","Paused"],Drafting:["Editing","Paused"],Editing:["Quality Review","Revision","Paused"],"Quality Review":["Revision","Ready for Delivery","Paused"],Revision:["Editing","Quality Review","Paused"],"Ready for Delivery":["Delivered","Paused"],Paused:wf.paused_from_stage?[String(wf.paused_from_stage)]:[],Delivered:[]};
      const queue:{stage:string;path:string[]}[]=[{stage:current,path:[]}],seen=new Set<string>([current]);let path:string[]|null=null;
      while(queue.length){const item=queue.shift()!;if(item.stage===target){path=item.path;break;}for(const step of next[item.stage]||[]){if(!seen.has(step)){seen.add(step);queue.push({stage:step,path:[...item.path,step]});}}}
      if(!path)throw new Error("The shared production workflow cannot move from "+current+" to "+target+". Refresh and review the order stage.");
      for(const step of path)await moveStage(step);
     };
     if(pushLocal){
      if(canAssignOrders&&order.writer_id&&(wf.assigned_to||null)!==localAssignedTo){
       const updated=await api("/rest/v1/rpc/elitext_assign_order",{method:"POST",body:JSON.stringify({p_organization_id:org,p_order_id:orderMap.cloud_id,p_assigned_to:localAssignedTo,p_expected_version:version})},token) as any;
       if(updated?.version)version=Number(updated.version);Object.assign(wf,updated);
      }
      if(order.status==="Submitted"&&(order.pages_submitted||0)>0&&(wf.assigned_to===session.user.id||canUpdateStages)){
       if(current==="Paused")await ensureStage(wf.paused_from_stage==="Quality Review"?"Quality Review":"Editing");
       if(canUpdateStages&&["Not Started","Drafting"].includes(current))await ensureStage("Editing");
       if(["Not Started","Drafting","Editing","Revision"].includes(current)){
        const submitted=await api("/rest/v1/rpc/elitext_submit_order_work",{method:"POST",body:JSON.stringify({p_organization_id:org,p_order_id:orderMap.cloud_id,p_pages_submitted:Number(order.pages_submitted),p_writer_notes:null,p_expected_order_version:Number(remoteOrder?.version||0),p_expected_workflow_version:version})},token) as any;
        if(submitted?.workflow?.version)version=Number(submitted.workflow.version);
        if(submitted?.workflow)Object.assign(wf,submitted.workflow);
        if(submitted?.order&&remoteOrder)Object.assign(remoteOrder,submitted.order);
        current="Quality Review";
       }
      }else if(["Approved","Revision","Revision requested"].includes(String(order.status))&&canReviewOrders){
       const decision=order.status==="Approved"?"Approved":"Revision";
       const finalStage=decision==="Approved"?"Ready for Delivery":"Revision";
       if(current==="Paused"&&wf.paused_from_stage===finalStage)await ensureStage(finalStage);
       if(!(current===finalStage&&remoteOrder?.status===decision)){
        if(current!=="Quality Review")await ensureStage("Quality Review");
        const reviewed=await api("/rest/v1/rpc/elitext_review_order_work",{method:"POST",body:JSON.stringify({p_organization_id:org,p_order_id:orderMap.cloud_id,p_decision:decision,p_pages_approved:Number(order.pages_approved||0),p_note:null,p_expected_order_version:Number(remoteOrder?.version||0),p_expected_workflow_version:version})},token) as any;
        if(reviewed?.workflow?.version)version=Number(reviewed.workflow.version);
        if(reviewed?.workflow)Object.assign(wf,reviewed.workflow);
        if(reviewed?.order&&remoteOrder)Object.assign(remoteOrder,reviewed.order);
        current=String(reviewed?.workflow?.production_stage||current);
       }
      }else if(canUpdateStages&&desiredStage!==current){
       await ensureStage(desiredStage);
      }
     }
     const finalValue={assigned_to:wf.assigned_to||null,production_stage:String(wf.production_stage),paused_from_stage:wf.paused_from_stage||null};
     const finalHash=await fingerprint(finalValue),matchesLocal=(finalValue.assigned_to||null)===localAssignedTo&&String(finalValue.production_stage)===desiredStage;
     if(pushLocal&&!matchesLocal)throw new Error("The cloud workflow did not accept the local assignment or stage change. The local version remains pending for retry.");
     if(pushLocal||localHash===remoteHash)await saveSharedDomainMap("production_workflow",String(localOrderId),String(orderMap.cloud_id),version,finalHash);
    }catch(error){fail("production_order",String(order.id),error)}
   }
  }
  for(const wf of workflows){
   try{
    const mapped=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='order' AND cloud_id=? AND sync_state='synced'",[org,device,wf.order_id]);if(!mapped.length)continue;
    const orderId=Number(mapped[0].local_id),workflowMap=await sharedDomainMap("production_workflow",String(orderId));
    if(workflowMap?.sync_state==="conflict"){result.conflicts++;continue;}
    const writerUser=await localUserForCloud(wf.assigned_to);
    const writer=writerUser?await q("SELECT id FROM writers WHERE user_id=?",[writerUser.id]):[];
    const stageStatus:Record<string,string>={"Not Started":"New",Drafting:"Assigned",Editing:"In Progress","Quality Review":"Submitted",Revision:"Revision requested","Ready for Delivery":"Approved",Delivered:"Delivered",Paused:"Paused"};
    const remoteOrder=cloudOrders.find((r:any)=>r.id===wf.order_id);
    const status=remoteOrder?.status==="Cancelled"?"Cancelled":stageStatus[wf.production_stage]||remoteOrder?.status||"New";
    await sharedApplyLocal(()=>xs("UPDATE orders SET writer_id=?,status=?,pages_submitted=?,pages_approved=? WHERE id=?",[writer[0]?.id??null,status,remoteOrder?.pages_submitted??null,remoteOrder?.pages_approved??null,orderId]));
    const finalValue={assigned_to:wf.assigned_to||null,production_stage:String(wf.production_stage),paused_from_stage:wf.paused_from_stage||null};
    await saveSharedDomainMap("production_workflow",String(orderId),String(wf.order_id),Number(wf.version),await fingerprint(finalValue));
   }catch(error){fail("production_order",String(wf.order_id),error)}
  }
 }
 if(canWriterView||canWriterManage){
  const remoteRows=await apiPaged("/rest/v1/elitext_writers?select=id,user_id,full_name,email,phone,classification,status,notes,version,updated_at,deleted_at&organization_id=eq."+encodeURIComponent(org)+"&order=updated_at.asc,id.asc",limit,token) as any[];
  if(!Array.isArray(remoteRows))throw new Error("Cloud writer list is invalid.");
  if(canWriterManage&&allowed("writers.edit")){
   const locals=await q("SELECT w.* FROM writers w WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='writer' AND m.local_key=CAST(w.id AS TEXT) AND m.sync_state IN('synced','conflict')) OR EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.organization_id=? AND o.device_id=? AND o.entity_type='writer' AND o.local_key=CAST(w.id AS TEXT) AND o.status='pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at<=CURRENT_TIMESTAMP)) ORDER BY w.id LIMIT ?",[org,device,org,device,limit]);
   for(const local of locals){
    const key=String(local.id);
    try{
     if(!(await sharedDomainDue("writer",key)))continue;
     const hash=await fingerprint({full_name:local.full_name,email:local.email||null,phone:local.phone||null,classification:local.classification,status:local.status,notes:local.notes||null});
     let map=await sharedDomainMap("writer",key);
     if(!map){
      const remoteUser=await cloudUserForLocal(local.user_id?String((await q("SELECT username FROM users WHERE id=?",[local.user_id]))[0]?.username||""):null);
      if(local.user_id&&!remoteUser)throw new Error("The linked writer account could not be matched uniquely to a cloud team member; the link was preserved locally.");
      const created=await api("/rest/v1/elitext_writers",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,user_id:remoteUser,full_name:local.full_name,email:local.email||null,phone:local.phone||null,classification:local.classification,status:local.status==="Active"?"Active":"Inactive",notes:local.notes||null,updated_by:session.user.id})},token) as any[];
      if(!Array.isArray(created)||created.length!==1)throw new Error("Cloud writer creation could not be confirmed.");
      await saveSharedDomainMap("writer",key,String(created[0].id),Number(created[0].version),await fingerprint({full_name:created[0].full_name,email:created[0].email,phone:created[0].phone,classification:created[0].classification,status:created[0].status,notes:created[0].notes}));
     }else{
      const remote=remoteRows.find((r:any)=>r.id===map!.cloud_id);
      if(!remote)throw new Error("Mapped cloud writer was removed; local record preserved.");
      if(Number(remote.version)!==Number(map.base_remote_version)){
       const localUnchanged=hash===map.last_synced_fingerprint;
       if(!localUnchanged){await sharedDomainConflict("writer",key,"Writer profile changed on desktop and cloud. Neither version was overwritten.");continue;}
       await sharedApplyLocal(()=>xs("UPDATE writers SET full_name=?,email=?,phone=?,classification=?,status=?,notes=? WHERE id=?",[remote.full_name,remote.email,remote.phone,remote.classification,remote.status,remote.notes,local.id]));
       await saveSharedDomainMap("writer",key,String(remote.id),Number(remote.version),await fingerprint({full_name:remote.full_name,email:remote.email,phone:remote.phone,classification:remote.classification,status:remote.status,notes:remote.notes}));
      }else if(hash!==map.last_synced_fingerprint){
       const updated=await api("/rest/v1/elitext_writers?id=eq."+encodeURIComponent(map.cloud_id)+"&organization_id=eq."+encodeURIComponent(org)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({full_name:local.full_name,email:local.email||null,phone:local.phone||null,classification:local.classification,status:local.status==="Active"?"Active":"Inactive",notes:local.notes||null,updated_by:session.user.id})},token) as any[];
       if(!Array.isArray(updated)||updated.length!==1)throw new Error("Writer changed during desktop upload.");
       await saveSharedDomainMap("writer",key,String(updated[0].id),Number(updated[0].version),await fingerprint({full_name:updated[0].full_name,email:updated[0].email,phone:updated[0].phone,classification:updated[0].classification,status:updated[0].status,notes:updated[0].notes}));
      }
     }
     await ack("writer",key);
    }catch(error){fail("writer",key,error);await sharedDomainFailure("writer",key,error)}
   }
  }
  if(canWriterView){
   for(const remote of remoteRows){
    try{
     const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='writer' AND cloud_id=?",[org,device,remote.id]);
     if(found.length){
      const localId=Number(found[0].local_key),localRows=await q("SELECT * FROM writers WHERE id=?",[localId]),map=await sharedDomainMap("writer",String(localId));
      if(!localRows.length||!map)continue;
      if(Number(remote.version)>Number(map.base_remote_version)){
       const local=localRows[0],localHash=await fingerprint({full_name:local.full_name,email:local.email,phone:local.phone,classification:local.classification,status:local.status,notes:local.notes});
       const remoteHash=await fingerprint({full_name:remote.full_name,email:remote.email,phone:remote.phone,classification:remote.classification,status:remote.status,notes:remote.notes});
       const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='writer' AND local_key=? AND status='pending' LIMIT ?",[org,device,String(localId),1]);
       if(!pending.length&&localHash===map.last_synced_fingerprint){
        const localUser=await localUserForCloud(remote.user_id);
        if(remote.user_id&&!localUser)throw new Error("Cloud writer account has no matching local user; local account link was preserved.");
        await sharedApplyLocal(()=>xs("UPDATE writers SET user_id=?,full_name=?,email=?,phone=?,classification=?,status=?,notes=? WHERE id=?",[localUser?.id??null,remote.full_name,remote.email,remote.phone,remote.classification,remote.status,remote.notes,localId]));
        await saveSharedDomainMap("writer",String(localId),String(remote.id),Number(remote.version),remoteHash);
       }else if(remoteHash!==map.last_synced_fingerprint)await sharedDomainConflict("writer",String(localId),"Writer profile changed on desktop and cloud. Neither version was overwritten.");
      }
      continue;
     }
     const localUser=await localUserForCloud(remote.user_id);
     if(remote.user_id&&!localUser)throw new Error("Cloud writer account has no matching local user. The profile was not imported to avoid losing its account link.");
     const created=await sharedApplyLocal(()=>xs("INSERT INTO writers(user_id,full_name,email,phone,classification,status,notes) VALUES(?,?,?,?,?,?,?)",[localUser?.id??null,remote.full_name,remote.email,remote.phone,remote.classification,remote.status,remote.notes]));
     const localId=Number((created as any).lastInsertId);
     await saveSharedDomainMap("writer",String(localId),String(remote.id),Number(remote.version),await fingerprint({full_name:remote.full_name,email:remote.email,phone:remote.phone,classification:remote.classification,status:remote.status,notes:remote.notes}));
    }catch(error){fail("writer",String(remote.id),error)}
   }
  }
 }
 if(canTaskView||canTaskManage){
  const remoteTasks=await apiPaged("/rest/v1/elitext_tasks?select=id,title,description,assignee_id,created_by,priority,status,due_date,link_type,link_ref,done_at,version,updated_at,created_at,deleted_at&organization_id=eq."+encodeURIComponent(org)+"&order=updated_at.asc,id.asc",limit,token) as any[];
  if(!Array.isArray(remoteTasks))throw new Error("Cloud task list is invalid.");
  if(canTaskManage||allowed("tasks.manage")){
   const locals=await q("SELECT t.* FROM tasks t WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='task' AND m.local_key=CAST(t.id AS TEXT) AND m.sync_state IN('synced','conflict')) OR EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.organization_id=? AND o.device_id=? AND o.entity_type='task' AND o.local_key=CAST(t.id AS TEXT) AND o.status='pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at<=CURRENT_TIMESTAMP)) ORDER BY t.id LIMIT ?",[org,device,org,device,limit]);
   for(const local of locals){
    const key=String(local.id);
    try{
     if(!(await sharedDomainDue("task",key)))continue;
     const assignee=await cloudUserForLocal(String(local.assignee||"")),creator=await cloudUserForLocal(String(local.created_by||""));
     if(!assignee||!creator)throw new Error("Task assignee or creator could not be matched uniquely to an active cloud team member. Link the account before synchronising.");
     const value={title:local.title,description:local.description||null,assignee_id:assignee,priority:local.priority,status:local.status,due_date:local.due_date||null,link_type:local.link_type||null,link_ref:local.link_ref||null,done_at:local.done_at||null};
     const hash=await fingerprint(value),map=await sharedDomainMap("task",key);
     if(!map){
      const created=await api("/rest/v1/elitext_tasks",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,organization_id:org,created_by:creator,updated_by:session.user.id})},token) as any[];
      if(!Array.isArray(created)||created.length!==1)throw new Error("Cloud task creation could not be confirmed.");
      await saveSharedDomainMap("task",key,String(created[0].id),Number(created[0].version),await fingerprint({title:created[0].title,description:created[0].description,assignee_id:created[0].assignee_id,priority:created[0].priority,status:created[0].status,due_date:created[0].due_date,link_type:created[0].link_type,link_ref:created[0].link_ref,done_at:created[0].done_at}));
     }else{
      const remote=remoteTasks.find((r:any)=>r.id===map.cloud_id);
      if(!remote)throw new Error("Mapped cloud task was removed; local task preserved.");
      const remoteValue={title:remote.title,description:remote.description,assignee_id:remote.assignee_id,priority:remote.priority,status:remote.status,due_date:remote.due_date,link_type:remote.link_type,link_ref:remote.link_ref,done_at:remote.done_at};
      if(Number(remote.version)!==Number(map.base_remote_version)){
       if(hash!==map.last_synced_fingerprint){await sharedDomainConflict("task",key,"Task changed on desktop and cloud. Neither version was overwritten.");continue;}
       const localAssignee=await localUserForCloud(remote.assignee_id),localCreator=await localUserForCloud(remote.created_by);
       if(!localAssignee||!localCreator)throw new Error("Cloud task users do not have matching local accounts.");
       await sharedApplyLocal(()=>xs("UPDATE tasks SET title=?,description=?,assignee=?,created_by=?,priority=?,status=?,due_date=?,link_type=?,link_ref=?,done_at=? WHERE id=?",[remote.title,remote.description,localAssignee.username,localCreator.username,remote.priority,remote.status,remote.due_date,remote.link_type,remote.link_ref,remote.done_at,local.id]));
       await saveSharedDomainMap("task",key,String(remote.id),Number(remote.version),await fingerprint(remoteValue));
      }else if(hash!==map.last_synced_fingerprint){
       const updated=await api("/rest/v1/elitext_tasks?id=eq."+encodeURIComponent(map.cloud_id)+"&organization_id=eq."+encodeURIComponent(org)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,updated_by:session.user.id})},token) as any[];
       if(!Array.isArray(updated)||updated.length!==1)throw new Error("Task changed during desktop upload.");
       await saveSharedDomainMap("task",key,String(updated[0].id),Number(updated[0].version),await fingerprint({title:updated[0].title,description:updated[0].description,assignee_id:updated[0].assignee_id,priority:updated[0].priority,status:updated[0].status,due_date:updated[0].due_date,link_type:updated[0].link_type,link_ref:updated[0].link_ref,done_at:updated[0].done_at}));
      }
     }
     await ack("task",key);
    }catch(error){fail("task",key,error);await sharedDomainFailure("task",key,error)}
   }
  }
  if(canTaskView){
   for(const remote of remoteTasks){
    try{
     const existing=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='task' AND cloud_id=?",[org,device,remote.id]);
     if(existing.length){
      const localId=Number(existing[0].local_key),localRows=await q("SELECT * FROM tasks WHERE id=?",[localId]),map=await sharedDomainMap("task",String(localId));
      if(!localRows.length||!map)continue;
      if(Number(remote.version)>Number(map.base_remote_version)){
       const local=localRows[0],localAssignee=await cloudUserForLocal(String(local.assignee||"")),localCreator=await cloudUserForLocal(String(local.created_by||""));
       const localHash=await fingerprint({title:local.title,description:local.description||null,assignee_id:localAssignee,priority:local.priority,status:local.status,due_date:local.due_date||null,link_type:local.link_type||null,link_ref:local.link_ref||null,done_at:local.done_at||null});
       const remoteHash=await fingerprint({title:remote.title,description:remote.description,assignee_id:remote.assignee_id,priority:remote.priority,status:remote.status,due_date:remote.due_date,link_type:remote.link_type,link_ref:remote.link_ref,done_at:remote.done_at});
       const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='task' AND local_key=? AND status='pending' LIMIT ?",[org,device,String(localId),1]);
       if(!pending.length&&localHash===map.last_synced_fingerprint){
        const assignee=await localUserForCloud(remote.assignee_id),creator=await localUserForCloud(remote.created_by);
        if(!assignee||!creator)throw new Error("Cloud task users do not have matching local accounts.");
        await sharedApplyLocal(()=>xs("UPDATE tasks SET title=?,description=?,assignee=?,created_by=?,priority=?,status=?,due_date=?,link_type=?,link_ref=?,done_at=? WHERE id=?",[remote.title,remote.description,assignee.username,creator.username,remote.priority,remote.status,remote.due_date,remote.link_type,remote.link_ref,remote.done_at,localId]));
        await saveSharedDomainMap("task",String(localId),String(remote.id),Number(remote.version),remoteHash);
       }else if(remoteHash!==map.last_synced_fingerprint)await sharedDomainConflict("task",String(localId),"Task changed on desktop and cloud. Neither version was overwritten.");
      }
      continue;
     }
     const assignee=await localUserForCloud(remote.assignee_id),creator=await localUserForCloud(remote.created_by);
     if(!assignee||!creator)continue;
     const created=await sharedApplyLocal(()=>xs("INSERT INTO tasks(title,description,assignee,created_by,priority,status,due_date,link_type,link_ref,done_at) VALUES(?,?,?,?,?,?,?,?,?,?)",[remote.title,remote.description,assignee.username,creator.username,remote.priority,remote.status,remote.due_date,remote.link_type,remote.link_ref,remote.done_at]));
     const localId=Number((created as any).lastInsertId);
     await saveSharedDomainMap("task",String(localId),String(remote.id),Number(remote.version),await fingerprint({title:remote.title,description:remote.description,assignee_id:remote.assignee_id,priority:remote.priority,status:remote.status,due_date:remote.due_date,link_type:remote.link_type,link_ref:remote.link_ref,done_at:remote.done_at}));
    }catch(error){fail("task",String(remote.id),error)}
   }
  }
  // Comments are append-only. Stable local/cloud maps make retries idempotent.
  if(canTaskView||canTaskManage){
   const localComments=await q("SELECT c.* FROM task_comments c WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='task_comment' AND m.local_key=CAST(c.id AS TEXT)) ORDER BY c.id LIMIT ?",[org,device,limit]);
   for(const comment of localComments){
    const key=String(comment.id);
    try{
     if(!(await sharedDomainDue("task_comment",key)))continue;
     if(await sharedDomainMap("task_comment",key))continue;
     const task=await sharedDomainMap("task",String(comment.task_id)),author=await cloudUserForLocal(String(comment.by_user||""));
     if(!task||!author)throw new Error("Synchronise the task and link its comment author to a cloud team member.");
     const created=await api("/rest/v1/elitext_task_comments",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({organization_id:org,task_id:task.cloud_id,by_user:author,text:comment.text})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("Task comment upload could not be confirmed.");
     await saveSharedDomainMap("task_comment",key,String(created[0].id),1,await fingerprint({task_id:task.cloud_id,by_user:author,text:comment.text}));
     await ack("task_comment",key);
    }catch(error){fail("task_comment",key,error);await sharedDomainFailure("task_comment",key,error)}
   }
   const remoteComments=await apiPaged("/rest/v1/elitext_task_comments?select=id,task_id,by_user,text,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=created_at.asc,id.asc",limit,token) as any[];
   for(const comment of remoteComments){
    try{
     const existing=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='task_comment' AND cloud_id=?",[org,device,comment.id]);if(existing.length)continue;
     const task=await q("SELECT local_id FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='task' AND cloud_id=? AND sync_state='synced'",[org,device,comment.task_id]);if(!task.length)continue;
     const profile=profiles.find((p:any)=>p.user_id===comment.by_user),author=await localUserForCloud(comment.by_user);
     const byUser=author?.username||profile?.display_name||"Cloud team member";
     const created=await sharedApplyLocal(()=>xs("INSERT INTO task_comments(task_id,by_user,text,at) VALUES(?,?,?,?)",[Number(task[0].local_id),byUser,comment.text,comment.created_at]));
     const localId=String((created as any).lastInsertId);
     await saveSharedDomainMap("task_comment",localId,String(comment.id),1,await fingerprint({task_id:comment.task_id,by_user:comment.by_user,text:comment.text}));
    }catch(error){fail("task_comment",String(comment.id),error)}
   }
  }
  // Preserve the desktop order activity feed while preventing actor impersonation.
  if(allowed("orders.view")||allowed("portal.writer")||canAssignOrders||canUpdateStages||canReviewOrders){
   const localEvents=await q("SELECT e.* FROM order_events e WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='order_activity' AND m.local_key=CAST(e.id AS TEXT)) ORDER BY e.id LIMIT ?",[org,device,limit]);
   for(const event of localEvents){
    const key=String(event.id);
    try{
     if(!(await sharedDomainDue("order_activity",key)))continue;
     if(await sharedDomainMap("order_activity",key))continue;
     const order=await localCloudRecordMap("order",Number(event.order_id));
     if(!order||order.sync_state!=="synced")throw new Error("Synchronise the parent order before its activity.");
     const actor=await cloudUserForLocal(String(event.username||""));
     if(actor!==session!.user.id){await sharedDomainConflict("order_activity",key,"Historical activity belongs to another local user. It was preserved rather than uploaded under the current cloud identity.");continue;}
     const detail="["+String(event.kind||"Activity")+"] "+String(event.detail||"");
     const created=await api("/rest/v1/rpc/elitext_record_order_activity",{method:"POST",body:JSON.stringify({p_organization_id:org,p_order_id:order.cloud_id,p_detail:detail,p_occurred_at:event.at||null})},token) as any;
     if(!created?.id)throw new Error("Order activity upload could not be confirmed.");
     await saveSharedDomainMap("order_activity",key,String(created.id),1,await fingerprint({order_id:order.cloud_id,detail,actor_id:session!.user.id}));
     await ack("order_activity",key);
    }catch(error){fail("order_activity",key,error);await sharedDomainFailure("order_activity",key,error)}
   }
   const remoteActivity=await apiPaged("/rest/v1/elitext_order_activity?select=id,order_id,event_type,detail,actor_id,occurred_at&organization_id=eq."+encodeURIComponent(org)+"&order=occurred_at.asc,id.asc",limit,token) as any[];
   for(const activity of remoteActivity){
    try{
     const existing=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='order_activity' AND cloud_id=?",[org,device,activity.id]);if(existing.length)continue;
     const order=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='order' AND cloud_id=? AND sync_state='synced'",[org,device,activity.order_id]);if(!order.length)continue;
     const profile=profiles.find((p:any)=>p.user_id===activity.actor_id),author=await localUserForCloud(activity.actor_id);
     const username=author?.username||profile?.display_name||"Cloud team member";
     const created=await sharedApplyLocal(()=>xs("INSERT INTO order_events(order_id,at,username,kind,detail) VALUES(?,?,?,?,?)",[Number(order[0].local_id),activity.occurred_at,username,activity.event_type,activity.detail||""]));
     const localId=String((created as any).lastInsertId);
     await saveSharedDomainMap("order_activity",localId,String(activity.id),1,await fingerprint({order_id:activity.order_id,event_type:activity.event_type,detail:activity.detail,actor_id:activity.actor_id}));
    }catch(error){fail("order_activity",String(activity.id),error)}
   }
  }
 }
}


/** Owner identities and historical distributions are migrated without re-attributing records. */
async function syncOwnerRecords(token:string,limit:number,result:SharedDesktopSyncResult){
 if(!session||!membership)return;
 const org=membership.organization_id,device=await cloudDeviceId();
 const canManage=await cloudPermission("owner.manage",token),canView=await cloudPermission("owner.view",token)||canManage;
 if(!canView)return;
 // Keep the owner-distribution journal link helper in this sync scope. It must
 // be available for both locally uploaded distributions and records discovered
 // during the reverse (cloud-to-desktop) pass.
 const linkJournal=async(localId:number,cloudDistributionId:string)=>{
  const journals=await q("SELECT id FROM journal_entries WHERE source='owner_distribution' AND source_id=? AND status='posted' ORDER BY id DESC LIMIT 1",[String(localId)]);
  if(!journals.length)return;
  const journalMap=await sharedDomainMap("journal_entry",String(journals[0].id));
  if(journalMap?.cloud_id)await api("/rest/v1/rpc/elitext_link_owner_distribution_journal",{method:"POST",body:JSON.stringify({p_organization_id:org,p_distribution_id:cloudDistributionId,p_journal_id:journalMap.cloud_id})},token);
 };
 const fp=(value:Record<string,unknown>)=>operationalFingerprint(value);
 const memberProfiles=await apiPaged("/rest/v1/elitext_member_profiles?select=user_id,display_name&organization_id=eq."+encodeURIComponent(org),limit,token,"user_id") as any[];
 const localUserForCloud=async(id:string|null)=>{if(!id)return null;const profile=memberProfiles.find((p:any)=>p.user_id===id);if(!profile?.display_name)return null;const users=await q("SELECT id,username,full_name FROM users WHERE active=1 AND lower(trim(full_name))=lower(trim(?))",[profile.display_name]);return users.length===1?users[0]:null};
 const cloudUserForLocal=async(username:string|null)=>{if(!username)return null;if(username===me()?.username)return session!.user.id;const users=await q("SELECT full_name FROM users WHERE lower(username)=lower(?) AND active=1",[username]);if(users.length!==1)return null;const matches=memberProfiles.filter((p:any)=>String(p.display_name||"").trim().toLowerCase()===String(users[0].full_name||"").trim().toLowerCase());return matches.length===1?String(matches[0].user_id):null};
 const fail=async(entity:string,key:string,error:unknown)=>{const message=String((error as Error)?.message||error).slice(0,500);result.errors.push({entity,localId:key,message});await sharedDomainFailure(entity,key,error)};
 const ack=async(entity:string,key:string)=>xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND status='pending'",[org,device,entity,key]);
 const remoteProfiles=await apiPaged("/rest/v1/elitext_owner_profiles?select=organization_id,user_id,employee_id,writer_id,updated_at&organization_id=eq."+encodeURIComponent(org),limit,token,"user_id") as any[];
 if(canManage){
  const locals=await q("SELECT p.* FROM owner_profiles p WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='owner_profile' AND m.local_key=CAST(p.user_id AS TEXT) AND m.sync_state IN('synced','conflict')) OR EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.organization_id=? AND o.device_id=? AND o.entity_type='owner_profile' AND o.local_key=CAST(p.user_id AS TEXT) AND o.status='pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at<=CURRENT_TIMESTAMP)) ORDER BY p.user_id LIMIT ?",[org,device,org,device,limit]);
  for(const local of locals){
   const key=String(local.user_id);
   try{
    if(!(await sharedDomainDue("owner_profile",key)))continue;
    const user=await q("SELECT username FROM users WHERE id=?",[Number(local.user_id)]);
    if(!user.length)throw new Error("Owner profile user is missing from the local user table.");
    const cloudUser=await cloudUserForLocal(String(user[0].username));
    const employee=await sharedDomainMap("employee",String(local.employee_id)),writer=await sharedDomainMap("writer",String(local.writer_id));
    if(!cloudUser||!employee||!writer)throw new Error("Synchronise the owner, employee and writer identities before the owner profile.");
    await api("/rest/v1/elitext_owner_profiles?on_conflict=organization_id,user_id",{method:"POST",headers:{"Prefer":"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({organization_id:org,user_id:cloudUser,employee_id:employee.cloud_id,writer_id:writer.cloud_id})},token);
    const confirmed=await api("/rest/v1/elitext_owner_profiles?select=user_id,employee_id,writer_id&organization_id=eq."+encodeURIComponent(org)+"&user_id=eq."+encodeURIComponent(cloudUser),{method:"GET"},token) as any[];
    if(!Array.isArray(confirmed)||confirmed.length!==1||confirmed[0].employee_id!==employee.cloud_id||confirmed[0].writer_id!==writer.cloud_id)throw new Error("Owner profile upload could not be confirmed.");
    await saveSharedDomainMap("owner_profile",key,cloudUser,1,await fp({employee_id:employee.cloud_id,writer_id:writer.cloud_id}));
    await ack("owner_profile",key);
   }catch(error){await fail("owner_profile",key,error)}
  }
 }
 for(const remote of remoteProfiles){
  try{
   const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='owner_profile' AND cloud_id=?",[org,device,remote.user_id]);
   const user=await localUserForCloud(remote.user_id);
   if(!user)continue;
   const localKey=found.length?String(found[0].local_key):String(user.id);
   const pending=await q("SELECT 1 FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='owner_profile' AND local_key=? AND status='pending' LIMIT 1",[org,device,localKey]);
   if(pending.length)continue;
   const employee=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='employee' AND cloud_id=? AND sync_state='synced'",[org,device,remote.employee_id]);
   const writer=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='writer' AND cloud_id=? AND sync_state='synced'",[org,device,remote.writer_id]);
   if(!employee.length||!writer.length)continue;
   const local=await q("SELECT employee_id,writer_id FROM owner_profiles WHERE user_id=?",[user.id]);
   if(!local.length||Number(local[0].employee_id)!==Number(employee[0].local_key)||Number(local[0].writer_id)!==Number(writer[0].local_key)){
    await sharedApplyLocal(()=>local.length
     ?xs("UPDATE owner_profiles SET employee_id=?,writer_id=? WHERE user_id=?",[Number(employee[0].local_key),Number(writer[0].local_key),user.id])
     :xs("INSERT INTO owner_profiles(user_id,employee_id,writer_id) VALUES(?,?,?)",[user.id,Number(employee[0].local_key),Number(writer[0].local_key)]));
   }
   await saveSharedDomainMap("owner_profile",String(user.id),String(remote.user_id),1,await fp({employee_id:remote.employee_id,writer_id:remote.writer_id}));
  }catch(error){await fail("owner_profile",String(remote.user_id),error)}
 }
 if(canManage){
  const locals=await q("SELECT d.* FROM owner_distributions d WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='owner_distribution' AND m.local_key=CAST(d.id AS TEXT) AND m.sync_state IN('synced','conflict')) OR EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.organization_id=? AND o.device_id=? AND o.entity_type='owner_distribution' AND o.local_key=CAST(d.id AS TEXT) AND o.status='pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at<=CURRENT_TIMESTAMP)) ORDER BY d.id LIMIT ?",[org,device,org,device,limit]);
  for(const local of locals){
   const key=String(local.id);
   try{
    if(!(await sharedDomainDue("owner_distribution",key)))continue;
    const owner=await q("SELECT username FROM users WHERE id=?",[Number(local.owner_user_id)]);
    const ownerUser=owner.length?await cloudUserForLocal(String(owner[0].username)):null;
    const recorder=await cloudUserForLocal(String(local.recorded_by||""));
    if(!ownerUser||!recorder)throw new Error("Owner or original recorder has no matching active cloud account. Attribution was preserved.");
    const id=await api("/rest/v1/rpc/elitext_import_owner_distribution",{method:"POST",body:JSON.stringify({p_organization_id:org,p_source_device_id:device,p_source_local_id:Number(local.id),p_owner_user_id:ownerUser,p_date:local.date,p_gross_cents:Number(local.gross_cents),p_wht_cents:Number(local.wht_cents),p_net_cents:Number(local.net_cents),p_currency:local.ccy,p_paid_from:local.paid_from,p_reference:local.reference,p_note:local.note,p_recorded_by:recorder})},token) as string;
    if(!id)throw new Error("Owner distribution import could not be confirmed.");
    await saveSharedDomainMap("owner_distribution",key,String(id),1,await fp({owner_user_id:ownerUser,date:local.date,gross_cents:Number(local.gross_cents),wht_cents:Number(local.wht_cents),net_cents:Number(local.net_cents),currency:local.ccy,paid_from:local.paid_from,reference:local.reference,note:local.note,recorded_by:recorder}));
    await ack("owner_distribution",key);
    await linkJournal(Number(local.id),String(id));
   }catch(error){await fail("owner_distribution",key,error)}
  }
 }
 const remoteDistributions=await apiPaged("/rest/v1/elitext_owner_distributions?select=id,owner_user_id,distribution_date,gross_cents,wht_cents,net_cents,currency,paid_from,reference,note,recorded_by,journal_id,source_device_id,source_local_id,version&organization_id=eq."+encodeURIComponent(org)+"&order=distribution_date.asc,id.asc",limit,token) as any[];
 for(const remote of remoteDistributions){
  try{
   const found=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='owner_distribution' AND cloud_id=?",[org,device,remote.id]);
  if(found.length){if(remote.source_device_id===device&&remote.source_local_id&&!remote.journal_id)await linkJournal(Number(remote.source_local_id),String(remote.id));continue;}
   if(remote.source_device_id===device&&remote.source_local_id){
    const local=await q("SELECT id FROM owner_distributions WHERE id=?",[Number(remote.source_local_id)]);
    if(local.length){await saveSharedDomainMap("owner_distribution",String(remote.source_local_id),String(remote.id),Number(remote.version),await fp({owner_user_id:remote.owner_user_id,date:remote.distribution_date,gross_cents:Number(remote.gross_cents),wht_cents:Number(remote.wht_cents),net_cents:Number(remote.net_cents),currency:remote.currency,paid_from:remote.paid_from,reference:remote.reference,note:remote.note,recorded_by:remote.recorded_by}));continue;}
   }
   const owner=await localUserForCloud(remote.owner_user_id),recorder=await localUserForCloud(remote.recorded_by);
   const account=await q("SELECT code FROM accounts WHERE code=?",[remote.paid_from]);
   if(!owner||!recorder||!account.length)continue;
   const created=await sharedApplyLocal(()=>xs("INSERT INTO owner_distributions(owner_user_id,date,gross_cents,wht_cents,net_cents,ccy,paid_from,reference,note,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?)",[owner.id,remote.distribution_date,remote.gross_cents,remote.wht_cents,remote.net_cents,remote.currency,remote.paid_from,remote.reference,remote.note,recorder.username]));
   const localId=String((created as any).lastInsertId);
   await saveSharedDomainMap("owner_distribution",localId,String(remote.id),Number(remote.version),await fp({owner_user_id:remote.owner_user_id,date:remote.distribution_date,gross_cents:Number(remote.gross_cents),wht_cents:Number(remote.wht_cents),net_cents:Number(remote.net_cents),currency:remote.currency,paid_from:remote.paid_from,reference:remote.reference,note:remote.note,recorded_by:remote.recorded_by}));
  }catch(error){await fail("owner_distribution",String(remote.id),error)}
 }
}

/** Writer rates and earnings share the desktop's integer-cent KES model.
 * The adapter deliberately rejects unsupported currency or orphaned references. */
async function syncWriterRatesAndEarnings(token:string,limit:number,result:SharedDesktopSyncResult){
 if(!session||!membership)return;
 const org=membership.organization_id,device=await cloudDeviceId();
 const profiles=await apiPaged("/rest/v1/elitext_member_profiles?select=user_id,display_name&organization_id=eq."+encodeURIComponent(org),limit,token,"user_id") as any[];
 const localNameForCloud=async(id:string|null)=>{if(!id)return null;const p=profiles.find((x:any)=>x.user_id===id);if(!p?.display_name)return null;const u=await q("SELECT username FROM users WHERE active=1 AND lower(trim(full_name))=lower(trim(?))",[p.display_name]);return u.length===1?String(u[0].username):String(p.display_name)};
 const importApprovals=async(earningId:string,localId:number)=>{const rows=await api("/rest/v1/elitext_writer_earning_approvals?select=level,decision,by_user,note,created_at&organization_id=eq."+encodeURIComponent(org)+"&earning_id=eq."+encodeURIComponent(earningId)+"&order=level.asc",{method:"GET"},token) as any[];for(const approval of rows||[]){const exists=await q("SELECT id FROM approval_steps WHERE kind='earning' AND ref_id=? AND level=?",[localId,approval.level]);if(exists.length)continue;const byUser=await localNameForCloud(approval.by_user);await sharedApplyLocal(()=>xs("INSERT INTO approval_steps(kind,ref_id,level,decision,by_user,note,at) VALUES('earning',?,?,?,?,?,?)",[localId,approval.level,approval.decision,byUser||"Cloud approver",approval.note,approval.created_at]));}};
 const canRates=await cloudPermission("writers.rates",token)||await cloudPermission("writers.manage",token);
 const canRateView=await cloudPermission("writers.view",token)||canRates||allowed("portal.writer");
 const canEarningManage=(await cloudPermission("writer_earnings.manage",token)||await cloudPermission("writer_earnings.approve",token))&&allowed("earnings.approve");
 const canEarningApprove=await cloudPermission("writer_earnings.approve",token)&&allowed("earnings.approve");
 const canEarningPay=await cloudPermission("writer_earnings.pay",token)&&allowed("earnings.pay");
 const canEarningView=await cloudPermission("writer_earnings.view",token)||allowed("portal.writer");
 const fp=(v:any)=>sharedDomainFingerprint(v);
 const fail=(entity:string,key:string,error:unknown)=>result.errors.push({entity,localId:key,message:String((error as Error)?.message||error).slice(0,500)});
 const ack=async(entity:string,key:string)=>xs("UPDATE sync_shared_outbox SET status='synced',synced_at=CURRENT_TIMESTAMP,last_error=NULL,next_attempt_at=NULL WHERE organization_id=? AND device_id=? AND entity_type=? AND local_key=? AND status='pending'",[org,device,entity,key]);
 if(canRates){
  const locals=await q("SELECT r.* FROM writer_rates r WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='writer_rate' AND m.local_key=CAST(r.writer_id AS TEXT)||':'||CAST(r.service_id AS TEXT) AND m.sync_state IN('synced','conflict')) OR EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.organization_id=? AND o.device_id=? AND o.entity_type='writer_rate' AND o.local_key=CAST(r.writer_id AS TEXT)||':'||CAST(r.service_id AS TEXT) AND o.status='pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at<=CURRENT_TIMESTAMP)) ORDER BY r.writer_id,r.service_id LIMIT ?",[org,device,org,device,limit]);
  for(const local of locals){
   const key=String(local.writer_id)+":"+String(local.service_id);
   try{
    if(!(await sharedDomainDue("writer_rate",key)))continue;
    const writer=await sharedDomainMap("writer",String(local.writer_id));
    if(!writer||writer.sync_state!=="synced")throw new Error("Synchronise the writer profile before its rates.");
    const service=Number(local.service_id)>0?await localCloudRecordMap("service",Number(local.service_id)):null;
    if(Number(local.service_id)>0&&(!service||service.sync_state!=="synced"))throw new Error("Synchronise the service catalogue before its writer rate.");
    const value={writer_id:writer.cloud_id,service_id:service?.cloud_id||null,rate_cents:Number(local.rate_cents),currency:"KES",effective_from:new Date().toISOString().slice(0,10),effective_to:null};
    const hash=await fp(value),map=await sharedDomainMap("writer_rate",key);
    if(!map){
     const filter="organization_id=eq."+encodeURIComponent(org)+"&writer_id=eq."+encodeURIComponent(writer.cloud_id)+"&effective_from=eq."+value.effective_from+(value.service_id?"&service_id=eq."+encodeURIComponent(value.service_id):"&service_id=is.null");
     const existing=await api("/rest/v1/elitext_writer_rates?select=id,version&"+filter,{method:"GET"},token) as any[];
     let saved:any;
     if(Array.isArray(existing)&&existing.length===1){
      const rows=await api("/rest/v1/elitext_writer_rates?id=eq."+encodeURIComponent(existing[0].id)+"&organization_id=eq."+encodeURIComponent(org),{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,updated_by:session.user.id})},token) as any[];saved=rows?.[0];
     }else{
      const rows=await api("/rest/v1/elitext_writer_rates",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,organization_id:org,updated_by:session.user.id})},token) as any[];saved=rows?.[0];
     }
     if(!saved)throw new Error("Writer rate upload could not be confirmed.");
     await saveSharedDomainMap("writer_rate",key,String(saved.id),Number(saved.version),await fp({writer_id:saved.writer_id,service_id:saved.service_id,rate_cents:saved.rate_cents,currency:saved.currency,effective_from:saved.effective_from,effective_to:saved.effective_to}));
    }else{
     const remoteRows=await api("/rest/v1/elitext_writer_rates?select=id,writer_id,service_id,rate_cents,currency,effective_from,effective_to,version&organization_id=eq."+encodeURIComponent(org)+"&id=eq."+encodeURIComponent(map.cloud_id),{method:"GET"},token) as any[];
     const remote=remoteRows?.[0];if(!remote)throw new Error("Mapped writer rate was removed from cloud.");
     const localHash=await fp({writer_id:writer.cloud_id,service_id:service?.cloud_id||null,rate_cents:Number(local.rate_cents),currency:"KES",effective_from:remote.effective_from,effective_to:remote.effective_to});
     if(Number(remote.version)!==Number(map.base_remote_version)){
      if(localHash!==map.last_synced_fingerprint){await sharedDomainConflict("writer_rate",key,"Writer rate changed on desktop and cloud. Neither copy was overwritten.");continue;}
      await sharedApplyLocal(()=>xs("UPDATE writer_rates SET rate_cents=? WHERE writer_id=? AND service_id=?",[remote.rate_cents,local.writer_id,local.service_id]));
      await saveSharedDomainMap("writer_rate",key,String(remote.id),Number(remote.version),await fp({writer_id:remote.writer_id,service_id:remote.service_id,rate_cents:remote.rate_cents,currency:remote.currency,effective_from:remote.effective_from,effective_to:remote.effective_to}));
     }else if(localHash!==map.last_synced_fingerprint){
      const rows=await api("/rest/v1/elitext_writer_rates?id=eq."+encodeURIComponent(map.cloud_id)+"&organization_id=eq."+encodeURIComponent(org)+"&version=eq."+map.base_remote_version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({rate_cents:Number(local.rate_cents),updated_by:session.user.id})},token) as any[];
      if(!Array.isArray(rows)||rows.length!==1)throw new Error("Writer rate changed during upload.");
      await saveSharedDomainMap("writer_rate",key,String(rows[0].id),Number(rows[0].version),await fp({writer_id:rows[0].writer_id,service_id:rows[0].service_id,rate_cents:rows[0].rate_cents,currency:rows[0].currency,effective_from:rows[0].effective_from,effective_to:rows[0].effective_to}));
     }
    }
    await ack("writer_rate",key);
   }catch(error){fail("writer_rate",key,error);await sharedDomainFailure("writer_rate",key,error)}
  }
 }
 if(canRateView){
  const remoteRates=await apiPaged("/rest/v1/elitext_writer_rates?select=id,writer_id,service_id,rate_cents,currency,effective_from,effective_to,version&organization_id=eq."+encodeURIComponent(org)+"&effective_from=lte."+new Date().toISOString().slice(0,10)+"&order=effective_from.desc",limit,token) as any[];
  for(const remote of remoteRates){
   try{
    if(remote.effective_to&&remote.effective_to<new Date().toISOString().slice(0,10))continue;
    const exists=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='writer_rate' AND cloud_id=?",[org,device,remote.id]);
    if(exists.length){
     const localKey=String(exists[0].local_key),parts=localKey.split(":"),writerId=Number(parts[0]),serviceId=Number(parts[1]||0),map=await sharedDomainMap("writer_rate",localKey);
     const local=await q("SELECT rate_cents FROM writer_rates WHERE writer_id=? AND service_id=?",[writerId,serviceId]);
     if(!map||!local.length)continue;
     if(remote.currency!=="KES"){await sharedDomainConflict("writer_rate",localKey,"Cloud writer rate currency is not supported by the desktop KES rate model.");continue;}
     if(Number(remote.version)>Number(map.base_remote_version)){
      const remoteHash=await fp({writer_id:remote.writer_id,service_id:remote.service_id,rate_cents:remote.rate_cents,currency:remote.currency,effective_from:remote.effective_from,effective_to:remote.effective_to});
      const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='writer_rate' AND local_key=? AND status='pending' LIMIT ?",[org,device,localKey,1]);
      if(!pending.length){await sharedApplyLocal(()=>xs("UPDATE writer_rates SET rate_cents=? WHERE writer_id=? AND service_id=?",[remote.rate_cents,writerId,serviceId]));await saveSharedDomainMap("writer_rate",localKey,String(remote.id),Number(remote.version),remoteHash);}
      else if(remoteHash!==map.last_synced_fingerprint)await sharedDomainConflict("writer_rate",localKey,"Writer rate changed on desktop and cloud. Neither version was overwritten.");
     }
     continue;
    }
    if(remote.currency!=="KES")continue;
    const writer=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='writer' AND cloud_id=? AND sync_state='synced'",[org,device,remote.writer_id]);if(!writer.length)continue;
    let serviceId=0;
    if(remote.service_id){const service=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='service' AND cloud_id=? AND sync_state='synced'",[org,device,remote.service_id]);if(!service.length)continue;serviceId=Number(service[0].local_id);}
    const writerId=Number(writer[0].local_key),localKey=String(writerId)+":"+String(serviceId);
    await sharedApplyLocal(()=>xs("INSERT OR REPLACE INTO writer_rates(writer_id,service_id,rate_cents) VALUES(?,?,?)",[writerId,serviceId,remote.rate_cents]));
    await saveSharedDomainMap("writer_rate",localKey,String(remote.id),Number(remote.version),await fp({writer_id:remote.writer_id,service_id:remote.service_id,rate_cents:remote.rate_cents,currency:remote.currency,effective_from:remote.effective_from,effective_to:remote.effective_to}));
   }catch(error){fail("writer_rate",String(remote.id),error)}
  }
 }
 if(canEarningManage||canEarningApprove||canEarningPay||canEarningView){
  const remoteRows=await apiPaged("/rest/v1/elitext_writer_earnings?select=id,writer_id,order_id,pages,rate_cents,gross_cents,bonus_cents,wht_cents,currency,status,required_levels,current_level,decided_by,decided_at,reject_reason,paid_at,pay_ref,version,updated_at,created_at&organization_id=eq."+encodeURIComponent(org)+"&order=created_at.asc,id.asc",limit,token) as any[];
  const locals=await q("SELECT e.* FROM writer_earnings e WHERE NOT EXISTS(SELECT 1 FROM sync_shared_record_map m WHERE m.organization_id=? AND m.device_id=? AND m.entity_type='writer_earning' AND m.local_key=CAST(e.id AS TEXT) AND m.sync_state IN('synced','conflict')) OR EXISTS(SELECT 1 FROM sync_shared_outbox o WHERE o.organization_id=? AND o.device_id=? AND o.entity_type='writer_earning' AND o.local_key=CAST(e.id AS TEXT) AND o.status='pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at<=CURRENT_TIMESTAMP)) ORDER BY e.id LIMIT ?",[org,device,org,device,limit]);
  for(const local of locals){
   const key=String(local.id);
   try{
    const writer=await sharedDomainMap("writer",String(local.writer_id)),order=await localCloudRecordMap("order",Number(local.order_id));
    if(!writer||!order||writer.sync_state!=="synced"||order.sync_state!=="synced")throw new Error("Synchronise the writer and order before synchronising this earning.");
    const value={writer_id:writer.cloud_id,order_id:order.cloud_id,pages:Number(local.pages),rate_cents:Number(local.rate_cents),gross_cents:Number(local.gross_cents),bonus_cents:Number(local.bonus_cents||0),wht_cents:Number(local.wht_cents||0),currency:"KES",required_levels:Number(local.required_levels||1)};
    if(!Number.isFinite(value.pages)||value.pages<=0||!Number.isSafeInteger(value.rate_cents)||value.rate_cents<0)throw new Error("Local earning values are invalid.");
    let map=await sharedDomainMap("writer_earning",key),remote=map?remoteRows.find((r:any)=>r.id===map!.cloud_id):null,localTransitionApplied=false;
    if(!map){
     if(!canEarningManage)continue;
     
     const created=await api("/rest/v1/elitext_writer_earnings",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,organization_id:org,updated_by:session.user.id})},token) as any[];
     if(!Array.isArray(created)||created.length!==1)throw new Error("Writer earning creation could not be confirmed.");
     remote=created[0];
     await saveSharedDomainMap("writer_earning",key,String(remote.id),Number(remote.version),await fp({writer_id:remote.writer_id,order_id:remote.order_id,pages:remote.pages,rate_cents:remote.rate_cents,gross_cents:remote.gross_cents,bonus_cents:remote.bonus_cents,wht_cents:remote.wht_cents,currency:remote.currency,required_levels:remote.required_levels,status:remote.status,current_level:remote.current_level,pay_ref:remote.pay_ref}));
     map=await sharedDomainMap("writer_earning",key);
    }
    if(!remote)throw new Error("Mapped writer earning is missing from cloud.");
    if(local.status==="Paid"&&remote.status!=="Paid"&&!canEarningPay){await sharedDomainConflict("writer_earning",key,"Local payment status changed without writer payment permission.");continue;}
    if(["Approved","Rejected"].includes(local.status)&&remote.status!==local.status&&!canEarningApprove&&!canEarningManage){await sharedDomainConflict("writer_earning",key,"Local approval status changed without approval permission.");continue;}
    // First reconcile the monetary basis. An approval cannot be replayed against stale amounts.
    const amountMatches=Number(remote.pages)===value.pages&&Number(remote.rate_cents)===value.rate_cents&&Number(remote.gross_cents)===value.gross_cents&&Number(remote.bonus_cents||0)===value.bonus_cents&&Number(remote.wht_cents||0)===value.wht_cents&&Number(remote.required_levels)===value.required_levels;
    if(!amountMatches){
     if(Number(remote.version)!==Number(map.base_remote_version)){await sharedDomainConflict("writer_earning",key,"Writer earning amounts changed on desktop and cloud. Neither version was overwritten.");continue;}
     if(remote.status!=="Pending approval"||!canEarningManage){await sharedDomainConflict("writer_earning",key,"Approved earning amounts are immutable. Neither version was overwritten.");continue;}
     const rows=await api("/rest/v1/elitext_writer_earnings?id=eq."+encodeURIComponent(remote.id)+"&organization_id=eq."+encodeURIComponent(org)+"&version=eq."+remote.version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...value,updated_by:session.user.id})},token) as any[];
     if(!Array.isArray(rows)||rows.length!==1)throw new Error("Earning amounts changed during upload.");
     remote=rows[0];
     await saveSharedDomainMap("writer_earning",key,String(remote.id),Number(remote.version),await fp({writer_id:remote.writer_id,order_id:remote.order_id,pages:remote.pages,rate_cents:remote.rate_cents,gross_cents:remote.gross_cents,bonus_cents:remote.bonus_cents,wht_cents:remote.wht_cents,currency:remote.currency,required_levels:remote.required_levels,status:remote.status,current_level:remote.current_level,pay_ref:remote.pay_ref}));
     map=await sharedDomainMap("writer_earning",key);
    }
    // Desktop approvals are replayed through the same atomic RPC used by the browser.
    if(["Approved","Rejected","Paid"].includes(local.status)){
     const targetDecisionStatus=local.status==="Paid"?"Approved":local.status;
     if(local.status!=="Paid"&&remote.status===targetDecisionStatus&&Number(remote.current_level)>=Number(local.current_level||0))localTransitionApplied=true;
     else {
      if(!canEarningApprove&&!canEarningManage)throw new Error("Approval permission is required to upload this desktop decision.");
      const steps=await q("SELECT level,decision,note FROM approval_steps WHERE kind='earning' AND ref_id=? ORDER BY level",[local.id]);
      if(!steps.length)throw new Error("The desktop approval history is missing; the decision was not uploaded.");
      let current=remote;
      for(const step of steps){
       if(Number(step.level)<=Number(current.current_level))continue;
       if(current.status!=="Pending approval")break;
       current=await api("/rest/v1/rpc/elitext_decide_writer_earning",{method:"POST",body:JSON.stringify({p_organization_id:org,p_earning_id:remote.id,p_decision:String(step.decision).toLowerCase().includes("reject")?"Rejected":"Approved",p_note:step.note||"",p_expected_version:Number(current.version)})},token) as any;
      }
      remote=current;
      localTransitionApplied=remote.status===targetDecisionStatus&&Number(remote.current_level)>=Number(local.current_level||0);
      if(!localTransitionApplied)throw new Error("The complete desktop approval chain could not be reproduced in the cloud.");
     }
    }
    if(local.status==="Paid"){
     if(remote.status==="Paid"&&String(remote.pay_ref||"")===String(local.pay_ref||""))localTransitionApplied=true;
     else {
      if(!canEarningPay||remote.status!=="Approved")throw new Error("Payment permission is required and the cloud earning must be approved before marking it paid.");
      const rows=await api("/rest/v1/elitext_writer_earnings?id=eq."+encodeURIComponent(remote.id)+"&organization_id=eq."+encodeURIComponent(org)+"&version=eq."+remote.version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({status:"Paid",paid_at:local.paid_at||new Date().toISOString(),pay_ref:local.pay_ref||null,updated_by:session.user.id})},token) as any[];
      if(!Array.isArray(rows)||rows.length!==1)throw new Error("Writer payment update could not be confirmed.");
      remote=rows[0];localTransitionApplied=true;
     }
    }
    const localValue={...value,status:local.status,current_level:Number(local.current_level||0),pay_ref:local.pay_ref||null};
    const localHash=await fp(localValue);
    const remoteValue={writer_id:remote.writer_id,order_id:remote.order_id,pages:Number(remote.pages),rate_cents:Number(remote.rate_cents),gross_cents:Number(remote.gross_cents),bonus_cents:Number(remote.bonus_cents||0),wht_cents:Number(remote.wht_cents||0),currency:remote.currency,required_levels:Number(remote.required_levels),status:remote.status,current_level:Number(remote.current_level),pay_ref:remote.pay_ref||null};
    if(localTransitionApplied){await saveSharedDomainMap("writer_earning",key,String(remote.id),Number(remote.version),await fp(remoteValue));await ack("writer_earning",key);continue;}
    if(Number(remote.version)!==Number(map.base_remote_version)&&localHash!==map.last_synced_fingerprint){
     await sharedDomainConflict("writer_earning",key,"Writer earning changed on desktop and cloud. Neither copy was overwritten.");continue;
    }
    if(Number(remote.version)>Number(map.base_remote_version)&&localHash===map.last_synced_fingerprint){
     const decidedBy=await localNameForCloud(remote.decided_by);
     await sharedApplyLocal(()=>xs("UPDATE writer_earnings SET wht_cents=?,status=?,current_level=?,decided_by=?,decided_at=?,reject_reason=?,paid_at=?,pay_ref=? WHERE id=?",[remote.wht_cents,remote.status,remote.current_level,decidedBy,remote.decided_at,remote.reject_reason,remote.paid_at,remote.pay_ref,local.id]));
     await importApprovals(String(remote.id),Number(local.id));
    }
    await saveSharedDomainMap("writer_earning",key,String(remote.id),Number(remote.version),await fp(remoteValue));
    await ack("writer_earning",key);
   }catch(error){fail("writer_earning",key,error);await sharedDomainFailure("writer_earning",key,error)}
  }
  if(canEarningView){
   for(const remote of remoteRows){
    try{
     const existing=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='writer_earning' AND cloud_id=?",[org,device,remote.id]);
     if(existing.length){
      const localId=Number(existing[0].local_key),localRows=await q("SELECT * FROM writer_earnings WHERE id=?",[localId]),map=await sharedDomainMap("writer_earning",String(localId));
      if(!localRows.length||!map)continue;
      if(Number(remote.version)>Number(map.base_remote_version)){
       const local=localRows[0],writerMap=await sharedDomainMap("writer",String(local.writer_id)),orderMap=await localCloudRecordMap("order",Number(local.order_id));
       const localHash=await fp({writer_id:writerMap?.cloud_id,order_id:orderMap?.cloud_id,pages:Number(local.pages),rate_cents:Number(local.rate_cents),gross_cents:Number(local.gross_cents),bonus_cents:Number(local.bonus_cents||0),wht_cents:Number(local.wht_cents||0),currency:"KES",required_levels:Number(local.required_levels),status:local.status,current_level:Number(local.current_level),pay_ref:local.pay_ref||null});
       const remoteHash=await fp({writer_id:remote.writer_id,order_id:remote.order_id,pages:Number(remote.pages),rate_cents:Number(remote.rate_cents),gross_cents:Number(remote.gross_cents),bonus_cents:Number(remote.bonus_cents||0),wht_cents:Number(remote.wht_cents||0),currency:remote.currency,required_levels:Number(remote.required_levels),status:remote.status,current_level:Number(remote.current_level),pay_ref:remote.pay_ref||null});
       const pending=await q("SELECT id FROM sync_shared_outbox WHERE organization_id=? AND device_id=? AND entity_type='writer_earning' AND local_key=? AND status='pending' LIMIT ?",[org,device,String(localId),1]);
       if(!pending.length&&localHash===map.last_synced_fingerprint){
        const decidedBy=await localNameForCloud(remote.decided_by);
        await sharedApplyLocal(()=>xs("UPDATE writer_earnings SET pages=?,rate_cents=?,gross_cents=?,bonus_cents=?,wht_cents=?,status=?,required_levels=?,current_level=?,decided_by=?,decided_at=?,reject_reason=?,paid_at=?,pay_ref=? WHERE id=?",[remote.pages,remote.rate_cents,remote.gross_cents,remote.bonus_cents,remote.wht_cents,remote.status,remote.required_levels,remote.current_level,decidedBy,remote.decided_at,remote.reject_reason,remote.paid_at,remote.pay_ref,localId]));
        await saveSharedDomainMap("writer_earning",String(localId),String(remote.id),Number(remote.version),remoteHash);
        await importApprovals(String(remote.id),localId);
       }else if(remoteHash!==map.last_synced_fingerprint)await sharedDomainConflict("writer_earning",String(localId),"Writer earning changed on desktop and cloud. Neither version was overwritten.");
      }
      continue;
     }
     const writer=await q("SELECT local_key FROM sync_shared_record_map WHERE organization_id=? AND device_id=? AND entity_type='writer' AND cloud_id=? AND sync_state='synced'",[org,device,remote.writer_id]);
     const order=await q("SELECT local_id FROM sync_record_map WHERE organization_id=? AND device_id=? AND entity_type='order' AND cloud_id=? AND sync_state='synced'",[org,device,remote.order_id]);
     if(!writer.length||!order.length)continue;
     const decidedBy=await localNameForCloud(remote.decided_by);
     const inserted=await sharedApplyLocal(()=>xs("INSERT INTO writer_earnings(writer_id,order_id,pages,rate_cents,gross_cents,bonus_cents,wht_cents,status,required_levels,current_level,decided_by,decided_at,reject_reason,paid_at,pay_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",[Number(writer[0].local_key),Number(order[0].local_id),remote.pages,remote.rate_cents,remote.gross_cents,remote.bonus_cents,remote.wht_cents,remote.status,remote.required_levels,remote.current_level,decidedBy,remote.decided_at,remote.reject_reason,remote.paid_at,remote.pay_ref]));
     const localId=String((inserted as any).lastInsertId);
     await saveSharedDomainMap("writer_earning",localId,String(remote.id),Number(remote.version),await fp({writer_id:remote.writer_id,order_id:remote.order_id,pages:Number(remote.pages),rate_cents:Number(remote.rate_cents),gross_cents:Number(remote.gross_cents),bonus_cents:Number(remote.bonus_cents||0),wht_cents:Number(remote.wht_cents||0),currency:remote.currency,required_levels:Number(remote.required_levels),status:remote.status,current_level:Number(remote.current_level),pay_ref:remote.pay_ref||null}));
     await importApprovals(String(remote.id),Number(localId));
    }catch(error){fail("writer_earning",String(remote.id),error)}
   }
  }
 }
}

/* Shared calendar APIs for the desktop client. */
export async function calendarRows(){
 const token=await accessToken();if(!membership||!session)throw new Error("Connect your cloud account to open the shared calendar.");
 const org="&organization_id=eq."+encodeURIComponent(membership.organization_id);
 const [events,tasks,members,profiles,lines,notifications]=await Promise.all([
  apiPaged("/rest/v1/elitext_calendar_events?select=id,calendar_owner_id,title,description,location,category,color,start_at,end_at,all_day,timezone,task_id,recurrence_rule,version,created_by,updated_by,updated_at,cancelled_at"+org+"&cancelled_at=is.null&order=start_at.asc",100,token),
  apiPaged("/rest/v1/elitext_tasks?select=id,title,description,assignee_id,created_by,priority,status,due_date,done_at,version,updated_at"+org+"&deleted_at=is.null&status=not.in.(Done,Cancelled)&order=due_date.asc.nullslast",100,token),
  apiPaged("/rest/v1/elitext_memberships?select=user_id,role,active"+org+"&active=eq.true",100,token,"user_id"),
  apiPaged("/rest/v1/elitext_member_profiles?select=user_id,display_name"+org,100,token,"user_id"),
  apiPaged("/rest/v1/elitext_calendar_reporting_lines?select=manager_user_id,subordinate_user_id,active"+org+"&active=eq.true",100,token,"manager_user_id,subordinate_user_id"),
  apiPaged("/rest/v1/elitext_calendar_notifications?select=id,actor_user_id,event_id,task_id,notification_type,title,body,read_at,created_at"+org+"&order=created_at.desc",100,token)
 ]);
 return {events,tasks,members:members.map((m:any)=>({...m,display_name:profiles.find((p:any)=>p.user_id===m.user_id)?.display_name||""})),lines,notifications};
}
export async function calendarCreateEvent(input:Record<string,unknown>){
 const token=await accessToken();if(!membership||!session)throw new Error("Cloud account is not connected.");
 const rows=await api("/rest/v1/elitext_calendar_events",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify({...input,organization_id:membership.organization_id,created_by:session.user.id,updated_by:session.user.id})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("Calendar event was not saved.");return rows[0];
}
export async function calendarUpdateEvent(id:string,version:number,patch:Record<string,unknown>){
 const token=await accessToken();if(!membership||!session)throw new Error("Cloud account is not connected.");
 const rows=await api("/rest/v1/elitext_calendar_events?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id)+"&version=eq."+version,{method:"PATCH",headers:{"Prefer":"return=representation"},body:JSON.stringify({...patch,updated_by:session.user.id,version:version+1,updated_at:new Date().toISOString()})},token);
 if(!Array.isArray(rows)||rows.length!==1)throw new Error("This event changed on another device or you do not have permission. Refresh and try again.");return rows[0];
}
export async function calendarMarkNotificationRead(id:string){
 const token=await accessToken();if(!membership)throw new Error("Cloud account is not connected.");
 await api("/rest/v1/elitext_calendar_notifications?id=eq."+encodeURIComponent(id)+"&organization_id=eq."+encodeURIComponent(membership.organization_id),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({read_at:new Date().toISOString()})},token);
}
export async function calendarSetReportingLine(managerId:string,subordinateId:string,active:boolean){
 const token=await accessToken();if(!membership||!session)throw new Error("Cloud account is not connected.");
 if(active){
  await api("/rest/v1/elitext_calendar_reporting_lines?on_conflict=organization_id,manager_user_id,subordinate_user_id",{method:"POST",headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"},body:JSON.stringify({organization_id:membership.organization_id,manager_user_id:managerId,subordinate_user_id:subordinateId,active:true,created_by:session.user.id})},token);
  await api("/rest/v1/elitext_calendar_reporting_lines?organization_id=eq."+encodeURIComponent(membership.organization_id)+"&manager_user_id=eq."+encodeURIComponent(managerId)+"&subordinate_user_id=eq."+encodeURIComponent(subordinateId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({active:true,updated_at:new Date().toISOString()})},token);
 }else await api("/rest/v1/elitext_calendar_reporting_lines?organization_id=eq."+encodeURIComponent(membership.organization_id)+"&manager_user_id=eq."+encodeURIComponent(managerId)+"&subordinate_user_id=eq."+encodeURIComponent(subordinateId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({active:false,updated_at:new Date().toISOString()})},token);
}
