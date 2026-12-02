import React,{useEffect,useState} from "react";
import {webRows,webCreateClient,webUpdateClient,webCreateService,webUpdateService,webCreatePortalInvite,webPortalMemberships,webSetPortalAccess,webMyPermissions,type WebSession} from "./cloud";
type Section="clients"|"services";
const types=["Individual","Business","Institution","Other"];
const units=["page","word","project","fixed","hour"];
const clientBlank=()=>({name:"",email:"",phone:"",whatsapp:"",country:"",city:"",client_type:"Individual",status:"Active",onboarded_on:"",notes:""});
const serviceBlank=()=>({name:"",description:"",category:"",unit:"page",active:true});
export default function MasterDataWorkspace({session,section}:{session:WebSession;section:Section}){
 const [rows,setRows]=useState<any[]>([]),[portalAccess,setPortalAccess]=useState<any[]>([]),[form,setForm]=useState<any>(section==="clients"?clientBlank():serviceBlank()),[editing,setEditing]=useState<any>(null),[query,setQuery]=useState("");
 const admin=["owner","admin"].includes(session.role);
 const [permissions,setPermissions]=useState<string[]>([]);
 const canManage=admin||(section==="clients"?permissions.includes("clients.edit"):permissions.includes("services.edit"));
 const [showForm,setShowForm]=useState(false),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[invitingId,setInvitingId]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const [records,grants,access]=await Promise.all([webRows(session,section==="clients"?"elitext_clients":"elitext_services"),webMyPermissions(session),admin&&section==="clients"?webPortalMemberships(session):Promise.resolve([])]);setRows(records);setPermissions(grants);setPortalAccess(access)}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session,section]);
 // Poll the canonical cloud rows so edits made in the paired desktop appear here.
 useEffect(()=>{
  if(showForm)return;
  const timer=window.setInterval(()=>{void load()},15000);
  return()=>window.clearInterval(timer);
 },[session,section,showForm]);
 const set=(key:string,value:any)=>setForm((old:any)=>({...old,[key]:value}));
 const visibleRows=rows.filter(row=>Object.values(row).some(value=>String(value??"").toLowerCase().includes(query.trim().toLowerCase())));
 const startNew=()=>{setEditing(null);setForm(section==="clients"?clientBlank():serviceBlank());setShowForm(true);setError("");setNotice("");};
 const startEdit=(row:any)=>{setEditing(row);setForm(section==="clients"?{
  name:row.name||"",email:row.email||"",phone:row.phone||"",whatsapp:row.whatsapp||"",country:row.country||"",city:row.city||"",client_type:row.client_type||"Individual",status:row.status||"Active",onboarded_on:row.onboarded_on||"",notes:row.notes||""
 }:{name:row.name||"",description:row.description||"",category:row.category||"",unit:row.unit||"page",active:!!row.active});setShowForm(true);setError("");setNotice("");};
 const invite=async(row:any)=>{setInvitingId(row.id);setError("");setNotice("");try{const result=await webCreatePortalInvite(session,row.id);setNotice("Portal invitation sent to "+(result.email||row.email)+".");await load();}catch(e){setError((e as Error).message)}finally{setInvitingId("")}};
 const changePortalAccess=async(row:any)=>{const link=portalAccess.find(item=>item.client_id===row.id);if(!link)return;const next=!link.active;const message=next?"Restore this client's portal access?":"Revoke this client's portal access immediately?";if(!window.confirm(message))return;setInvitingId(row.id);setError("");setNotice("");try{await webSetPortalAccess(session,link.id,next);setNotice(next?"Client portal access restored.":"Client portal access revoked.");await load()}catch(e){setError((e as Error).message)}finally{setInvitingId("")}};
 const save=async(e:React.FormEvent)=>{e.preventDefault();setSaving(true);setError("");setNotice("");try{
  if(!form.name.trim())throw new Error(section==="clients"?"Enter a client name.":"Enter a service name.");
  if(section==="clients"){
   const payload={name:form.name.trim(),email:form.email.trim().toLowerCase()||null,phone:form.phone.trim()||null,whatsapp:form.whatsapp.trim()||null,country:form.country.trim()||null,city:form.city.trim()||null,client_type:form.client_type,status:form.status,onboarded_on:form.onboarded_on||null,notes:form.notes.trim()||null};
   if(editing)await webUpdateClient(session,editing.id,Number(editing.version),payload);else await webCreateClient(session,payload);
  }else{
   const payload={name:form.name.trim(),description:form.description.trim()||null,category:form.category.trim()||null,unit:form.unit,active:!!form.active};
   if(editing)await webUpdateService(session,editing.id,Number(editing.version),payload);else await webCreateService(session,payload);
  }
  setShowForm(false);setEditing(null);setNotice("Record saved. The paired desktop will synchronise it on its next cloud sync.");await load();
 }catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>{section==="clients"?"Client records":"Service catalogue"}</h2><p>{visibleRows.length} shown · {rows.length} cloud record(s). Updates use optimistic version checks.</p></div><div className="campaign-actions"><input className="workspace-search" type="search" aria-label={"Search "+section} placeholder={"Search "+section+"…"} value={query} onChange={e=>setQuery(e.target.value)}/><button className="secondary-action" onClick={load} disabled={loading}>{loading?"Loading…":"Refresh"}</button>{canManage&&<button className="primary-action" onClick={startNew}>+ New {section==="clients"?"client":"service"}</button>}</div></div>
   {loading?<p className="empty">Loading records…</p>:!visibleRows.length?<p className="empty">{query.trim()?"No matching records.":"No records yet."}</p>:section==="clients"?<div className="table-wrap"><table><thead><tr><th>Client</th><th>Type</th><th>Email</th><th>Phone</th><th>Country / City</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleRows.map(row=><tr key={row.id}><td><b>{row.name}</b></td><td>{row.client_type}</td><td>{row.email||"—"}</td><td>{row.phone||row.whatsapp||"—"}</td><td>{[row.city,row.country].filter(Boolean).join(", ")||"—"}</td><td>{row.status}</td><td><div className="campaign-actions">{canManage&&<button className="secondary-action" onClick={()=>startEdit(row)}>Edit</button>}{admin&&<button className="secondary-action" disabled={invitingId===row.id||(!portalAccess.some(item=>item.client_id===row.id)&&!row.email)} onClick={()=>portalAccess.some(item=>item.client_id===row.id)?changePortalAccess(row):invite(row)}>{invitingId===row.id?"Working…":portalAccess.some(item=>item.client_id===row.id)?(portalAccess.find(item=>item.client_id===row.id).active?"Revoke portal":"Restore portal"):"Invite to portal"}</button>}{!canManage&&<span>View only</span>}</div></td></tr>)}</tbody></table></div>:<div className="table-wrap"><table><thead><tr><th>Service</th><th>Category</th><th>Unit</th><th>Description</th><th>Status</th><th/></tr></thead><tbody>{visibleRows.map(row=><tr key={row.id}><td><b>{row.name}</b></td><td>{row.category||"—"}</td><td>{row.unit}</td><td>{row.description||"—"}</td><td>{row.active?"Active":"Inactive"}</td><td>{canManage?<button className="secondary-action" onClick={()=>startEdit(row)}>Edit</button>:<span>View only</span>}</td></tr>)}</tbody></table></div>}
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  {showForm&&<section className="workspace-card"><div className="workspace-heading"><div><h2>{editing?"Edit":"New"} {section==="clients"?"client":"service"}</h2><p>{editing?"Cloud version "+editing.version+" · Stale updates are rejected.":"This record will be available to the paired desktop after its next sync."}</p></div><button className="secondary-action" onClick={()=>setShowForm(false)}>Close</button></div>
   <form className="campaign-form" onSubmit={save}>
    {section==="clients"?<>
     <label>Client name<input required maxLength={180} value={form.name} onChange={e=>set("name",e.target.value)}/></label>
     <label>Client type<select value={form.client_type} onChange={e=>set("client_type",e.target.value)}>{types.map(v=><option key={v}>{v}</option>)}</select></label>
     <label>Email<input type="email" value={form.email} onChange={e=>set("email",e.target.value)}/></label>
     <label>Phone<input value={form.phone} onChange={e=>set("phone",e.target.value)}/></label>
     <label>WhatsApp<input value={form.whatsapp} onChange={e=>set("whatsapp",e.target.value)}/></label>
     <label>Country<input value={form.country} onChange={e=>set("country",e.target.value)}/></label>
     <label>City<input value={form.city} onChange={e=>set("city",e.target.value)}/></label>
     <label>Status<select value={form.status} onChange={e=>set("status",e.target.value)}>{Array.from(new Set(["Active","Inactive",form.status].filter(Boolean))).map(v=><option key={v}>{v}</option>)}</select></label>
     <label>Onboarded on<input type="date" value={form.onboarded_on} onChange={e=>set("onboarded_on",e.target.value)}/></label>
     <label className="wide-field">Notes<textarea rows={4} value={form.notes} onChange={e=>set("notes",e.target.value)}/></label>
    </>:<>
     <label>Service name<input required maxLength={180} value={form.name} onChange={e=>set("name",e.target.value)}/></label>
     <label>Category<input value={form.category} onChange={e=>set("category",e.target.value)}/></label>
     <label>Billing unit<select value={form.unit} onChange={e=>set("unit",e.target.value)}>{units.map(v=><option key={v}>{v}</option>)}</select></label>
     <label className="wide-field">Description<textarea rows={4} value={form.description} onChange={e=>set("description",e.target.value)}/></label>
     <label className="wide-field check-field"><input type="checkbox" checked={!!form.active} onChange={e=>set("active",e.target.checked)}/> Active service</label>
    </>}
    <div className="wide-field"><button className="primary-action" disabled={saving}>{saving?"Saving…":editing?"Save changes":"Create record"}</button></div>
   </form>
   <p className="workspace-footnote">Client billing details and service/custom rates are intentionally excluded from browser editing. Manage those restricted fields in the desktop app.</p>
  </section>}
 </div>;
}
