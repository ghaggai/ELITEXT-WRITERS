import React,{useEffect,useState} from "react";
import {webCampaignRows,webCreateCampaign,webQueueCampaign,webCampaignMessages,webRetryFailedMessage,type WebSession} from "./cloud";

export default function Campaigns({session}:{session:WebSession}){
 const [items,setItems]=useState<any[]>([]),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [selected,setSelected]=useState<any>(null),[messages,setMessages]=useState<any[]>([]),[resultsLoading,setResultsLoading]=useState(false),[retryingId,setRetryingId]=useState("");
 const [form,setForm]=useState<any>({name:"",channel:"email",subject:"",body:"Hello {{name}},",template:"",language:"en",components:"[]",country:"",city:"",clientType:"",status:"",scheduledAt:""});
 const load=async()=>{setLoading(true);setError("");try{setItems(await webCampaignRows(session))}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session]);
 const set=(key:string,value:string)=>setForm((old:any)=>({...old,[key]:value}));
 const loadResults=async(item:any)=>{setSelected(item);setResultsLoading(true);setError("");try{setMessages(await webCampaignMessages(session,item.id))}catch(e){setError((e as Error).message)}finally{setResultsLoading(false)}};
 const retry=async(message:any)=>{if(!window.confirm("Manually retry this confirmed failed message? Consent will be checked again and the message will be queued once."))return;setRetryingId(message.id);setError("");setNotice("");try{await webRetryFailedMessage(session,message.id);setNotice("Message queued for a manual retry.");if(selected)await loadResults(selected)}catch(e){setError((e as Error).message)}finally{setRetryingId("")}};
 const count=(status:string)=>messages.filter(m=>m.status===status).length;
 const delivered=messages.filter(m=>["delivered","opened","clicked","read"].includes(String(m.provider_status||"").toLowerCase())).length;
 const opened=messages.filter(m=>["opened","clicked","read"].includes(String(m.provider_status||"").toLowerCase())).length;
 const providerFailed=messages.filter(m=>["failed","hard_bounce","soft_bounce","blocked","spam","invalid_email","error"].includes(String(m.provider_status||"").toLowerCase())).length;
 const create=async(e:React.FormEvent)=>{
  e.preventDefault();setSaving(true);setError("");setNotice("");
  try{
   let components:any[]=[];
   if(form.channel==="whatsapp"){components=JSON.parse(form.components||"[]");if(!Array.isArray(components))throw new Error("WhatsApp components must be a JSON array.");}
   const segment:any={};
   if(form.country.trim())segment.country=form.country.trim();
   if(form.city.trim())segment.city=form.city.trim();
   if(form.clientType)segment.client_type=form.clientType;
   if(form.status)segment.status=form.status;
   await webCreateCampaign(session,{
    name:form.name.trim(),channel:form.channel,status:"draft",
    subject:form.channel==="email"?form.subject.trim():null,
    body_template:form.channel==="email"?form.body:null,
    whatsapp_template_name:form.channel==="whatsapp"?form.template.trim():null,
    whatsapp_template_language:form.language.trim()||"en",
    whatsapp_template_components:components,segment_rules:segment,
    scheduled_at:form.scheduledAt?new Date(form.scheduledAt).toISOString():null
   });
   setNotice("Campaign saved as a draft. Preview eligible recipients before queueing.");
   setForm((old:any)=>({...old,name:""}));await load();
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 const preview=async(item:any)=>{
  setError("");setNotice("");
  try{const result=await webQueueCampaign(session,item.id,true);setNotice("Preview: "+result.eligible+" recipient(s) have matching recorded consent. No messages were queued.");}
  catch(e){setError((e as Error).message)}
 };
 const queue=async(item:any)=>{
  setError("");setNotice("");
  if(!window.confirm("Queue this campaign for eligible, opted-in recipients? Messages will be sent by the server-side dispatcher at their scheduled time."))return;
  setSaving(true);
  try{const result=await webQueueCampaign(session,item.id,false);setNotice("Campaign queued: "+result.queued+" new message(s) from "+result.eligible+" eligible recipient(s).");await load();}
  catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>Create campaign</h2><p>Campaigns can only be queued for contacts with recorded opt-in consent.</p></div></div>
   <form className="campaign-form" onSubmit={create}>
    <label>Campaign name<input value={form.name} onChange={e=>set("name",e.target.value)} required maxLength={120}/></label>
    <label>Channel<select value={form.channel} onChange={e=>set("channel",e.target.value)}><option value="email">Email via Brevo</option><option value="whatsapp">WhatsApp template</option></select></label>
    {form.channel==="email"?<><label>Subject<input value={form.subject} onChange={e=>set("subject",e.target.value)} required maxLength={200}/></label><label className="wide-field">Email HTML body<textarea rows={6} value={form.body} onChange={e=>set("body",e.target.value)} required placeholder="Use {{name}}, {{company}}, {{email}}, {{city}} or {{country}}."/></label></>:<><label>Approved WhatsApp template name<input value={form.template} onChange={e=>set("template",e.target.value)} required/></label><label>Template language<input value={form.language} onChange={e=>set("language",e.target.value)} required/></label><label className="wide-field">Template components (JSON array)<textarea rows={5} value={form.components} onChange={e=>set("components",e.target.value)} placeholder='[{"type":"body","parameters":[{"type":"text","text":"{{name}}"}]}'/></label></>}
    <div className="form-subhead">Audience filters <span>Maximum 500 clients per queue operation</span></div>
    <label>Country<input value={form.country} onChange={e=>set("country",e.target.value)} placeholder="Optional"/></label>
    <label>City<input value={form.city} onChange={e=>set("city",e.target.value)} placeholder="Optional"/></label>
    <label>Client type<select value={form.clientType} onChange={e=>set("clientType",e.target.value)}><option value="">All types</option><option>Individual</option><option>Business</option><option>Institution</option><option>Other</option></select></label>
    <label>Client status<select value={form.status} onChange={e=>set("status",e.target.value)}><option value="">All statuses</option><option>Active</option><option>Inactive</option><option>Lead</option></select></label>
    <label className="wide-field">Schedule (optional)<input type="datetime-local" value={form.scheduledAt} onChange={e=>set("scheduledAt",e.target.value)}/></label>
    <div className="wide-field"><button className="primary-action" disabled={saving}>{saving?"Saving…":"Save draft campaign"}</button></div>
   </form>
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  <section className="workspace-card"><div className="workspace-heading"><div><h2>Campaigns</h2><p>{items.length} campaign(s) in this organisation</p></div><button className="secondary-action" onClick={load} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div>
   {loading?<p className="empty">Loading campaigns…</p>:!items.length?<p className="empty">No campaigns created yet.</p>:<div className="campaign-list">{items.map(item=><article className="campaign-row" key={item.id}><div><b>{item.name}</b><p>{item.channel==="email"?"Email":"WhatsApp"} · {item.status} · {item.scheduled_at?new Date(item.scheduled_at).toLocaleString():"Send when queued"}</p><small>{Object.entries(item.segment_rules||{}).map(([k,v])=>k.replaceAll("_"," ")+": "+v).join(" · ")||"All clients with matching consent"}</small></div><div className="campaign-actions"><button className="secondary-action" onClick={()=>loadResults(item)}>View results</button><button className="secondary-action" disabled={saving} onClick={()=>preview(item)}>Preview audience</button><button className="primary-action" disabled={saving||item.status==="paused"||item.status==="completed"} onClick={()=>queue(item)}>Queue campaign</button></div></article>)}</div>}
  </section>
  {selected&&<section className="workspace-card"><div className="workspace-heading"><div><h2>Campaign results: {selected.name}</h2><p>Queue outcomes and provider delivery updates for this campaign.</p></div><div className="campaign-actions"><button className="secondary-action" onClick={()=>loadResults(selected)} disabled={resultsLoading}>{resultsLoading?"Loading…":"Refresh results"}</button><button className="secondary-action" onClick={()=>{setSelected(null);setMessages([])}}>Close</button></div></div>
   {resultsLoading?<p className="empty">Loading delivery results…</p>:<>
    <div className="campaign-stats"><div><small>Queued</small><b>{count("queued")}</b></div><div><small>Sending</small><b>{count("sending")}</b></div><div><small>Sent</small><b>{count("sent")}</b></div><div><small>Delivered</small><b>{delivered}</b></div><div><small>Opened / read</small><b>{opened}</b></div><div><small>Failed at provider</small><b>{providerFailed}</b></div><div><small>Unknown</small><b>{count("unknown")}</b></div><div><small>Cancelled</small><b>{count("cancelled")}</b></div></div>
    {!messages.length?<p className="empty">No messages have been queued for this campaign.</p>:<div className="table-wrap"><table><thead><tr><th>Recipient</th><th>Queue status</th><th>Provider status</th><th>Attempts</th><th>Last activity</th><th>Last error</th><th/></tr></thead><tbody>{messages.map(message=><tr key={message.id}><td>{message.recipient}</td><td>{message.status}</td><td>{message.provider_status||"Awaiting provider update"}</td><td>{message.attempt_count}</td><td>{message.provider_status_at?new Date(message.provider_status_at).toLocaleString():message.sent_at?new Date(message.sent_at).toLocaleString():message.scheduled_at?new Date(message.scheduled_at).toLocaleString():"—"}</td><td>{message.last_error||"—"}</td><td>{message.status==="failed"?<button className="secondary-action" disabled={!!retryingId} onClick={()=>retry(message)}>{retryingId===message.id?"Retrying…":"Retry failed"}</button>:message.status==="unknown"?"Do not retry":"—"}</td></tr>)}</tbody></table></div>}
   </>}
   <p className="workspace-footnote">Manual retry is limited to confirmed failed queue records, requires active consent again and is capped at three dispatch attempts. Unknown outcomes, sending messages, sent messages and provider-reported delivery failures are not retried here.</p>
  </section>}
  <p className="workspace-footnote">Preview does not send or queue anything. Queueing creates messages for the server-side dispatcher. WhatsApp uses approved templates only. Unknown provider outcomes are not retried automatically to avoid duplicate sends.</p>
 </div>;
}
