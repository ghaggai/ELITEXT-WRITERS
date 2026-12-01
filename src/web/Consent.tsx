import React,{useEffect,useState} from "react";
import {webRows,webConsentRows,webSaveConsent,type WebSession} from "./cloud";

export default function Consent({session}:{session:WebSession}){
 const [clients,setClients]=useState<any[]>([]),[items,setItems]=useState<any[]>([]);
 const [form,setForm]=useState<any>({clientId:"",channel:"email",contactValue:"",status:"opted_in",source:"Written consent",evidence:""});
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const [c,r]=await Promise.all([webRows(session,"elitext_clients"),webConsentRows(session)]);setClients(c);setItems(r);if(!form.clientId&&c.length)setForm((old:any)=>({...old,clientId:c[0].id,contactValue:form.channel==="email"?(c[0].email||""):(c[0].whatsapp||"")}));}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session]);
 const selected=clients.find(c=>c.id===form.clientId);
 const chooseClient=(id:string)=>{const client=clients.find(c=>c.id===id);setForm((old:any)=>({...old,clientId:id,contactValue:old.channel==="email"?(client?.email||""):(client?.whatsapp||"")}));};
 const chooseChannel=(channel:string)=>setForm((old:any)=>({...old,channel,contactValue:channel==="email"?(selected?.email||""):(selected?.whatsapp||"")}));
 const save=async(e:React.FormEvent)=>{e.preventDefault();setSaving(true);setError("");setNotice("");try{
  if(form.status==="opted_in"&&!form.evidence.trim())throw new Error("Add an evidence reference before recording opt-in.");
  await webSaveConsent(session,{clientId:form.clientId,channel:form.channel,contactValue:form.contactValue.trim(),status:form.status,source:form.source.trim(),evidenceReference:form.evidence.trim()||undefined});
  setNotice("Consent record saved. Future campaigns will use the current status for this exact contact and channel.");await load();
 }catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 return <div className="workspace-stack">
  <section className="workspace-card"><h2>Record contact consent</h2><p className="muted">Only record opt-in after the client has actually given permission. Keep the evidence reference so the consent can be audited.</p>
   <form className="campaign-form" onSubmit={save}>
    <label>Client<select value={form.clientId} onChange={e=>chooseClient(e.target.value)} required><option value="">Select client…</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>Channel<select value={form.channel} onChange={e=>chooseChannel(e.target.value)}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></label>
    <label className="wide-field">Contact address / number<input value={form.contactValue} onChange={e=>setForm((old:any)=>({...old,contactValue:e.target.value}))} required/></label>
    <label>Consent status<select value={form.status} onChange={e=>setForm((old:any)=>({...old,status:e.target.value}))}><option value="opted_in">Opted in</option><option value="opted_out">Opted out</option></select></label>
    <label>Consent source<input value={form.source} onChange={e=>setForm((old:any)=>({...old,source:e.target.value}))} required/></label>
    <label className="wide-field">Evidence reference<input value={form.evidence} onChange={e=>setForm((old:any)=>({...old,evidence:e.target.value}))} placeholder="Form, email, recorded request or CRM note reference"/></label>
    <div className="wide-field"><button className="primary-action" disabled={saving||!form.clientId}>{saving?"Saving…":"Save consent record"}</button></div>
   </form>
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  <section className="workspace-card"><div className="workspace-heading"><div><h2>Consent register</h2><p>Recent consent records</p></div><button className="secondary-action" onClick={load} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div>
   {loading?<p className="empty">Loading consent records…</p>:!items.length?<p className="empty">No consent records yet.</p>:<div className="table-wrap"><table><thead><tr><th>Client</th><th>Channel</th><th>Contact</th><th>Status</th><th>Source</th><th>Evidence</th><th>Updated</th></tr></thead><tbody>{items.map(item=><tr key={item.id}><td>{clients.find(c=>c.id===item.client_id)?.name||item.client_id}</td><td>{item.channel}</td><td>{item.contact_value}</td><td><span className={item.consent_status==="opted_in"?"consent-in":"consent-out"}>{item.consent_status}</span></td><td>{item.consent_source}</td><td>{item.evidence_reference||"—"}</td><td>{item.updated_at?new Date(item.updated_at).toLocaleString():"—"}</td></tr>)}</tbody></table></div>}
  </section>
 </div>;
}
