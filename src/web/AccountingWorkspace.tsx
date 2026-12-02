import React,{useEffect,useMemo,useState} from "react";
import {webAccountingRows,webCreateAccountingAccount,webCreateAccountingRate,webPostAccountingJournal,webSeedAccountingChart,webMyPermissions,type WebSession} from "./cloud";

type Tab="journals"|"accounts"|"rates"|"reports";
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
const fmt=(n:any,ccy="KES")=>new Intl.NumberFormat("en-KE",{style:"currency",currency:ccy,maximumFractionDigits:2}).format((Number(n)||0)/100);
const amount=(v:string)=>{const n=Number(v);if(!Number.isFinite(n)||n<0)throw new Error("Enter a valid non-negative amount.");const cents=Math.round(n*100);if(!Number.isSafeInteger(cents))throw new Error("Amount is too large.");return cents};
const types=["Asset","Liability","Equity","Revenue","Cost of Sales","Expense"];
export default function AccountingWorkspace({session}:{session:WebSession}){
 const [permissions,setPermissions]=useState<string[]>([]);\n const [tab,setTab]=useState<Tab>("journals"),[accounts,setAccounts]=useState<any[]>([]),[journals,setJournals]=useState<any[]>([]),[lines,setLines]=useState<any[]>([]),[rates,setRates]=useState<any[]>([]);
 const [trial,setTrial]=useState<any[]>([]),[pl,setPl]=useState<any[]>([]),[bs,setBs]=useState<any[]>([]);
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [showForm,setShowForm]=useState(false),[form,setForm]=useState<any>({});
 const [journalLines,setJournalLines]=useState<any[]>([{account_code:"",currency:"KES",debit:"",credit:"",memo:""},{account_code:"",currency:"KES",debit:"",credit:"",memo:""}]);
 const set=(k:string,v:any)=>setForm((x:any)=>({...x,[k]:v}));
 const load=async()=>{
  setLoading(true);setError("");
  try{
   const grants=await webMyPermissions(session);setPermissions(grants);\n   if(["owner","admin"].includes(session.role)||grants.includes("accounting.manage"))await webSeedAccountingChart(session);
   const [a,j,l,r,t,p,b]=await Promise.all([
    webAccountingRows(session,"elitext_accounting_accounts"),webAccountingRows(session,"elitext_accounting_journals"),
    webAccountingRows(session,"elitext_accounting_journal_lines"),webAccountingRows(session,"elitext_accounting_exchange_rates"),
    webAccountingRows(session,"elitext_accounting_trial_balance"),webAccountingRows(session,"elitext_accounting_profit_loss"),
    webAccountingRows(session,"elitext_accounting_balance_sheet")
   ]);
   setAccounts(a);setJournals(j);setLines(l);setRates(r);setTrial(t);setPl(p);setBs(b);
  }catch(e){setError((e as Error).message)}finally{setLoading(false)}
 };
 useEffect(()=>{void load()},[session]);
 const latestRate=Number(rates[0]?.kes_per_usd||0);
 const grouped=useMemo(()=>journals.map(j=>({...j,lines:lines.filter(l=>l.journal_id===j.id)})),[journals,lines]);
 const openNew=()=>{
  setError("");setNotice("");setShowForm(true);
  if(tab==="accounts")setForm({code:"",name:"",account_type:"Expense",currency:"KES",is_cash:false});
  else if(tab==="rates")setForm({effective_date:today(),kes_per_usd:latestRate||"130",note:""});
  else {setForm({journal_number:"",journal_date:today(),memo:"",currency:"KES",kes_per_usd:latestRate||"1"});setJournalLines([{account_code:"",currency:"KES",debit:"",credit:"",memo:""},{account_code:"",currency:"KES",debit:"",credit:"",memo:""}]);}
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();setSaving(true);setError("");setNotice("");
  try{
   if(tab==="accounts"){
    if(!/^\d{4}$/.test(form.code)||!form.name.trim())throw new Error("Enter a four-digit account code and account name.");
    await webCreateAccountingAccount(session,{code:form.code,name:form.name.trim(),account_type:form.account_type,currency:form.currency||null,is_cash:!!form.is_cash});
   }else if(tab==="rates"){
    const rate=Number(form.kes_per_usd);if(!form.effective_date||!Number.isFinite(rate)||rate<=0)throw new Error("Enter an effective date and a positive KES per USD rate.");
    await webCreateAccountingRate(session,{effective_date:form.effective_date,kes_per_usd:rate,note:form.note.trim()||null});
   }else{
    if(!form.journal_number.trim()||!form.journal_date||!form.memo.trim())throw new Error("Journal number, date and memo are required.");
    const clean=journalLines.map(l=>({account_code:l.account_code,currency:l.currency,debit_cents:amount(l.debit||"0"),credit_cents:amount(l.credit||"0"),memo:l.memo||null})).filter(l=>l.debit_cents||l.credit_cents);
    if(clean.length<2)throw new Error("A journal needs at least two non-zero lines.");
    if(clean.some(l=>!l.account_code))throw new Error("Choose an account for every journal line.");
    const rate=Number(form.kes_per_usd);if(!Number.isFinite(rate)||rate<=0)throw new Error("Enter a positive KES per USD conversion rate.");
    await webPostAccountingJournal(session,{journal_number:form.journal_number.trim(),journal_date:form.journal_date,memo:form.memo.trim(),currency:form.currency,kes_per_usd:rate,lines:clean});
   }
   setShowForm(false);setNotice("Saved successfully.");await load();
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 const changeLine=(i:number,k:string,v:string)=>setJournalLines(old=>old.map((l,n)=>n===i?{...l,[k]:v}:l));
 const total=(key:"debit"|"credit")=>journalLines.reduce((s,l)=>s+(Number(l[key])||0),0);
 const isAdmin=["owner","admin"].includes(session.role);\n const canPost=isAdmin||permissions.includes("accounting.post");\n const canManage=isAdmin||permissions.includes("accounting.manage");
 return <div className="workspace-stack">
  <section className="workspace-card">
   <div className="workspace-heading"><div><h2>Accounting ledger</h2><p>Double-entry books in KES base currency, with original currency amounts retained. Posted journals are immutable.</p></div><div className="campaign-actions"><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div></div>
   <div className="admin-tabs">{([["journals","Journal entries"],["accounts","Chart of accounts"],["rates","Exchange rates"],["reports","Financial statements"]] as [Tab,string][]).map(([id,label])=><button key={id} className={tab===id?"selected":""} onClick={()=>{setTab(id);setShowForm(false);setError("");setNotice("")}}>{label}</button>)}</div>
   {tab!=="reports"&&(canPost||canManage)&&<div className="workspace-heading"><div><h3>{tab==="journals"?"Journal entries":tab==="accounts"?"Chart of accounts":"Exchange rates"}</h3><p>{tab==="journals"?journals.length+" posted journals":tab==="accounts"?accounts.length+" accounts":rates.length+" rates"}</p></div>{(tab==="journals"?canPost:canManage)&&<button className="primary-action" onClick={openNew}>+ {tab==="journals"?"New journal":tab==="accounts"?"New account":"Add exchange rate"}</button>}</div>}
   {tab==="journals"&&(loading?<p className="empty">Loading journals…</p>:!grouped.length?<p className="empty">No journal entries yet. Create the opening balances or record the first transaction.</p>:<div className="table-wrap"><table><thead><tr><th>Number / Date</th><th>Description</th><th>Source</th><th>Debits (KES)</th><th>Credits (KES)</th><th>Status</th></tr></thead><tbody>{grouped.map(j=><tr key={j.id}><td><b>{j.journal_number}</b><div className="muted">{j.journal_date}</div></td><td>{j.memo}</td><td>{j.source}</td><td>{fmt(j.lines.reduce((s:number,l:any)=>s+Number(l.debit_base_cents),0))}</td><td>{fmt(j.lines.reduce((s:number,l:any)=>s+Number(l.credit_base_cents),0))}</td><td>{j.status}</td></tr>)}</tbody></table></div>)}
   {tab==="accounts"&&(loading?<p className="empty">Loading accounts…</p>:<div className="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Currency</th><th>Cash / bank</th><th>Status</th></tr></thead><tbody>{accounts.map(a=><tr key={a.id}><td>{a.code}</td><td>{a.name}{a.is_system&&<small className="muted"> · System</small>}</td><td>{a.account_type}</td><td>{a.currency||"Multi-currency"}</td><td>{a.is_cash?"Yes":"No"}</td><td>{a.active?"Active":"Inactive"}</td></tr>)}</tbody></table></div>)}
   {tab==="rates"&&(loading?<p className="empty">Loading exchange rates…</p>:!rates.length?<p className="empty">No exchange rates recorded. Add a rate before posting foreign-currency journals.</p>:<div className="table-wrap"><table><thead><tr><th>Effective date</th><th>KES per USD</th><th>Note</th></tr></thead><tbody>{rates.map(r=><tr key={r.id}><td>{r.effective_date}</td><td>{Number(r.kes_per_usd).toFixed(4)}</td><td>{r.note||"—"}</td></tr>)}</tbody></table></div>)}
   {tab==="reports"&&<><h3>Trial balance</h3><div className="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Debit</th><th>Credit</th><th>Net debit</th></tr></thead><tbody>{trial.map(r=><tr key={r.account_id}><td>{r.code}</td><td>{r.name}</td><td>{r.account_type}</td><td>{fmt(r.debit_base_cents)}</td><td>{fmt(r.credit_base_cents)}</td><td>{fmt(r.net_debit_base_cents)}</td></tr>)}</tbody></table></div><h3>Profit and loss</h3><div className="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Amount (KES)</th></tr></thead><tbody>{pl.map(r=><tr key={r.account_id}><td>{r.code}</td><td>{r.name}</td><td>{r.account_type}</td><td>{fmt(r.amount_base_cents)}</td></tr>)}</tbody></table></div><h3>Balance sheet</h3><div className="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Balance (KES)</th></tr></thead><tbody>{bs.map(r=><tr key={r.account_id}><td>{r.code}</td><td>{r.name}</td><td>{r.account_type}</td><td>{fmt(r.balance_base_cents)}</td></tr>)}</tbody></table></div></>}
   {showForm&&<form className="workspace-form" onSubmit={submit}>
    {tab==="accounts"?<><label>Account code<input value={form.code} onChange={e=>set("code",e.target.value)} maxLength={4} required/></label><label>Account name<input value={form.name} onChange={e=>set("name",e.target.value)} required/></label><label>Account type<select value={form.account_type} onChange={e=>set("account_type",e.target.value)}>{types.map(x=><option key={x}>{x}</option>)}</select></label><label>Currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}><option value="">Multi-currency</option>{["KES","USD"].map(x=><option key={x}>{x}</option>)}</select></label><label className="inline-check"><input type="checkbox" checked={!!form.is_cash} onChange={e=>set("is_cash",e.target.checked)}/> Cash or bank account</label></>:
    tab==="rates"?<><label>Effective date<input type="date" value={form.effective_date} onChange={e=>set("effective_date",e.target.value)} required/></label><label>KES per USD<input type="number" min="0.000001" step="0.000001" value={form.kes_per_usd} onChange={e=>set("kes_per_usd",e.target.value)} required/></label><label>Note<input value={form.note} onChange={e=>set("note",e.target.value)}/></label></>:
    <><label>Journal number<input value={form.journal_number} onChange={e=>set("journal_number",e.target.value)} required/></label><label>Date<input type="date" value={form.journal_date} onChange={e=>set("journal_date",e.target.value)} required/></label><label>Description<input value={form.memo} onChange={e=>set("memo",e.target.value)} required/></label><label>Journal currency<select value={form.currency} onChange={e=>set("currency",e.target.value)}>{["KES","USD","GBP","EUR"].map(x=><option key={x}>{x}</option>)}</select></label><label>KES per USD (base conversion)<input type="number" min="0.000001" step="0.000001" value={form.kes_per_usd} onChange={e=>set("kes_per_usd",e.target.value)} required/></label><h4>Journal lines</h4>{journalLines.map((l,i)=><div className="journal-line" key={i}><label>Account<select value={l.account_code} onChange={e=>changeLine(i,"account_code",e.target.value)}><option value="">Choose account</option>{accounts.filter(a=>a.active).map(a=><option key={a.id} value={a.code}>{a.code} · {a.name}</option>)}</select></label><label>Currency<select value={l.currency} onChange={e=>changeLine(i,"currency",e.target.value)}>{["KES","USD","GBP","EUR"].map(x=><option key={x}>{x}</option>)}</select></label><label>Debit<input type="number" min="0" step="0.01" value={l.debit} onChange={e=>changeLine(i,"debit",e.target.value)}/></label><label>Credit<input type="number" min="0" step="0.01" value={l.credit} onChange={e=>changeLine(i,"credit",e.target.value)}/></label><label>Memo<input value={l.memo} onChange={e=>changeLine(i,"memo",e.target.value)}/></label><button type="button" className="secondary-action" onClick={()=>setJournalLines(old=>old.filter((_,n)=>n!==i))} disabled={journalLines.length<=2}>Remove</button></div>)}<button type="button" className="secondary-action" onClick={()=>setJournalLines(old=>[...old,{account_code:"",currency:"KES",debit:"",credit:"",memo:""}])}>+ Add line</button><p className="muted">Entered debits: {total("debit").toFixed(2)} · Credits: {total("credit").toFixed(2)}. Final balancing is validated by the database after conversion to KES.</p></>}
    <div className="campaign-actions"><button type="submit" disabled={saving}>{saving?"Saving…":"Save"}</button><button type="button" className="secondary-action" onClick={()=>setShowForm(false)} disabled={saving}>Cancel</button></div>
   </form>}
   {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  </section>
  <p className="workspace-footnote">The ledger currently supports chart of accounts, dated USD-to-KES rates, immutable double-entry journal posting, trial balance, profit and loss, and balance sheet views. Invoice automation, reversals, bank reconciliation and desktop record synchronisation are separate parity stages still in progress.</p>
 </div>;
}
