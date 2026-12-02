import React,{useEffect,useState} from "react";
import {webOwnerRows,webRecordOwnerDistribution,webMyPermissions,type WebSession} from "./cloud";
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
const money=(cents:number,ccy:string)=>new Intl.NumberFormat("en-KE",{style:"currency",currency:ccy,maximumFractionDigits:2}).format((Number(cents)||0)/100);
const cents=(value:string)=>{const n=Number(value);if(!Number.isFinite(n)||n<0)throw new Error("Enter a valid amount.");const result=Math.round(n*100);if(!Number.isSafeInteger(result))throw new Error("Amount is too large.");return result};
export default function OwnerPayWorkspace({session}:{session:WebSession}){
 const [data,setData]=useState<any>({profiles:[],distributions:[],accounts:[],rates:[]}),[permissions,setPermissions]=useState<string[]>([]);
 const [date,setDate]=useState(today()),[gross,setGross]=useState(""),[wht,setWht]=useState("0"),[currency,setCurrency]=useState<"KES"|"USD">("KES"),[paidFrom,setPaidFrom]=useState(""),[reference,setReference]=useState(""),[note,setNote]=useState("");
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const admin=["owner","admin"].includes(session.role),canView=admin||permissions.includes("owner.view")||permissions.includes("owner.manage"),canManage=admin||permissions.includes("owner.manage");
 const load=async()=>{setLoading(true);setError("");try{const [grants,rows]=await Promise.all([webMyPermissions(session),webOwnerRows(session)]);setPermissions(grants);setData(rows);const cash=rows.accounts.find((a:any)=>a.active&&a.is_cash&&(!a.currency||a.currency===currency));if(cash&&!paidFrom)setPaidFrom(cash.code)}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session]);
 const selectedAccount=data.accounts.find((a:any)=>a.code===paidFrom),rate=data.rates.filter((r:any)=>r.effective_date<=date).sort((a:any,b:any)=>b.effective_date.localeCompare(a.effective_date))[0];
 const net=(Number(gross)||0)-(Number(wht)||0);
 const submit=async(e:React.FormEvent)=>{e.preventDefault();setSaving(true);setError("");setNotice("");try{
  if(!data.profiles.some((p:any)=>p.user_id===session.user.id))throw new Error("Owner identity is not linked yet. Configure the owner profile in the desktop app and synchronise it first.");
  const grossCents=cents(gross),whtCents=cents(wht);if(grossCents<=0||whtCents>grossCents)throw new Error("Withholding cannot exceed a positive gross distribution.");
  if(!rate)throw new Error("No exchange rate exists on or before this payment date.");
  if(!selectedAccount||!selectedAccount.active||!selectedAccount.is_cash)throw new Error("Choose an active cash or bank account.");
  if(selectedAccount.currency&&selectedAccount.currency!==currency)throw new Error("The selected account uses a different currency.");
  if(!reference.trim())throw new Error("Enter the payment reference.");
  await webRecordOwnerDistribution(session,{date,gross_cents:grossCents,wht_cents:whtCents,currency,paid_from:paidFrom,reference:reference.trim(),note:note.trim()});
  setGross("");setWht("0");setReference("");setNote("");setNotice("Owner distribution recorded and posted to the equity ledger.");await load();
 }catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 if(!canView)return <section className="workspace-card"><h2>Access restricted</h2><p>Owner's Pay requires owner.view or owner.manage permission.</p></section>;
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>Owner's Pay</h2><p>Equity distributions are recorded as owner drawings, not operating expenses. Each payment is posted to the accounting ledger.</p></div><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div>
   <div className="admin-summary"><div><small>Owner profile</small><b>{data.profiles.some((p:any)=>p.user_id===session.user.id)?"Linked":"Not linked"}</b><span>Employee and writer identity</span></div><div><small>Distributions recorded</small><b>{data.distributions.length}</b><span>Shared organisation history</span></div><div><small>Available cash accounts</small><b>{data.accounts.filter((a:any)=>a.active&&a.is_cash).length}</b><span>Validated against the ledger</span></div></div>
  </section>
  {canManage&&<section className="workspace-card"><div className="workspace-heading"><div><h3>Record an owner distribution</h3><p>The server checks the closed period, exchange rate, cash balance and ledger posting atomically.</p></div></div>
   <form className="workspace-form" onSubmit={submit}><label>Payment date<input type="date" max={today()} value={date} onChange={e=>setDate(e.target.value)}/></label><label>Currency<select value={currency} onChange={e=>setCurrency(e.target.value as "KES"|"USD")}><option value="KES">KES</option><option value="USD">USD</option></select></label><label>Gross amount<input type="number" min="0.01" step="0.01" value={gross} onChange={e=>setGross(e.target.value)} required/></label><label>Withholding amount<input type="number" min="0" step="0.01" value={wht} onChange={e=>setWht(e.target.value)}/></label><label>Net payment<input value={money(Math.round(net*100),currency)} readOnly/></label><label>Paid from<select value={paidFrom} onChange={e=>setPaidFrom(e.target.value)} required><option value="">Choose cash or bank account</option>{data.accounts.filter((a:any)=>a.active&&a.is_cash&&(!a.currency||a.currency===currency)).map((a:any)=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label><label>Bank / M-Pesa / transfer reference<input value={reference} onChange={e=>setReference(e.target.value)} required/></label><label>Note<input value={note} onChange={e=>setNote(e.target.value)}/></label><div className="wide-field"><button className="primary-action" disabled={saving||loading}>{saving?"Recording…":"Record distribution"}</button></div></form>
  </section>}
  <section className="workspace-card"><div className="workspace-heading"><div><h3>Distribution history</h3><p>{data.distributions.length} record(s)</p></div></div>{!data.distributions.length?<p className="empty">No owner distributions have been recorded.</p>:<div className="table-wrap"><table><thead><tr><th>Date</th><th>Gross</th><th>Withholding</th><th>Net paid</th><th>Account</th><th>Reference</th><th>Journal</th></tr></thead><tbody>{data.distributions.map((x:any)=><tr key={x.id}><td>{x.distribution_date}</td><td>{money(x.gross_cents,x.currency)}</td><td>{money(x.wht_cents,x.currency)}</td><td><b>{money(x.net_cents,x.currency)}</b></td><td>{x.paid_from}</td><td>{x.reference}</td><td>{x.journal_id||"Not posted"}</td></tr>)}</tbody></table></div>}</section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
 </div>;
}
