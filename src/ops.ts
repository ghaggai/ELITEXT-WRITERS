import {q,x,xs,audit,me,allowed,nextNo,releaseNo} from "./lib";
import {FLOW,WRITER_MOVES,toCents,earnCents,kes} from "./calc";
import {levelsFor} from "./policy";
import {WhtParams,WHT_DEFAULT,whtFor,whtRows,whtFromRows,validateWht,defaultCat,fiveWorkingDaysAfter,isValidIsoDate} from "./wht";
import {holidaySet} from "./holidays";
export const STATUSES=["New","Assigned","In progress","Submitted","Revision requested","Approved","Delivered","Cancelled"];
export const CLASSES=["Salaried employee","Employee paid per page","Independent contractor","Freelance writer","Other"];
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
export const myWriter=async()=>me()?(await q("SELECT * FROM writers WHERE user_id=?",[me().id]))[0]:undefined;
const ev=(id:number,kind:string,detail:string)=>x("INSERT INTO order_events(order_id,username,kind,detail) VALUES(?,?,?,?)",[id,me().username,kind,detail]);
const getO=async(id:number)=>{const o=(await q("SELECT * FROM orders WHERE id=?",[id]))[0];if(!o)throw new Error("Order not found.");return o};
export async function saveWriter(f:any,id?:number){must("writers.edit");const n=(f.full_name||"").trim();if(!n)throw new Error("Writer name is required.");
 const uid=f.user_id?+f.user_id:null;if(uid&&(await q("SELECT 1 FROM writers WHERE user_id=? AND id<>?",[uid,id||0])).length)throw new Error("That user account is already linked to another writer.");
 const v=[uid,n,f.email||null,f.phone||null,f.classification,f.status,f.notes||null,f.kra_pin||null,f.wht_category||null];
 if(id){const b=(await q("SELECT classification,status FROM writers WHERE id=?",[id]))[0];await x("UPDATE writers SET user_id=?,full_name=?,email=?,phone=?,classification=?,status=?,notes=?,kra_pin=?,wht_category=? WHERE id=?",[...v,id]);await audit("update","writer",id,n,b,{classification:f.classification,status:f.status});return id}
 const r=await x("INSERT INTO writers(user_id,full_name,email,phone,classification,status,notes,kra_pin,wht_category) VALUES(?,?,?,?,?,?,?,?,?)",v);await audit("create","writer",r.lastInsertId,n);return r.lastInsertId}
export async function setWriterRate(wid:number,sid:number,val:any){must("writers.rates");const b=(await q("SELECT rate_cents FROM writer_rates WHERE writer_id=? AND service_id=?",[wid,sid]))[0]?.rate_cents??null;
 if(String(val??"").trim()===""){await x("DELETE FROM writer_rates WHERE writer_id=? AND service_id=?",[wid,sid]);if(b!==null)await audit("remove rate","writer",wid,`service ${sid}`,b,null);return}
 const c=toCents(val);if(!(+val>=0))throw new Error("Rate must be zero or more.");await x("INSERT INTO writer_rates(writer_id,service_id,rate_cents) VALUES(?,?,?) ON CONFLICT(writer_id,service_id) DO UPDATE SET rate_cents=excluded.rate_cents",[wid,sid,c]);if(b!==c)await audit("set rate","writer",wid,`service ${sid}`,b,c)}
const resolveRate=async(wid:number,sid:number|null)=>{const r=await q("SELECT service_id,rate_cents FROM writer_rates WHERE writer_id=? AND service_id IN (?,0)",[wid,sid||0]);return (r.find((a:any)=>a.service_id===sid)||r.find((a:any)=>a.service_id===0))?.rate_cents||0};
export async function createOrder(f:any){must("orders.edit");return createOrderCore(f)}
export async function createOrderCore(f:any){if(!f.client_id)throw new Error("Choose a client.");if(!(f.title||"").trim())throw new Error("Enter an order title.");if(!(+f.pages>0))throw new Error("Pages must be above 0.");if(!f.deadline)throw new Error("Set a deadline.");
 const sv=f.service_id?(await q("SELECT name FROM services WHERE id=?",[+f.service_id]))[0]:null,no=await nextNo("ORD","ORD");
 try{const id=(await x("INSERT INTO orders(number,client_id,title,service_id,service_name,instructions,pages,deadline,priority,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)",[no,+f.client_id,f.title.trim(),f.service_id?+f.service_id:null,sv?.name||null,f.instructions||null,+f.pages,f.deadline,f.priority||"Normal",me().id])).lastInsertId;
  await ev(id,"created",`${no} created`);await audit("create","order",id,no);return id}catch(e){await releaseNo("ORD",no);throw e}}
export type Pending={pending:true;requestId:number};
export async function assignOrder(id:number,wid:number,override:any,_approved=false):Promise<Pending|void>{if(!_approved)must("orders.assign");const o=await getO(id);
 if(!["New","Assigned","In progress","Revision requested"].includes(o.status))throw new Error("This order can no longer be reassigned.");
 if((await q("SELECT 1 FROM writer_earnings WHERE order_id=?",[id])).length)throw new Error("Earnings already exist for this order.");
 const w=(await q("SELECT * FROM writers WHERE id=? AND archived=0 AND status='Active'",[wid]))[0];if(!w)throw new Error("Choose an active writer.");
 let rate:number;if(String(override??"").trim()!==""){if(!_approved)must("writers.rates");rate=toCents(override)}else rate=await resolveRate(wid,o.service_id);
 if(!(rate>0))throw new Error("This writer has no pay rate for this service. Ask the administrator to set one.");
 if(!_approved&&await needsApproval("assign",o))return queueAction(o,"assign",{wid,override:String(override??"")},`Assign to ${w.full_name}`);
 await x("UPDATE orders SET writer_id=?,rate_cents=?,status=CASE WHEN status='New' THEN 'Assigned' ELSE status END WHERE id=?",[wid,rate,id]);
 await ev(id,o.writer_id&&o.writer_id!==wid?"reassigned":"assigned",`Assigned to ${w.full_name}`);await audit(o.writer_id?"reassign":"assign","order",id,o.number,{writer_id:o.writer_id,rate_cents:o.rate_cents},{writer_id:wid,rate_cents:rate})}
export async function moveOrder(id:number,to:string,a:{pages?:number;note?:string},_approved=false):Promise<Pending|void>{const o=await getO(id);
 const mw=await myWriter(),own=!!mw&&mw.id===o.writer_id&&allowed("portal.writer"),need=to==="Approved"||to==="Revision requested"?"orders.review":to==="Delivered"?"orders.deliver":"orders.status";
 if(!_approved&&!(allowed(need)||(own&&WRITER_MOVES.includes(to))))throw new Error(need==="orders.deliver"?"Only the super administrator can deliver work to the client.":need==="orders.review"?"Only a supervisor or editor can approve work or request revisions.":"You are not permitted to make this change.");
 if(!(FLOW[o.status]||[]).includes(to))throw new Error(`An order cannot move from ${o.status} to ${to}.`);
 if(to==="Approved"||to==="Delivered"){const wf=(await q("SELECT current_stage,status FROM editorial_workflows WHERE order_id=?",[id]))[0];if(wf&&(wf.status!=="Approved"||wf.current_stage!=="Delivered"))throw new Error("Final editorial approval is required before approving or delivering this assignment.");}
 const note=(a.note||"").trim(),pg=+a.pages||0;
 if(to==="Submitted"){if(!(pg>0))throw new Error("Enter the number of pages submitted.");if(!(await q("SELECT 1 FROM documents WHERE entity='order' AND entity_id=? AND kind='deliverable'",[id])).length)throw new Error("Upload your finished files before submitting.");await x("UPDATE orders SET pages_submitted=? WHERE id=?",[pg,id])}
 if((to==="Revision requested"||to==="Cancelled")&&!note)throw new Error("Please give a reason.");
 const act=ACTION_OF[to];if(!_approved&&act&&await needsApproval(act,o)){if(to==="Approved"&&(!o.writer_id||!(o.rate_cents>0)||!(pg>0)||pg>(o.pages_submitted||0)))throw new Error(`Enter approved pages (up to the ${o.pages_submitted||0} submitted) and assign a writer with a pay rate first.`);return queueAction(o,act,{to,pages:pg,note},`${o.status} → ${to}${pg?` (${pg} pages)`:""}`)}
 if(to==="Approved"){if(!o.writer_id||!(o.rate_cents>0))throw new Error("Assign a writer with a pay rate first.");if(!(pg>0)||pg>(o.pages_submitted||0))throw new Error(`Enter approved pages (up to the ${o.pages_submitted||0} submitted).`);
  await x("UPDATE orders SET pages_approved=? WHERE id=?",[pg,id]);const gross=earnCents(pg,o.rate_cents),lv=await levelsFor("earning",gross);const eid=(await x("INSERT INTO writer_earnings(writer_id,order_id,pages,rate_cents,gross_cents,required_levels) VALUES(?,?,?,?,?,?)",[o.writer_id,id,pg,o.rate_cents,gross,lv])).lastInsertId;if(lv===0)await x("UPDATE writer_earnings SET status='Approved',decided_by='system',decided_at=? WHERE id=?",[new Date().toISOString(),eid])}
 await x("UPDATE orders SET status=? WHERE id=?",[to,id]);if(to==="Submitted")await x("INSERT INTO editorial_workflows(order_id,current_stage,status) VALUES(?,'Editor','In review') ON CONFLICT(order_id) DO UPDATE SET current_stage='Editor',status='In review',updated_at=CURRENT_TIMESTAMP",[id]);if(to==="Revision requested")await x("INSERT INTO editorial_workflows(order_id,current_stage,status) VALUES(?,'Writer','Needs revision') ON CONFLICT(order_id) DO UPDATE SET current_stage='Writer',status='Needs revision',updated_at=CURRENT_TIMESTAMP",[id]);if(to==="Delivered")await x("UPDATE orders SET delivered_at=?,delivered_by=?,delivery_note=? WHERE id=?",[new Date().toISOString(),me().username,note||null,id]);await ev(id,"status",`${o.status} → ${to}${pg?` (${pg} pages)`:""}${note?`: ${note}`:""}`);await audit("status","order",id,o.number,o.status,to)}
export async function addNote(id:number,text:string){if(!text.trim())return;const o=await getO(id);const mw=await myWriter();if(!(allowed("orders.edit")||allowed("orders.status")||(mw&&mw.id===o.writer_id)))throw new Error("Not permitted.");await ev(id,"note",text.trim())}
const getE=async(id:number)=>{const e=(await q("SELECT * FROM writer_earnings WHERE id=?",[id]))[0];if(!e)throw new Error("Earning not found.");return e};
export async function approveEarning(id:number){const e=await getE(id);if(e.status!=="Pending approval")throw new Error("Only pending earnings can be approved.");
 const level=e.current_level+1,req=Math.max(1,e.required_levels),u=me(),fin=allowed("earnings.approve_final");
 if(!(level<req?allowed("earnings.approve")||fin:req===1?allowed("earnings.approve"):fin))throw new Error(level>=req&&req>1?"This payment needs final (administrator) approval.":"Permission denied (earnings.approve). Ask the administrator for access.");
 if(!u.admin&&(await q("SELECT 1 FROM approval_steps WHERE kind='earning' AND ref_id=? AND by_user=? AND decision='Approved'",[id,u.username])).length)throw new Error("Each approval level needs a different approver.");
 await x("INSERT INTO approval_steps(kind,ref_id,level,decision,by_user) VALUES('earning',?,?,'Approved',?)",[id,level,u.username]);
 if(level>=req)await x("UPDATE writer_earnings SET status='Approved',current_level=?,decided_by=?,decided_at=? WHERE id=?",[level,u.username,new Date().toISOString(),id]);else await x("UPDATE writer_earnings SET current_level=? WHERE id=?",[level,id]);
 await audit("approve","earning",id,`${kes(e.gross_cents+e.bonus_cents)} level ${level} of ${req}`,e.status,level>=req?"Approved":"Pending approval")}
export async function rejectEarning(id:number,reason:string){must("earnings.approve");const e=await getE(id);if(e.status!=="Pending approval")throw new Error("Only pending earnings can be rejected.");if(!reason.trim())throw new Error("Please give a reason.");
 await x("UPDATE writer_earnings SET status='Rejected',decided_by=?,decided_at=?,reject_reason=? WHERE id=?",[me().username,new Date().toISOString(),reason.trim(),id]);await audit("reject","earning",id,reason,e.status,"Rejected")}
export async function adjustEarning(id:number,bonusKes:any){must("earnings.approve");const e=await getE(id);if(!["Pending approval","Rejected"].includes(e.status))throw new Error("Only pending or rejected earnings can be adjusted.");const b=toCents(bonusKes);if(b<0)throw new Error("Bonus cannot be negative.");
 const lv=await levelsFor("earning",e.gross_cents+b);await x("UPDATE writer_earnings SET bonus_cents=?,status='Pending approval',reject_reason=NULL,current_level=0,required_levels=? WHERE id=?",[b,Math.max(1,lv),id]);await audit("adjust bonus","earning",id,"",e.bonus_cents,b)}
export async function payEarning(id:number,ref:string,date:string){must("earnings.pay");const e=await getE(id);const linked=(await q("SELECT employee_id FROM writers WHERE id=?",[e.writer_id]))[0];if(e.payroll_slip_id||linked?.employee_id)throw new Error("This writer is linked to an employee. This earning must be paid through payroll.");if(e.status!=="Approved")throw new Error("Only approved earnings can be paid. Unapproved payments are not allowed.");if(!ref.trim())throw new Error("Enter the payment reference (e.g. M-Pesa code).");if(!isValidIsoDate(date))throw new Error("Enter a valid payment date.");
 try{
  await xs("BEGIN IMMEDIATE");
  try{
   const withholding=await calcWht(e,date);
   const dueDate=withholding.wht>0?await withholdingDueDate(date):null;
   const saved=await x("UPDATE writer_earnings SET status='Paid',paid_at=?,pay_ref=?,wht_cents=? WHERE id=? AND status='Approved'",[date,ref.trim(),withholding.wht,id]);
   if(saved.rowsAffected!==1)throw new Error("This earning has already been paid or is no longer approved.");
   if(dueDate)await xs("INSERT INTO wht_remittance_items(earning_id,due_date) VALUES(?,?)",[id,dueDate]);
   await xs("COMMIT");
  }catch(error){await xs("ROLLBACK").catch(()=>{});throw error}
 }catch(er:any){throw new Error(String(er?.message||er).includes("UNIQUE")?"That payment reference was already used.":String(er?.message||er))}
 await audit("pay","earning",id,`${kes(e.gross_cents+e.bonus_cents)} ref ${ref.trim()}`,e.status,"Paid")}
/* ---------- withholding tax on contractor / freelance payments ---------- */
async function withholdingDueDate(paidAt:string):Promise<string>{
 const deductionDate=String(paidAt||"").slice(0,10);
 const end=new Date(deductionDate+"T00:00:00Z");end.setUTCDate(end.getUTCDate()+21);
 const holidays=await holidaySet(deductionDate,end.toISOString().slice(0,10));
 return fiveWorkingDaysAfter(deductionDate,holidays);
}
async function ensureWhtRemittanceItems(){
 const missing=await q("SELECT e.id,e.paid_at,r.remitted_at,r.ref,r.by_user FROM writer_earnings e LEFT JOIN wht_remit r ON r.period=substr(e.paid_at,1,7) AND substr(e.paid_at,1,10)<=substr(r.remitted_at,1,10) LEFT JOIN wht_remittance_items i ON i.earning_id=e.id WHERE e.status='Paid' AND e.wht_cents>0 AND (i.earning_id IS NULL OR (i.remitted_at IS NULL AND r.remitted_at IS NOT NULL))");
 for(const item of missing){
  const paidAt=String(item.paid_at||"").slice(0,10);
  if(!isValidIsoDate(paidAt))throw new Error(`Cannot backfill WHT deadline: paid earning #${item.id} has no valid payment date.`);
  const due=await withholdingDueDate(paidAt);
  await xs("INSERT INTO wht_remittance_items(earning_id,due_date,remitted_at,reference,by_user) VALUES(?,?,?,?,?) ON CONFLICT(earning_id) DO UPDATE SET remitted_at=excluded.remitted_at,reference=excluded.reference,by_user=excluded.by_user WHERE wht_remittance_items.remitted_at IS NULL AND excluded.remitted_at IS NOT NULL",[item.id,due,item.remitted_at||null,item.ref||null,item.by_user||null]);
 }
}
export async function loadTax(date:string):Promise<{p:WhtParams;from:string}>{const from=(await q("SELECT MAX(effective_from) f FROM tax_params WHERE effective_from<=?",[date]))[0]?.f;return from?{p:whtFromRows(await q("SELECT key,value FROM tax_params WHERE effective_from=?",[from])),from}:{p:WHT_DEFAULT,from:""}}
export async function calcWht(e:any,date:string){const w=(await q("SELECT wht_category,classification,kra_pin FROM writers WHERE id=?",[e.writer_id]))[0],cat=w?.wht_category||defaultCat(w?.classification),g=e.gross_cents+e.bonus_cents,{p}=await loadTax(date);
 const m=(await q("SELECT COALESCE(SUM(gross_cents+bonus_cents),0) g,COALESCE(SUM(wht_cents),0) w FROM writer_earnings WHERE writer_id=? AND status='Paid' AND substr(paid_at,1,7)=? AND id<>?",[e.writer_id,date.slice(0,7),e.id]))[0];
 const r=whtFor(cat,p,g,m.g+g,m.w);return {...r,gross:g,net:g-r.wht,cat,pin:w?.kra_pin||""}}
export async function previewPay(id:number,date:string){const e=await getE(id);return calcWht(e,date||new Date().toISOString().slice(0,10))}
export async function saveTaxParams(eff:string,p:WhtParams,reason:string){must("payroll.config");if(!eff)throw new Error("Enter the effective date.");if(!(reason||"").trim())throw new Error("Give a reason for the change.");const bad=validateWht(p);if(bad)throw new Error(bad);
 if((await q("SELECT 1 FROM writer_earnings WHERE wht_cents>0 AND paid_at>=? LIMIT 1",[eff])).length&&(await q("SELECT 1 FROM tax_params WHERE effective_from=?",[eff])).length)throw new Error("These rates were already used for payments. Choose a new effective date.");
 const old=(await loadTax(eff)).p;await x("DELETE FROM tax_params WHERE effective_from=?",[eff]);for(const [k,v] of whtRows(p))await x("INSERT INTO tax_params(effective_from,key,value) VALUES(?,?,?)",[eff,k,v]);await audit("withholding tax settings","tax",eff,reason,old,p)}
export async function whtSummary(){
 await ensureWhtRemittanceItems();
 return q("SELECT r.due_date,MIN(e.paid_at) paid_from,MAX(e.paid_at) paid_to,COUNT(*) n,SUM(e.wht_cents) w,r.remitted_at,r.reference ref,r.by_user FROM wht_remittance_items r JOIN writer_earnings e ON e.id=r.earning_id WHERE e.status='Paid' AND e.wht_cents>0 GROUP BY r.due_date,r.remitted_at,r.reference,r.by_user ORDER BY r.due_date DESC");
}
export async function remitWht(dueDate:string,ref:string,date:string){
 must("accounting.post");if(!(ref||"").trim()||!date)throw new Error("Enter the reference and date.");
 if(!isValidIsoDate(dueDate))throw new Error("Choose a valid withholding deadline.");
 if(!isValidIsoDate(date))throw new Error("Enter a valid remittance date.");
 await ensureWhtRemittanceItems();
 await xs("BEGIN IMMEDIATE");
 try{
  const result=await xs("UPDATE wht_remittance_items SET remitted_at=?,reference=?,by_user=? WHERE due_date=? AND remitted_at IS NULL",[date,ref.trim(),me().username,dueDate]);
  if(!result.rowsAffected)throw new Error("There are no unremitted withholding payments for that deadline.");
  await xs("COMMIT");
  await audit("remit withholding tax","tax",dueDate,`${result.rowsAffected} payment(s): ${ref.trim()}`);
 }catch(error){await xs("ROLLBACK").catch(()=>{});throw error}
}
/* ---------- approvals for order actions (V3.7) ---------- */
export const ORDER_ACTIONS:[string,string][]=[["assign","Assign or reassign a writer"],["approve_work","Approve submitted work (creates the writer's earnings)"],["revision","Request a revision"],["cancel","Cancel an order"],["deliver","Deliver work to the client"]];
const ACTION_OF:Record<string,string>={Approved:"approve_work","Revision requested":"revision",Cancelled:"cancel",Delivered:"deliver"};
export const orderRules=()=>q("SELECT * FROM order_approval_rules");
export async function saveOrderRule(action:string,mode:string,minPages:any){if(!allowed("settings.edit")&&!allowed("orders.approve_actions"))throw new Error("Permission denied (settings.edit). Ask the administrator for access.");
 if(!ORDER_ACTIONS.some(a=>a[0]===action))throw new Error("Unknown action.");if(!["off","require"].includes(mode))throw new Error("Choose Off or Require approval.");const mp=+minPages||0;if(mp<0)throw new Error("Pages cannot be negative.");
 const b=(await q("SELECT mode,min_pages FROM order_approval_rules WHERE action=?",[action]))[0];await x("INSERT INTO order_approval_rules(action,mode,min_pages) VALUES(?,?,?) ON CONFLICT(action) DO UPDATE SET mode=excluded.mode,min_pages=excluded.min_pages",[action,mode,mp]);await audit("order approval rule","settings",action,"",b,{mode,mp})}
/** True when this action needs someone with orders.approve_actions to approve it and the current user is not one. */
async function needsApproval(action:string,o:any){if(allowed("orders.approve_actions"))return false;const r=(await q("SELECT * FROM order_approval_rules WHERE action=?",[action]))[0];return !!r&&r.mode==="require"&&(o.pages||0)>=r.min_pages}
async function queueAction(o:any,action:string,payload:any,what:string):Promise<Pending>{
 if((await q("SELECT 1 FROM order_action_requests WHERE order_id=? AND action=? AND status='Pending'",[o.id,action])).length)throw new Error("An approval request for this action is already waiting.");
 const id=(await x("INSERT INTO order_action_requests(order_id,action,payload,requested_by) VALUES(?,?,?,?)",[o.id,action,JSON.stringify(payload),me().username])).lastInsertId as number;
 await ev(o.id,"approval",`Approval requested: ${what}`);await audit("request approval","order",o.id,`${o.number}: ${action}`);return {pending:true,requestId:id}}
export const pendingRequests=()=>q("SELECT r.*,o.number,o.title,o.pages FROM order_action_requests r JOIN orders o ON o.id=r.order_id WHERE r.status='Pending' ORDER BY r.id");
export async function decideOrderAction(id:number,approve:boolean,note:string){must("orders.approve_actions");const r=(await q("SELECT * FROM order_action_requests WHERE id=?",[id]))[0];if(!r||r.status!=="Pending")throw new Error("This request is no longer waiting.");
 const u=me();if(r.requested_by===u.username&&!u.admin)throw new Error("You cannot approve your own request.");if(!approve&&!(note||"").trim())throw new Error("Please give a reason for rejecting.");
 const p=JSON.parse(r.payload||"{}");
 if(approve){if(r.action==="assign")await assignOrder(r.order_id,p.wid,p.override,true);else await moveOrder(r.order_id,p.to,{pages:p.pages,note:p.note},true)}
 await x("UPDATE order_action_requests SET status=?,decided_by=?,decided_at=?,note=? WHERE id=?",[approve?"Approved":"Rejected",u.username,new Date().toISOString(),note||null,id]);
 await ev(r.order_id,"approval",`${approve?"Approved":"Rejected"} by ${u.username}: ${r.action}${note?` (${note})`:""}`);await audit(approve?"approve":"reject","order action",id,r.action,"Pending",approve?"Approved":"Rejected")}
export async function cancelOrderRequest(id:number){const r=(await q("SELECT * FROM order_action_requests WHERE id=?",[id]))[0];if(!r||r.status!=="Pending")throw new Error("This request is no longer waiting.");
 if(r.requested_by!==me().username&&!me().admin)throw new Error("Only the requester can withdraw it.");await x("UPDATE order_action_requests SET status='Cancelled',decided_by=?,decided_at=? WHERE id=?",[me().username,new Date().toISOString(),id])}
