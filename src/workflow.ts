import {q,x,audit,me,allowed} from "./lib";
import {today,addDays} from "./calc";
export const JOURNEY_STAGES=["Lead","Quotation","Onboarding","Order","Assignment","Production","Editing","Quality approval","Delivery","Invoice","Payment","Retention","Lost","Cancelled"] as const;
type Stage=typeof JOURNEY_STAGES[number];
type Kind="lead"|"client"|"order";
const leadStage=(s:string):Stage=>s==="Lost"?"Lost":s==="Won"?"Onboarding":(["Proposal","Negotiation"].includes(s)?"Quotation":"Lead");
const orderStage=(s:string):Stage=>({"New":"Order","Assigned":"Assignment","In progress":"Production","Submitted":"Editing","Revision requested":"Production","Approved":"Quality approval","Delivered":"Delivery","Cancelled":"Cancelled"}[s] as Stage)||"Order";
const TASK:Partial<Record<Stage,{title:string;description:string;priority:string;days:number}>>={
 Lead:{title:"Qualify lead",description:"Review the enquiry and record the next follow-up in Sales.",priority:"High",days:1},
 Quotation:{title:"Prepare and follow up quotation",description:"Prepare the proposal, confirm scope and pricing, and record the outcome in Sales.",priority:"High",days:1},
 Onboarding:{title:"Complete client onboarding",description:"Confirm client details, billing information, service requirements and communication preferences.",priority:"Normal",days:2},
 Order:{title:"Review new order",description:"Check the brief, service, page count, deadline and deliverables.",priority:"High",days:1},
 Assignment:{title:"Confirm writer assignment",description:"Confirm the writer has accepted the assignment and has the complete brief and deadline.",priority:"High",days:1},
 Production:{title:"Monitor production",description:"Check progress against the deadline and resolve blockers.",priority:"High",days:1},
 Editing:{title:"Complete editorial review",description:"Review submitted work against the brief, structure, citations and formatting.",priority:"High",days:1},
 "Quality approval":{title:"Complete quality approval",description:"Confirm the work meets requirements and is ready for client delivery.",priority:"High",days:1},
 Delivery:{title:"Deliver approved work",description:"Deliver approved files to the client and record delivery details.",priority:"High",days:1},
 Invoice:{title:"Issue client invoice",description:"Prepare and issue the invoice using agreed client rates and order details.",priority:"Normal",days:1},
 Payment:{title:"Follow up outstanding payment",description:"Confirm receipt, reconcile the payment reference and update the client account.",priority:"Normal",days:3},
 Retention:{title:"Schedule client retention follow-up",description:"Check client satisfaction, request feedback and identify upcoming work.",priority:"Low",days:7},
 Lost:{title:"Record lead loss and nurture decision",description:"Confirm the loss reason is recorded and decide whether future follow-up is appropriate.",priority:"Low",days:2},
 Cancelled:{title:"Review cancelled order",description:"Record the cancellation reason and agree the next step with the client.",priority:"Normal",days:1}
};
async function transition(kind:Kind,id:number,clientId:number|null,stage:Stage,detail:string,linkType:string,linkRef:string,owner?:string|null,due?:string){
 const old=(await q("SELECT stage FROM workflow_state WHERE entity_type=? AND entity_id=?",[kind,id]))[0]?.stage;
 if(old===stage)return;
 if(old&&TASK[old])await x("UPDATE tasks SET status='Done',done_at=? WHERE title=? AND link_type=? AND link_ref=? AND status IN ('Open','In progress')",[new Date().toISOString(),TASK[old]!.title,linkType,linkRef]);
 const task=kind==="lead"&&stage==="Onboarding"?undefined:TASK[stage];
 if(task){
  const pending=(await q("SELECT id FROM tasks WHERE title=? AND link_type=? AND link_ref=? AND status IN ('Open','In progress')",[task.title,linkType,linkRef]))[0];
  if(!pending){
   const assignee=(owner&&(await q("SELECT 1 FROM users WHERE username=? AND active=1",[owner])).length)?owner:me().username;
   await x("INSERT INTO tasks(title,description,assignee,created_by,priority,due_date,link_type,link_ref) VALUES(?,?,?,?,?,?,?,?)",[task.title,detail+"\\n\\n"+task.description,assignee,me().username,task.priority,due||addDays(today(),task.days),linkType,linkRef]);
  }
 }
 await x("INSERT INTO workflow_state(entity_type,entity_id,client_id,stage,owner,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(entity_type,entity_id) DO UPDATE SET client_id=excluded.client_id,stage=excluded.stage,owner=excluded.owner,updated_at=excluded.updated_at",[kind,id,clientId,stage,owner||null,new Date().toISOString()]);
 await x("INSERT INTO workflow_events(entity_type,entity_id,client_id,stage,previous_stage,detail,by_user) VALUES(?,?,?,?,?,?,?)",[kind,id,clientId,stage,old||null,detail,me()?.username||"system"]);
 await audit("stage","workflow",kind+":"+id,(old||"New")+" → "+stage+": "+detail);
}
export async function reconcileJourneys(){
 if(!me())return;
 const all=allowed("sales.all"),u=me().username;
 if(allowed("sales.view")){
  const leads=await q("SELECT id,number,stage,client_id,owner,next_follow_up FROM leads WHERE (?=1 OR owner=?)",[all?1:0,u]);
  for(const l of leads)await transition("lead",l.id,null,leadStage(l.stage),"Lead "+l.number+" · "+l.stage,"Lead",String(l.id),l.owner,l.next_follow_up||undefined);
 }
 const canClient=allowed("clients.view"),canSales=allowed("sales.view"),canOrders=allowed("orders.view")||allowed("portal.writer");
 if(canClient||canSales||canOrders){
  let clients:any[]=[];
  if(canClient||canSales)clients=await q("SELECT id,client_code,owner FROM clients WHERE archived=0 AND (?=1 OR owner=?)",[all?1:0,u]);
  else if(allowed("orders.view"))clients=await q("SELECT DISTINCT c.id,c.client_code,c.owner FROM clients c JOIN orders o ON o.client_id=c.id WHERE c.archived=0");
  else {const w=(await q("SELECT id FROM writers WHERE user_id=?",[me().id]))[0];if(w)clients=await q("SELECT DISTINCT c.id,c.client_code,c.owner FROM clients c JOIN orders o ON o.client_id=c.id WHERE o.writer_id=? AND c.archived=0",[w.id])}
  for(const c of clients){
   const orders=await q("SELECT id,number,status,deadline,invoice_id FROM orders WHERE client_id=? ORDER BY id",[c.id]);
   if(!orders.length){
    const inv=(await q("SELECT i.id,i.number,i.status,i.total,COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id=i.id),0) paid,COALESCE((SELECT SUM(w.amount) FROM write_offs w WHERE w.invoice_id=i.id AND w.reversed_at IS NULL),0) written_off FROM invoices i WHERE i.client_id=? ORDER BY i.id DESC LIMIT 1",[c.id]))[0];
    let stage:Stage="Onboarding",detail="Client "+c.client_code+" · onboarding",due=addDays(today(),2);
    if(inv){const bal=Math.max(0,Number(inv.total)-Number(inv.paid)-Number(inv.written_off));if(inv.status==="draft"||inv.status==="cancelled"){stage="Invoice";detail="Invoice "+inv.number+" needs issuing or replacement";due=addDays(today(),1)}else{stage=bal<=0.005?"Retention":"Payment";detail=bal<=0.005?"Invoice "+inv.number+" settled":"Invoice "+inv.number+" outstanding balance "+bal.toFixed(2)+" USD";due=addDays(today(),bal<=0.005?7:3)}}
    await transition("client",c.id,c.id,stage,detail,"Client",String(c.id),c.owner,due);continue
   }
   await x("UPDATE tasks SET status='Done',done_at=? WHERE title=? AND link_type='Client' AND link_ref=? AND status IN ('Open','In progress')",[new Date().toISOString(),TASK.Onboarding!.title,String(c.id)]);
   for(const o of orders){
    let stage=orderStage(o.status),detail="Order "+o.number+" · "+o.status,due=o.deadline;
    if(o.status==="Delivered"){
     const inv=o.invoice_id?(await q("SELECT i.id,i.number,i.status,i.total,COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id=i.id),0) paid,COALESCE((SELECT SUM(w.amount) FROM write_offs w WHERE w.invoice_id=i.id AND w.reversed_at IS NULL),0) written_off FROM invoices i WHERE i.id=?",[o.invoice_id]))[0]:null;
     if(!inv||inv.status==="draft"||inv.status==="cancelled"){stage="Invoice";detail="Order "+o.number+" delivered · invoice required";due=addDays(today(),1)}
     else{const bal=Math.max(0,Number(inv.total)-Number(inv.paid)-Number(inv.written_off));stage=bal<=0.005?"Retention":"Payment";detail=bal<=0.005?"Invoice "+inv.number+" settled":"Invoice "+inv.number+" outstanding balance "+bal.toFixed(2)+" USD";due=addDays(today(),bal<=0.005?7:3)}
    }
    await transition("order",o.id,c.id,stage,detail,"Order",String(o.id),c.owner,due);
   }
  }
 }
}
export async function journeyRows(){
 const out:any[]=[],show=allowed("clients.view")||allowed("sales.view"),all=allowed("sales.all"),u=me().username;
 if(allowed("sales.view"))out.push(...await q("SELECT s.entity_type,s.entity_id,s.stage,s.owner,s.updated_at,l.number record_number,l.name record_name,'Lead' kind FROM workflow_state s JOIN leads l ON s.entity_type='lead' AND s.entity_id=l.id WHERE (?=1 OR l.owner=?)",[all?1:0,u]));
 if(allowed("clients.view")||allowed("sales.view")){
  out.push(...await q("SELECT s.entity_type,s.entity_id,s.stage,s.owner,s.updated_at,c.client_code record_number,CASE WHEN ?=1 THEN c.name ELSE c.client_code END record_name,'Client' kind FROM workflow_state s JOIN clients c ON s.entity_type='client' AND s.entity_id=c.id WHERE c.archived=0 AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.client_id=c.id) AND (?=1 OR c.owner=?)",[show?1:0,all?1:0,u]));
  out.push(...await q("SELECT s.entity_type,s.entity_id,s.stage,s.owner,s.updated_at,o.number record_number,CASE WHEN ?=1 THEN c.name||' · '||o.title ELSE c.client_code||' · '||o.number END record_name,'Order' kind FROM workflow_state s JOIN orders o ON s.entity_type='order' AND s.entity_id=o.id JOIN clients c ON c.id=o.client_id WHERE c.archived=0 AND (?=1 OR c.owner=?)",[show?1:0,all?1:0,u]));
 }else if(allowed("orders.view")){
  out.push(...await q("SELECT s.entity_type,s.entity_id,s.stage,s.owner,s.updated_at,o.number record_number,c.client_code||' · '||o.number record_name,'Order' kind FROM workflow_state s JOIN orders o ON s.entity_type='order' AND s.entity_id=o.id JOIN clients c ON c.id=o.client_id WHERE c.archived=0"));
 }else if(allowed("portal.writer")){
  const w=(await q("SELECT id FROM writers WHERE user_id=?",[me().id]))[0];
  if(w)out.push(...await q("SELECT s.entity_type,s.entity_id,s.stage,s.owner,s.updated_at,o.number record_number,c.client_code||' · '||o.number record_name,'Order' kind FROM workflow_state s JOIN orders o ON s.entity_type='order' AND s.entity_id=o.id JOIN clients c ON c.id=o.client_id WHERE o.writer_id=? AND c.archived=0",[w.id]));
 }
 return out.sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)));
}
export const history=(kind:Kind,id:number)=>q("SELECT stage,previous_stage,detail,by_user,created_at FROM workflow_events WHERE entity_type=? AND entity_id=? ORDER BY id DESC",[kind,id]);
