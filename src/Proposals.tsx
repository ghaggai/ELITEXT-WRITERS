import React,{useEffect,useMemo,useState} from "react";
import {useC} from "./ctx";
import * as L from "./lib";
import {usd,r2,today} from "./calc";

const {q,x,note}=L;
function useRows(sql:string,args:any[]=[]){const {tick}=useC();const [rows,setRows]=useState<any[]>([]);useEffect(()=>{let live=true;q(sql,args).then(r=>{if(live)setRows(r)}).catch(note);return()=>{live=false}},[sql,JSON.stringify(args),tick]);return rows}
const Field=({label,value,onChange,type="text",...rest}:any)=><label className="f">{label}<input type={type} value={value??""} onChange={e=>onChange(e.target.value)} {...rest}/></label>;
const TextField=({label,value,onChange,rows=3}:any)=><label className="f">{label}<textarea rows={rows} value={value??""} onChange={e=>onChange(e.target.value)}/></label>;
const Select=({label,value,onChange,items}:any)=><label className="f">{label}<select value={value} onChange={e=>onChange(e.target.value)}>{items.map((v:any)=><option key={Array.isArray(v)?v[0]:v} value={Array.isArray(v)?v[0]:v}>{Array.isArray(v)?v[1]:v}</option>)}</select></label>;
const emptyItem=()=>({description:"",qty:"1",unit:"project",rate:"0",discount:"0"});
const totalOf=(item:any)=>r2((Number(item.qty)||0)*(Number(item.rate)||0)*(1-(Number(item.discount)||0)/100));

export function ProposalForm({kind="Proposal",source}:{kind?:"Quotation"|"Proposal"|"Agreement";source?:any}){
 const {S,close,bump}=useC();const canNames=L.allowed("clients.view"),all=L.allowed("sales.all"),user=L.me().username;
 const clients=useRows("SELECT c.id,CASE WHEN ?=1 THEN c.name ELSE c.client_code END name,CASE WHEN ?=1 THEN c.email ELSE NULL END email,c.city,c.country,CASE WHEN ?=1 THEN b.billing_name ELSE NULL END billing_name,CASE WHEN ?=1 THEN b.address ELSE NULL END address,CASE WHEN ?=1 THEN b.company ELSE NULL END company,CASE WHEN ?=1 THEN b.tax_id ELSE NULL END tax FROM clients c LEFT JOIN client_billing_details b ON b.client_id=c.id WHERE c.archived=0 AND (?=1 OR c.owner=?) ORDER BY name",[canNames?1:0,L.allowed("clients.contact")?1:0,L.allowed("clients.contact")?1:0,L.allowed("clients.contact")?1:0,L.allowed("clients.contact")?1:0,L.allowed("clients.contact")?1:0,all?1:0,user]);
 const [form,setForm]=useState<any>({client_id:"",title:"",overview:"",scope:"",deliverables:"",timeline:"",payment_terms:"50% deposit before work begins. Balance due on delivery.",terms:"Work begins after written approval and receipt of the agreed deposit. Changes outside the agreed scope may require a revised quotation. All fees are stated in USD.",valid_until:"",effective_date:today(),end_date:"",tax_rate:"0"});
 const [items,setItems]=useState<any[]>([emptyItem()]);const [saving,setSaving]=useState(false);
 useEffect(()=>{if(source){setForm((old:any)=>({...old,client_id:String(source.client_id),title:source.title+" - Service Agreement",overview:source.overview||"",scope:source.scope||"",deliverables:source.deliverables||"",timeline:source.timeline||"",payment_terms:source.payment_terms||"",terms:source.terms||"",effective_date:today(),end_date:""}));q("SELECT * FROM proposal_items WHERE proposal_id=? ORDER BY id",[source.id]).then(rows=>setItems(rows.map((r:any)=>({description:r.description,qty:String(r.qty),unit:r.unit,rate:String(r.rate_usd),discount:String(r.discount_pct)})))).catch(note)}},[source?.id]);
 const set=(key:string,value:string)=>setForm((old:any)=>({...old,[key]:value}));
 const subtotal=useMemo(()=>r2(items.reduce((sum,item)=>sum+(Number(item.qty)||0)*(Number(item.rate)||0),0)),[items]);
 const lineDiscount=useMemo(()=>r2(items.reduce((sum,item)=>sum+(Number(item.qty)||0)*(Number(item.rate)||0)*(Number(item.discount)||0)/100,0)),[items]);
 const discount=r2(lineDiscount),taxable=r2(subtotal-discount),tax=r2(taxable*(Number(form.tax_rate)||0)/100),total=r2(taxable+tax);
 const changeItem=(index:number,key:string,value:string)=>setItems(old=>old.map((item,i)=>i===index?{...item,[key]:value}:item));
 const save=async()=>{
  if(!form.client_id||!form.title.trim())return note("Select a client and enter a document title.");
  if(!items.length||items.some(item=>!item.description.trim()||!(Number(item.qty)>0)||Number(item.rate)<0||Number(item.discount)<0||Number(item.discount)>100))return note("Each line needs a description, positive quantity, non-negative rate and discount between 0 and 100%.");
  if(Number(form.tax_rate)<0||Number(form.tax_rate)>100)return note("Tax rate must be between 0 and 100%.");
  if(kind==="Agreement"&&!form.effective_date)return note("Enter the agreement effective date.");
  setSaving(true);let ref="";
  try{
   const prefix=(S.invoice_prefix||"ELX")+(kind==="Agreement"?"-AGR":kind==="Quotation"?"-Q":"-P");
   ref=await L.nextNo(kind==="Agreement"?"agreement":"proposal",prefix);
   const client=clients.find(c=>c.id===+form.client_id);if(!client)throw new Error("The selected client is unavailable.");
   const snap={name:client.name,company:L.allowed("clients.contact")?(client.billing_name||client.company||""): "",address:L.allowed("clients.contact")?client.address||"":"",city:client.city||"",country:client.country||"",email:L.allowed("clients.contact")?client.email||"":"",tax:L.allowed("clients.contact")?client.tax||"":""};
   const payload={client_id:+form.client_id,kind,reference:ref,title:form.title.trim(),amount_usd:total,status:"Draft",
    valid_until:kind==="Agreement"?null:form.valid_until||null,created_by:user,overview:form.overview,scope:form.scope,
    deliverables:form.deliverables,timeline:form.timeline,payment_terms:form.payment_terms,terms:form.terms,
    effective_date:kind==="Agreement"?form.effective_date:null,end_date:kind==="Agreement"?form.end_date||null:null,
    subtotal_usd:subtotal,discount_usd:discount,tax_rate:Number(form.tax_rate)||0,client_snap:JSON.stringify(snap),updated_at:new Date().toISOString()};
   const keys=Object.keys(payload),result=await x("INSERT INTO client_proposals("+keys.join(",")+") VALUES("+keys.map(()=>"?").join(",")+")",Object.values(payload));
   const id=Number(result.lastInsertId);
   try{for(const item of items){const line={proposal_id:id,description:item.description.trim(),qty:Number(item.qty),unit:item.unit||"unit",rate_usd:Number(item.rate),discount_pct:Number(item.discount)||0,total_usd:totalOf(item)};const k=Object.keys(line);await x("INSERT INTO proposal_items("+k.join(",")+") VALUES("+k.map(()=>"?").join(",")+")",Object.values(line));}}
   catch(error){await x("DELETE FROM client_proposals WHERE id=?",[id]);throw error}
   await L.audit("create","client_proposal",id,ref+" · "+kind);bump();close();note(kind+" "+ref+" saved as a draft.");
  }catch(error){if(ref)await L.releaseNo(kind==="Agreement"?"agreement":"proposal",ref).catch(()=>{});note(error)}
  finally{setSaving(false)}
 };
 return <><h2>{source?"Create agreement from accepted proposal":"Create "+kind.toLowerCase()}</h2><p className="mut">Commercial documents are stored locally and are not synchronised to the cloud. All prices are USD.</p>
  <div className="f2"><Select label="Client" value={form.client_id} onChange={v=>set("client_id",v)} items={[["","Select client"],...clients.map(c=>[String(c.id),c.name])]}/><Field label="Document title" value={form.title} onChange={v=>set("title",v)}/>{kind==="Agreement"?<><Field label="Effective date" type="date" value={form.effective_date} onChange={v=>set("effective_date",v)}/><Field label="End date (optional)" type="date" value={form.end_date} onChange={v=>set("end_date",v)}/></>:<Field label="Valid until" type="date" value={form.valid_until} onChange={v=>set("valid_until",v)}/>}<Field label="Tax rate (%)" type="number" value={form.tax_rate} onChange={v=>set("tax_rate",v)}/></div>
  <div className="f2"><TextField label="Overview / purpose" value={form.overview} onChange={v=>set("overview",v)}/><TextField label="Scope of work" value={form.scope} onChange={v=>set("scope",v)}/><TextField label="Deliverables" value={form.deliverables} onChange={v=>set("deliverables",v)}/><TextField label="Timeline" value={form.timeline} onChange={v=>set("timeline",v)}/><TextField label="Payment terms" value={form.payment_terms} onChange={v=>set("payment_terms",v)}/><TextField label="Terms and conditions" value={form.terms} onChange={v=>set("terms",v)}/></div>
  <div className="row" style={{justifyContent:"space-between",marginTop:14}}><h3 style={{margin:0}}>Priced items</h3><button className="btn s sm" onClick={()=>setItems(old=>[...old,emptyItem()])}>+ Add line</button></div>
  <div className="card"><table><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th className="r">Rate USD</th><th className="r">Discount %</th><th className="r">Total USD</th><th/></tr></thead><tbody>{items.map((item,i)=><tr key={i}><td><input value={item.description} onChange={e=>changeItem(i,"description",e.target.value)} placeholder="Service / deliverable"/></td><td><input type="number" min="0.01" step="0.01" value={item.qty} onChange={e=>changeItem(i,"qty",e.target.value)}/></td><td><input value={item.unit} onChange={e=>changeItem(i,"unit",e.target.value)}/></td><td><input className="r" type="number" min="0" step="0.01" value={item.rate} onChange={e=>changeItem(i,"rate",e.target.value)}/></td><td><input className="r" type="number" min="0" max="100" step="0.01" value={item.discount} onChange={e=>changeItem(i,"discount",e.target.value)}/></td><td className="r">{usd(totalOf(item))}</td><td><button className="btn s sm" disabled={items.length===1} onClick={()=>setItems(old=>old.filter((_,j)=>j!==i))}>Remove</button></td></tr>)}</tbody></table>
   <div className="row" style={{justifyContent:"flex-end",gap:18,marginTop:12}}><span>Subtotal <b>{usd(subtotal)}</b></span><span>Discount <b>{usd(discount)}</b></span><span>Tax <b>{usd(tax)}</b></span><span>Total <b>{usd(total)}</b></span></div></div>
  <div className="row" style={{justifyContent:"flex-end"}}><button className="btn s" onClick={close}>Cancel</button><button className="btn" disabled={saving} onClick={save}>{saving?"Saving…":"Save draft and reference"}</button></div>
 </>;
}

export function ProposalDetail({id}:{id:number}){
 const {S,open,bump,close}=useC();const [data,setData]=useState<any>(null),[busy,setBusy]=useState(false);
 useEffect(()=>{let live=true;(async()=>{const p=(await q("SELECT p.*,CASE WHEN ?=1 THEN c.name ELSE c.client_code END client FROM client_proposals p JOIN clients c ON c.id=p.client_id WHERE p.id=?",[L.allowed("clients.view")?1:0,id]))[0];if(!p)return;const items=await q("SELECT * FROM proposal_items WHERE proposal_id=? ORDER BY id",[id]);let snap:any={name:p.client};try{snap={...snap,...JSON.parse(p.client_snap||"{}")}}catch{}if(!L.allowed("clients.contact"))snap={name:snap.name||p.client};if(live)setData({p,items,snap})})().catch(note);return()=>{live=false}},[id]);
 if(!data)return <p className="empty">Loading document…</p>;
 const {p,items,snap}=data,agreement=p.kind==="Agreement";
 const makePdf=()=>agreement?L.agreementPdf(S,p,items,snap):L.proposalPdf(S,p,items,snap);
 const save=async()=>{setBusy(true);try{const path=await L.savePdf(await makePdf(),p.reference+".pdf");if(path){await x("UPDATE client_proposals SET document_ref=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[path,id]);await L.audit("export PDF","client_proposal",id,p.reference);bump();note("PDF saved to "+path)}}catch(e){note(e)}finally{setBusy(false)}};
 const status=async(next:string)=>{if(next==="Signed"&&!await L.confirmBox("Confirm that both parties have signed the agreement offline and that the signed copy is stored securely?"))return;const now=new Date().toISOString();await x("UPDATE client_proposals SET status=?,accepted_at=?,signed_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[next,next==="Accepted"?now:p.accepted_at,next==="Signed"?now:p.signed_at,id]);await L.audit("status","client_proposal",id,p.reference+" → "+next);bump();setData((old:any)=>({...old,p:{...old.p,status:next,accepted_at:next==="Accepted"?now:old.p.accepted_at,signed_at:next==="Signed"?now:old.p.signed_at}}));};
 const convert=()=>open(<ProposalForm kind="Agreement" source={p}/>);
 return <><div className="row"><h2 style={{margin:0}}>{p.reference}</h2><span className="b">{p.status}</span><span className="mut">{p.client} · {p.kind} · {usd(p.amount_usd||0)}</span></div>
  <div className="row"><button className="btn" disabled={busy} onClick={save}>Save / print PDF</button>{!agreement&&p.status==="Accepted"&&<button className="btn s" onClick={convert}>Create service agreement</button>}{agreement&&p.status==="Sent"&&<button className="btn s" onClick={()=>status("Signed")}>Record signed offline</button>}
   {p.status==="Draft"&&<button className="btn s" onClick={()=>status("Sent")}>Mark as sent</button>}{!agreement&&p.status==="Sent"&&<><button className="btn s" onClick={()=>status("Accepted")}>Mark accepted</button><button className="btn d" onClick={()=>status("Rejected")}>Mark rejected</button></>}
  </div>
  <div className="card"><div className="grid g3"><div><span className="mut">Title</span><b>{p.title}</b></div><div><span className="mut">Subtotal</span><b>{usd(p.subtotal_usd||0)}</b></div><div><span className="mut">Total</span><b>{usd(p.amount_usd||0)}</b></div></div>
   {p.overview&&<><h4>Overview</h4><p>{p.overview}</p></>}{p.scope&&<><h4>Scope</h4><p>{p.scope}</p></>}{p.deliverables&&<><h4>Deliverables</h4><p>{p.deliverables}</p></>}{p.timeline&&<><h4>Timeline</h4><p>{p.timeline}</p></>}
   <h4>Pricing</h4><table><thead><tr><th>Description</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Discount</th><th className="r">Total</th></tr></thead><tbody>{items.map((item:any)=><tr key={item.id}><td>{item.description}</td><td className="r">{item.qty} {item.unit}</td><td className="r">{usd(item.rate_usd)}</td><td className="r">{item.discount_pct}%</td><td className="r">{usd(item.total_usd)}</td></tr>)}</tbody></table>
   {p.payment_terms&&<><h4>Payment terms</h4><p>{p.payment_terms}</p></>}{p.terms&&<><h4>Terms and conditions</h4><p>{p.terms}</p></>}{p.document_ref&&<p className="mut">Last PDF saved: {p.document_ref}</p>}{agreement&&<p className="mut">This agreement requires signatures outside the app. E-signature collection is not enabled.</p>}
  </div>
 </>;
}

export function ProposalManager(){
 const {open}=useC();const canNames=L.allowed("clients.view"),all=L.allowed("sales.all"),user=L.me().username;
 const rows=useRows("SELECT p.*,CASE WHEN ?=1 THEN c.name ELSE c.client_code END client FROM client_proposals p JOIN clients c ON c.id=p.client_id WHERE (?=1 OR c.owner=?) ORDER BY p.id DESC",[canNames?1:0,all?1:0,user]);
 const [tab,setTab]=useState("All");
 const visible=rows.filter(p=>tab==="All"||(tab==="Agreements"?p.kind==="Agreement":p.kind!=="Agreement"));
 return <div className="card"><div className="row" style={{justifyContent:"space-between"}}><div><h3>Quotations, proposals and agreements</h3><p className="mut">Create priced proposals and service agreements, export professional PDFs and track acceptance or offline signatures. All values are USD.</p></div><div className="row"><button className="btn s" onClick={()=>open(<ProposalForm kind="Quotation"/>)}>+ Quotation</button><button className="btn" onClick={()=>open(<ProposalForm kind="Proposal"/>)}>+ Proposal</button><button className="btn s" onClick={()=>open(<ProposalForm kind="Agreement"/>)}>+ Agreement</button></div></div>
  <div className="tabs">{["All","Proposals","Agreements"].map(t=><button key={t} className={"tab"+(tab===t?" on":"")} onClick={()=>setTab(t)}>{t}</button>)}</div>
  <table><thead><tr><th>Client</th><th>Type</th><th>Reference</th><th>Title</th><th className="r">Total USD</th><th>Status</th><th>Created</th></tr></thead><tbody>{visible.map(p=><tr className="c" key={p.id} onClick={()=>open(<ProposalDetail id={p.id}/>)}><td>{p.client}</td><td>{p.kind}</td><td><b>{p.reference}</b></td><td>{p.title}</td><td className="r">{p.amount_usd==null?"—":usd(p.amount_usd)}</td><td>{p.status}</td><td>{String(p.created_at||"").slice(0,10)}</td></tr>)}</tbody></table>
  {!visible.length&&<p className="empty">No commercial documents in this view.</p>}
 </div>;
}
