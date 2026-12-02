import React,{useEffect,useState} from "react";
import {webRows,webCreateLead,webUpdateLead,webCreateOrder,webUpdateOrder,webOrderEvents,webOrderWorkflows,webOrderWorkflowEvents,webTeamMembers,webMyPermissions,webAssignOrder,webUpdateOrderStage,webOrderInstructions,webSaveOrderInstructions,type WebSession} from "./cloud";

type Section="leads"|"orders";
const leadStages=["New","Contacted","Qualified","Proposal","Negotiation","Won","Lost"];
const orderStatuses=["New","Assigned","In Progress","Submitted","Completed","Cancelled"];
const productionStages=["Not Started","Drafting","Editing","Quality Review","Revision","Ready for Delivery","Delivered","Paused"];
const leadBlank=(session:WebSession)=>({name:"",company:"",email:"",phone:"",whatsapp:"",country:"",source:"",service_id:"",estimated_value:"0",stage:"New",owner_label:session.user.email||"",next_follow_up:"",notes:"",lost_reason:"",converted_client_id:""});
const orderBlank=()=>({client_id:"",title:"",service_id:"",pages:"1",deadline:"",priority:"Normal",status:"New"});
export default function SalesWorkspace({session,section}:{session:WebSession;section:Section}){
 const [rows,setRows]=useState<any[]>([]),[clients,setClients]=useState<any[]>([]),[services,setServices]=useState<any[]>([]);
 const [workflows,setWorkflows]=useState<any[]>([]),[members,setMembers]=useState<any[]>([]),[permissions,setPermissions]=useState<string[]>([]);
 const admin=["owner","admin"].includes(session.role);
 const canManage=admin||(section==="leads"?permissions.includes("sales.edit")||permissions.includes("sales.all"):permissions.includes("orders.edit"));
 const canViewHistory=admin||permissions.includes("orders.view")||permissions.includes("orders.view_all")||permissions.includes("workflow.view");
 const [workflowBusy,setWorkflowBusy]=useState("");
 const [form,setForm]=useState<any>(section==="leads"?leadBlank(session):orderBlank()),[editing,setEditing]=useState<any>(null);
 const [showForm,setShowForm]=useState(false),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [historyOrder,setHistoryOrder]=useState<any>(null),[history,setHistory]=useState<any[]>([]),[workflowHistory,setWorkflowHistory]=useState<any[]>([]),[historyLoading,setHistoryLoading]=useState(false),[query,setQuery]=useState("");
 const [instructionsOrder,setInstructionsOrder]=useState<any>(null),[instructionsText,setInstructionsText]=useState(""),[instructionsVersion,setInstructionsVersion]=useState(0),[instructionsLoading,setInstructionsLoading]=useState(false),[instructionsSaving,setInstructionsSaving]=useState(false);
 const load=async()=>{setLoading(true);setError("");try{
  const [r,c,s,grants]=await Promise.all([webRows(session,section==="leads"?"elitext_leads":"elitext_orders"),webRows(session,"elitext_clients"),webRows(session,"elitext_services"),webMyPermissions(session)]);
  setRows(r);setClients(c);setServices(s);setPermissions(grants);
  if(section==="orders"){
   const [w,m]=await Promise.all([webOrderWorkflows(session),(["owner","admin"].includes(session.role)||grants.includes("orders.assign"))?webTeamMembers(session):Promise.resolve([])]);
   setWorkflows(w);setMembers(m.filter((member:any)=>member.active));
  }
 }catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session,section]);
 // Poll the canonical cloud rows so edits made in the paired desktop appear here.
 useEffect(()=>{
  if(showForm)return;
  const timer=window.setInterval(()=>{void load()},15000);
  return()=>window.clearInterval(timer);
 },[session,section,showForm]);
 const set=(key:string,value:string)=>setForm((old:any)=>({...old,[key]:value}));
 const startNew=()=>{setEditing(null);setForm(section==="leads"?leadBlank(session):orderBlank());setShowForm(true);setError("");setNotice("");};
 const startEdit=(row:any)=>{setEditing(row);setForm(section==="leads"?{
  name:row.name||"",company:row.company||"",email:row.email||"",phone:row.phone||"",whatsapp:row.whatsapp||"",country:row.country||"",source:row.source||"",service_id:row.service_id||"",estimated_value:(Number(row.estimated_value_cents||0)/100).toFixed(2),stage:row.stage||"New",owner_label:row.owner_label||"",next_follow_up:row.next_follow_up||"",notes:row.notes||"",lost_reason:row.lost_reason||"",converted_client_id:row.converted_client_id||""
 }:{
  client_id:row.client_id||"",title:row.title||"",service_id:row.service_id||"",pages:String(row.pages||1),deadline:row.deadline?String(row.deadline).slice(0,10):"",priority:row.priority||"Normal",status:row.status||"New"
 });setShowForm(true);setError("");setNotice("");};
 const save=async(e:React.FormEvent)=>{e.preventDefault();setSaving(true);setError("");setNotice("");try{
  if(section==="leads"){
   if(!form.name.trim())throw new Error("Enter a lead name.");
   if(Number(form.estimated_value)<0||!Number.isFinite(Number(form.estimated_value)))throw new Error("Estimated value must be a non-negative USD amount.");
   if(form.stage==="Won"&&!form.converted_client_id)throw new Error("Link a cloud client before marking this lead Won.");
   if(form.stage==="Lost"&&!form.lost_reason.trim())throw new Error("Add a reason before marking this lead Lost.");
   const payload={name:form.name.trim(),company:form.company.trim()||null,email:form.email.trim()||null,phone:form.phone.trim()||null,whatsapp:form.whatsapp.trim()||null,country:form.country.trim()||null,source:form.source.trim()||null,service_id:form.service_id||null,estimated_value_cents:Math.round(Number(form.estimated_value)*100),stage:form.stage,owner_label:form.owner_label.trim()||null,next_follow_up:form.next_follow_up||null,notes:form.notes.trim()||null,lost_reason:form.stage==="Lost"?form.lost_reason.trim():null,converted_client_id:form.converted_client_id||null};
   if(editing)await webUpdateLead(session,editing.id,Number(editing.version),payload);else await webCreateLead(session,payload);
  }else{
   if(!form.client_id||!form.title.trim()||!(Number(form.pages)>0)||!form.deadline)throw new Error("Select a client, enter a title, positive page count and deadline.");
   const service=services.find(s=>s.id===form.service_id);
   const payload={client_id:form.client_id,title:form.title.trim(),service_id:form.service_id||null,service_name_snapshot:service?.name||null,pages:Number(form.pages),// Keep the original time of day unless the date was actually changed.
    deadline:editing?.deadline&&String(editing.deadline).slice(0,10)===form.deadline?editing.deadline:new Date(form.deadline+"T12:00:00").toISOString(),priority:form.priority,status:form.status};
   if(editing)await webUpdateOrder(session,editing.id,Number(editing.version),payload);else await webCreateOrder(session,payload);
  }
  setShowForm(false);setEditing(null);setNotice((editing?"Changes saved.":"Record created.")+" Desktop sync will import the cloud record when the paired Mac app next synchronises.");await load();
 }catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 const clientName=(id:string)=>clients.find(c=>c.id===id)?.name||"Client not found";
 const visibleRows=rows.filter(row=>[...Object.values(row),section==="orders"?clientName(row.client_id):""].some(value=>String(value??"").toLowerCase().includes(query.trim().toLowerCase())));
 const workflowFor=(orderId:string)=>workflows.find(w=>w.order_id===orderId);
 const canAssign=["owner","admin"].includes(session.role)||permissions.includes("orders.assign");
 const canUpdateStage=["owner","admin"].includes(session.role)||permissions.includes("orders.update_stage");
 const assign=async(row:any,assignee:string)=>{const wf=workflowFor(row.id);setWorkflowBusy(row.id);setError("");setNotice("");try{await webAssignOrder(session,row.id,assignee||null,Number(wf?.version||0));setNotice("Order assignment saved.");await load()}catch(e){setError((e as Error).message)}finally{setWorkflowBusy("")}};
 const updateStage=async(row:any,stage:string)=>{const wf=workflowFor(row.id);if(!wf){setError("Assign this order first to create its production workflow.");return;}setWorkflowBusy(row.id);setError("");setNotice("");try{await webUpdateOrderStage(session,row.id,stage,Number(wf.version));setNotice("Production stage updated.");await load()}catch(e){setError((e as Error).message)}finally{setWorkflowBusy("")}};
 const assigneeLabel=(id:string)=>id?members.find(m=>m.user_id===id)?.display_name||id.slice(0,8)+"…":"Unassigned";
 const showOrderHistory=async(row:any)=>{setHistoryOrder(row);setHistory([]);setWorkflowHistory([]);setHistoryLoading(true);setError("");try{const [events,workflowEvents]=await Promise.all([canViewHistory?webOrderEvents(session,row.id):Promise.resolve([]),webOrderWorkflowEvents(session,row.id)]);setHistory(events);setWorkflowHistory(workflowEvents);}catch(e){setError((e as Error).message)}finally{setHistoryLoading(false)}};
 const openInstructions=async(row:any)=>{setInstructionsOrder(row);setInstructionsText("");setInstructionsVersion(0);setInstructionsLoading(true);setError("");try{const saved=await webOrderInstructions(session,row.id);if(saved){setInstructionsText(saved.instructions||"");setInstructionsVersion(Number(saved.version)||0)}}catch(e){setError((e as Error).message)}finally{setInstructionsLoading(false)}};
 const saveInstructions=async(e:React.FormEvent)=>{e.preventDefault();if(!instructionsOrder)return;setInstructionsSaving(true);setError("");setNotice("");try{const saved=await webSaveOrderInstructions(session,instructionsOrder.id,instructionsText,instructionsVersion);setInstructionsVersion(Number(saved.version));setNotice("Order instructions saved.");}catch(err){setError((err as Error).message)}finally{setInstructionsSaving(false)}};
 const eventLabel=(event:any)=>event.event_type==="order_created"?"Order created":event.event_type==="status_changed"?"Status changed": "Order details updated";
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>{section==="leads"?"Sales leads":"Orders and production"}</h2><p>{visibleRows.length} shown · {rows.length} cloud record(s). Production assignments and stages are version checked and audited.</p></div><div className="campaign-actions"><input className="workspace-search" type="search" aria-label={"Search "+section} placeholder={"Search "+section+"…"} value={query} onChange={e=>setQuery(e.target.value)}/><button className="secondary-action" onClick={load} disabled={loading}>{loading?"Loading…":"Refresh"}</button>{canManage&&<button className="primary-action" onClick={startNew}>+ New {section==="leads"?"lead":"order"}</button>}</div></div>
   {loading?<p className="empty">Loading records…</p>:!visibleRows.length?<p className="empty">{query.trim()?"No matching records.":"No records in this section yet."}</p>:section==="leads"?<div className="table-wrap"><table><thead><tr><th>Lead</th><th>Company</th><th>Stage</th><th>Source</th><th className="r">Estimated USD</th><th>Follow-up</th><th/></tr></thead><tbody>{visibleRows.map(row=><tr key={row.id}><td><b>{row.lead_number}</b><div>{row.name}</div></td><td>{row.company||"—"}</td><td>{row.stage}</td><td>{row.source||"—"}</td><td className="r">{(Number(row.estimated_value_cents||0)/100).toFixed(2)}</td><td>{row.next_follow_up||"—"}</td><td>{canManage?<button className="secondary-action" onClick={()=>startEdit(row)}>Edit</button>:<span>View only</span>}</td></tr>)}</tbody></table></div>:<div className="table-wrap"><table><thead><tr><th>Order</th><th>Client</th><th>Title</th><th className="r">Pages</th><th>Deadline</th><th>Priority</th><th>Status</th><th>Production</th><th>Assigned to</th><th>Workflow actions</th></tr></thead><tbody>{visibleRows.map(row=><tr key={row.id}><td><b>{row.order_number}</b></td><td>{clientName(row.client_id)}</td><td>{row.title}</td><td className="r">{row.pages}</td><td>{String(row.deadline||"").slice(0,10)}</td><td>{row.priority}</td><td>{row.status}</td><td>{workflowFor(row.id)?.production_stage||"Not started"}</td><td>{assigneeLabel(workflowFor(row.id)?.assigned_to||"")}</td><td><div className="campaign-actions">
   {canAssign&&<select aria-label={"Assign "+row.order_number} value={workflowFor(row.id)?.assigned_to||""} disabled={workflowBusy===row.id} onChange={e=>void assign(row,e.target.value)}><option value="">Unassigned</option>{members.map(m=><option key={m.user_id} value={m.user_id}>{m.display_name||m.user_id.slice(0,8)} · {m.role}</option>)}</select>}
   {canUpdateStage&&(workflowFor(row.id)?.assigned_to===session.user.id||["owner","admin"].includes(session.role)||permissions.includes("orders.view_all"))&&<select aria-label={"Production stage "+row.order_number} value={workflowFor(row.id)?.production_stage||"Not Started"} disabled={workflowBusy===row.id||!workflowFor(row.id)} onChange={e=>void updateStage(row,e.target.value)}>{(workflowFor(row.id)?.production_stage==="Paused"?[workflowFor(row.id)?.paused_from_stage||"Not Started"]:workflowFor(row.id)?.production_stage==="Delivered"?["Delivered"]:productionStages).map(stage=><option key={stage}>{stage}</option>)}</select>}
   {(canViewHistory||workflowFor(row.id)?.assigned_to===session.user.id)&&<><button className="secondary-action" onClick={()=>showOrderHistory(row)}>History</button><button className="secondary-action" onClick={()=>void openInstructions(row)}>Instructions</button></>}{canManage&&<button className="secondary-action" onClick={()=>startEdit(row)}>Edit</button>}
  </div></td></tr>)}</tbody></table></div>}
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  {section==="orders"&&instructionsOrder&&<section className="workspace-card"><div className="workspace-heading"><div><h2>Internal instructions · {instructionsOrder.order_number}</h2><p>Visible only to owners/administrators and the staff member currently assigned to this order. Version {instructionsVersion||"new"}.</p></div><button className="secondary-action" onClick={()=>setInstructionsOrder(null)}>Close</button></div>{instructionsLoading?<p className="empty">Loading instructions…</p>:<form className="campaign-form" onSubmit={saveInstructions}><label className="wide-field">Production instructions<textarea rows={8} maxLength={12000} value={instructionsText} onChange={e=>setInstructionsText(e.target.value)} placeholder="Add the brief, requirements, formatting rules and delivery notes…"/></label><div className="wide-field"><button className="primary-action" disabled={instructionsSaving}>{instructionsSaving?"Saving…":"Save instructions"}</button></div></form>}</section>}
  {section==="orders"&&historyOrder&&<section className="workspace-card"><div className="workspace-heading"><div><h2>Order history · {historyOrder.order_number}</h2><p>Append-only cloud audit trail. It records lifecycle changes, not private instructions or financial details.</p></div><button className="secondary-action" onClick={()=>setHistoryOrder(null)}>Close</button></div>{historyLoading?<p className="empty">Loading history…</p>:!history.length?<p className="empty">No history is available. Apply the V14.0 order audit migration to begin recording events.</p>:<div className="table-wrap"><table><thead><tr><th>Event</th><th>Previous status</th><th>New status</th><th>Version</th><th>Actor</th><th>Time</th></tr></thead><tbody>{history.map(event=><tr key={event.id}><td>{eventLabel(event)}</td><td>{event.from_status||"—"}</td><td>{event.to_status}</td><td>{event.order_version}</td><td>{event.actor_user_id||"System"}</td><td>{new Date(event.occurred_at).toLocaleString()}</td></tr>)}</tbody></table></div>}
   <h3>Production history</h3>{!workflowHistory.length?<p className="empty">No production assignments or stage changes recorded.</p>:<div className="table-wrap"><table><thead><tr><th>Event</th><th>Previous</th><th>New value</th><th>Version</th><th>Actor</th><th>Time</th></tr></thead><tbody>{workflowHistory.map(event=><tr key={event.id}><td>{event.event_type==="assigned"?"Assigned":event.event_type==="unassigned"?"Unassigned":"Production stage changed"}</td><td>{event.from_value||"—"}</td><td>{event.to_value||"—"}</td><td>{event.workflow_version}</td><td>{event.actor_user_id||"System"}</td><td>{new Date(event.occurred_at).toLocaleString()}</td></tr>)}</tbody></table></div>}</section>}
  {showForm&&<section className="workspace-card"><div className="workspace-heading"><div><h2>{editing?"Edit":"New"} {section==="leads"?"lead":"order"}</h2><p>{editing?"Cloud version "+editing.version+" · Updates are rejected if another device changed the record.":"A new cloud record will be imported by the paired desktop on its next sync."}</p></div><button className="secondary-action" onClick={()=>setShowForm(false)}>Close</button></div>
   <form className="campaign-form" onSubmit={save}>
    {section==="leads"?<>
     <label>Lead name<input required maxLength={160} value={form.name} onChange={e=>set("name",e.target.value)}/></label>
     <label>Company<input maxLength={160} value={form.company} onChange={e=>set("company",e.target.value)}/></label>
     <label>Email<input type="email" value={form.email} onChange={e=>set("email",e.target.value)}/></label>
     <label>Phone<input value={form.phone} onChange={e=>set("phone",e.target.value)}/></label>
     <label>WhatsApp<input value={form.whatsapp} onChange={e=>set("whatsapp",e.target.value)}/></label>
     <label>Country<input value={form.country} onChange={e=>set("country",e.target.value)}/></label>
     <label>Lead source<input value={form.source} onChange={e=>set("source",e.target.value)} placeholder="Referral, organic, outbound…"/></label>
     <label>Service interest<select value={form.service_id} onChange={e=>set("service_id",e.target.value)}><option value="">Not selected</option>{services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
     <label>Estimated value (USD)<input type="number" min="0" step="0.01" value={form.estimated_value} onChange={e=>set("estimated_value",e.target.value)}/></label>
     <label>Stage<select value={form.stage} onChange={e=>set("stage",e.target.value)}>{leadStages.map(v=><option key={v}>{v}</option>)}</select></label>
     <label>Owner label<input value={form.owner_label} onChange={e=>set("owner_label",e.target.value)}/></label>
     <label>Next follow-up<input type="date" value={form.next_follow_up} onChange={e=>set("next_follow_up",e.target.value)}/></label>
     <label>Converted client<select value={form.converted_client_id} onChange={e=>set("converted_client_id",e.target.value)}><option value="">Not converted</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
     {form.stage==="Lost"&&<label>Lost reason<input required value={form.lost_reason} onChange={e=>set("lost_reason",e.target.value)}/></label>}
     <label className="wide-field">Notes<textarea rows={4} value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:<>
     <label>Client<select required value={form.client_id} onChange={e=>set("client_id",e.target.value)}><option value="">Select client…</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
     <label>Title<input required value={form.title} onChange={e=>set("title",e.target.value)} maxLength={180}/></label>
     <label>Service<select value={form.service_id} onChange={e=>set("service_id",e.target.value)}><option value="">Other / not selected</option>{services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
     <label>Pages / units<input required type="number" min="0.01" step="0.01" value={form.pages} onChange={e=>set("pages",e.target.value)}/></label>
     <label>Deadline<input required type="date" value={form.deadline} onChange={e=>set("deadline",e.target.value)}/></label>
     <label>Priority<select value={form.priority} onChange={e=>set("priority",e.target.value)}>{Array.from(new Set(["Normal","High","Urgent",form.priority].filter(Boolean))).map(v=><option key={v}>{v}</option>)}</select></label>
     <label>Status<select value={form.status} onChange={e=>set("status",e.target.value)}>{Array.from(new Set([...orderStatuses,form.status].filter(Boolean))).map(v=><option key={v}>{v}</option>)}</select></label>
    </>}
    <div className="wide-field"><button className="primary-action" disabled={saving}>{saving?"Saving…":editing?"Save changes":"Create record"}</button></div>
   </form>
   <p className="workspace-footnote">Production assignments identify an organisation member and track workflow stages only. Internal instructions, writer compensation, payroll and invoice values remain excluded from the browser.</p>
  </section>}
 </div>;
}
