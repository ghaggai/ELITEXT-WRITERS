import React,{useEffect,useMemo,useState} from "react";
import {webAdminRows,webRows,type WebSession} from "./cloud";
type ReportRow=Record<string,string|number>;
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const dateOnly=(v:any)=>String(v||"").slice(0,10);
const inRange=(v:any,a:string,b:string)=>dateOnly(v)>=a&&dateOnly(v)<=b;
const amount=(v:any)=>Number(v||0)/100;
const fmt=(v:number,c:string)=>new Intl.NumberFormat("en-KE",{style:"currency",currency:c,maximumFractionDigits:2}).format(v);
const reports=["Cash collected by day","Cash collected by week","Cash collected by month","Cash collected by quarter","Cash collected by year","Invoiced vs collected by month","Revenue per client","Client acquisition by month","Services (units billed, avg price)","Invoice status summary","Payments received","Payments by method","Outstanding receivables","Credit notes and refunds"];
const csv=(rows:ReportRow[])=>{if(!rows.length)return "";const cols=Object.keys(rows[0]),q=(v:any)=>'"'+String(v??"").replace(/"/g,'""')+'"';return [cols.map(q).join(","),...rows.map(r=>cols.map(k=>q(r[k])).join(","))].join("\r\n")};
function exportCsv(name:string,rows:ReportRow[]){const blob=new Blob([csv(rows)],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name.replace(/[^a-z0-9]+/gi,"-").toLowerCase()+".csv";a.click();URL.revokeObjectURL(url)}
export default function BillingReportsWorkspace({session}:{session:WebSession}){
 const [report,setReport]=useState(reports[2]),[from,setFrom]=useState(()=>today().slice(0,4)+"-01-01"),[to,setTo]=useState(today());
 const [data,setData]=useState<any>({invoices:[],payments:[],credits:[],refunds:[],lines:[],clients:[]});
 const [loading,setLoading]=useState(true),[error,setError]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const [invoices,payments,credits,refunds,lines,clients]=await Promise.all([
  webAdminRows(session,"elitext_finance_invoices"),webAdminRows(session,"elitext_finance_payments"),webAdminRows(session,"elitext_finance_credit_notes"),webAdminRows(session,"elitext_finance_refunds"),webAdminRows(session,"elitext_finance_invoice_lines"),webRows(session,"elitext_clients")
 ]);setData({invoices,payments,credits,refunds,lines,clients})}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session]);
 const rows=useMemo<ReportRow[]>(()=>{
  const invoices=data.invoices.filter((x:any)=>inRange(x.issue_date,from,to)&&!["Draft","Cancelled","Void"].includes(x.status));
  const payments=data.payments.filter((x:any)=>inRange(x.paid_at,from,to));
  const credits=data.credits.filter((x:any)=>inRange(x.issue_date,from,to)&&!["Draft","Cancelled","Void"].includes(x.status));
  const refunds=data.refunds.filter((x:any)=>inRange(x.refunded_at,from,to));
  const client=(id:string)=>data.clients.find((c:any)=>c.id===id)?.name||"Client";
  const money=(n:number,c:string)=>fmt(n,c||"USD");
  const group=(items:any[],key:(x:any)=>string,value:(x:any)=>number)=>{const m=new Map<string,number>();items.forEach(x=>{const k=key(x);m.set(k,(m.get(k)||0)+value(x))});return [...m.entries()].sort(([a],[b])=>a.localeCompare(b))};
  if(report.startsWith("Cash collected by")){
   const unit=report.endsWith("day")?"day":report.endsWith("week")?"week":report.endsWith("month")?"month":report.endsWith("quarter")?"quarter":"year";
   return group(payments,(p:any)=>{const d=dateOnly(p.paid_at);let period=d;if(unit==="week"){const dt=new Date(d+"T00:00:00");const start=new Date(dt);start.setDate(dt.getDate()-((dt.getDay()+6)%7));period=start.toISOString().slice(0,10)}else if(unit==="month")period=d.slice(0,7);else if(unit==="quarter")period=d.slice(0,4)+"-Q"+(Math.floor((Number(d.slice(5,7))-1)/3)+1);else if(unit==="year")period=d.slice(0,4);return period+"|"+p.currency},(p:any)=>amount(p.amount_cents)).map(([key,total])=>{const [period,currency]=key.split("|");return {Period:period,Currency:currency,Collected:money(total,currency)}});
  }
  if(report==="Invoiced vs collected by month"){
   const keys=new Set<string>();invoices.forEach((x:any)=>keys.add(dateOnly(x.issue_date).slice(0,7)+"|"+x.currency));payments.forEach((x:any)=>keys.add(dateOnly(x.paid_at).slice(0,7)+"|"+x.currency));
   return [...keys].sort().map(k=>{const [month,currency]=k.split("|");return {Month:month,Currency:currency,Invoiced:money(invoices.filter((x:any)=>dateOnly(x.issue_date).slice(0,7)===month&&x.currency===currency).reduce((n:number,x:any)=>n+amount(x.total_cents),0),currency),Collected:money(payments.filter((x:any)=>dateOnly(x.paid_at).slice(0,7)===month&&x.currency===currency).reduce((n:number,x:any)=>n+amount(x.amount_cents),0),currency)}})
  }
  if(report==="Revenue per client"){
   return data.clients.flatMap((c:any)=>[...new Set(invoices.filter((x:any)=>x.client_id===c.id).map((x:any)=>x.currency))].map((currency:string)=>{const inv=invoices.filter((x:any)=>x.client_id===c.id&&x.currency===currency),paid=payments.filter((p:any)=>inv.some((i:any)=>i.id===p.invoice_id)&&p.currency===currency),cr=credits.filter((x:any)=>x.invoice_id&&inv.some((i:any)=>i.id===x.invoice_id)&&x.currency===currency),refunded=data.refunds.filter((x:any)=>inv.some((i:any)=>i.id===x.invoice_id)&&x.currency===currency).reduce((n:number,x:any)=>n+amount(x.amount_cents),0);return {Client:c.name,Currency:currency,Invoiced:money(inv.reduce((n:number,x:any)=>n+amount(x.total_cents),0),currency),Collected:money(paid.reduce((n:number,x:any)=>n+amount(x.amount_cents),0)-refunded,currency),"Credit notes":money(cr.reduce((n:number,x:any)=>n+amount(x.total_cents),0),currency)}}));
  }
  if(report==="Client acquisition by month")return group(data.clients.filter((c:any)=>inRange(c.onboarded_on,from,to)),(c:any)=>dateOnly(c.onboarded_on).slice(0,7),()=>1).map(([Month,count])=>({Month,"New clients":count}));
  if(report==="Services (units billed, avg price)"){
   const validLines=data.lines.filter((l:any)=>invoices.some((i:any)=>i.id===l.invoice_id));return group(validLines,(l:any)=>l.description+"|"+(invoices.find((i:any)=>i.id===l.invoice_id)?.currency||"USD"),(l:any)=>Number(l.quantity||0)).map(([key,units])=>{const [service,currency]=key.split("|"),ls=validLines.filter((l:any)=>l.description===service&&(invoices.find((i:any)=>i.id===l.invoice_id)?.currency||"USD")===currency),total=ls.reduce((n:number,l:any)=>n+amount(l.line_total_cents),0);return {Service:service,Currency:currency,"Units billed":units,"Average price":units?money(total/units,currency):"—","Invoiced":money(total,currency),"Times purchased":ls.length}});
  }
  if(report==="Invoice status summary")return [...new Set<string>(invoices.map((x:any)=>String(x.status)+"|"+String(x.currency)))].sort().map(key=>{const [status,currency]=String(key).split("|"),xs=invoices.filter((x:any)=>x.status===status&&x.currency===currency);return {Status:status,Invoices:xs.length,Currency:currency,Value:money(xs.reduce((n:number,x:any)=>n+amount(x.total_cents),0),currency),Average:money(xs.reduce((n:number,x:any)=>n+amount(x.total_cents),0)/xs.length,currency)}});
  if(report==="Payments received")return payments.map((p:any)=>{const inv=data.invoices.find((x:any)=>x.id===p.invoice_id);return {Date:dateOnly(p.paid_at),Client:client(inv?.client_id),Invoice:inv?.invoice_number||"—",Method:p.method,Reference:p.reference,Currency:p.currency,Amount:money(amount(p.amount_cents),p.currency)}});
  if(report==="Payments by method")return [...new Set<string>(payments.map((x:any)=>String(x.method)+"|"+String(x.currency)))].sort().map(key=>{const [method,currency]=String(key).split("|"),xs=payments.filter((x:any)=>x.method===method&&x.currency===currency);return {Method:method,Payments:xs.length,Currency:currency,Collected:money(xs.reduce((n:number,x:any)=>n+amount(x.amount_cents),0),currency),Average:money(xs.reduce((n:number,x:any)=>n+amount(x.amount_cents),0)/xs.length,currency)}});
  if(report==="Outstanding receivables")return data.invoices.filter((i:any)=>!["Draft","Cancelled","Void","Paid"].includes(i.status)).map((i:any)=>{const paid=data.payments.filter((p:any)=>p.invoice_id===i.id).reduce((n:number,p:any)=>n+amount(p.amount_cents),0),refunded=data.refunds.filter((r:any)=>r.invoice_id===i.id).reduce((n:number,r:any)=>n+amount(r.amount_cents),0),credited=data.credits.filter((c:any)=>c.invoice_id===i.id&&!["Draft","Cancelled","Void"].includes(c.status)).reduce((n:number,c:any)=>n+amount(c.total_cents),0),netPaid=paid-refunded,balance=Math.max(0,amount(i.total_cents)-netPaid-credited);return {Invoice:i.invoice_number,Client:client(i.client_id),Due:i.due_date,Currency:i.currency,Total:money(amount(i.total_cents),i.currency),Paid:money(netPaid,i.currency),Refunded:money(refunded,i.currency),Credited:money(credited,i.currency),Balance:money(balance,i.currency)}}).filter((x:any)=>Number(String(x.Balance).replace(/[^0-9.-]/g,""))>0);
  if(report==="Credit notes and refunds")return [...credits.map((c:any)=>({Date:dateOnly(c.issue_date),Type:"Credit note",Reference:c.credit_number,Invoice:c.invoice_id,Currency:c.currency,Amount:money(amount(c.total_cents),c.currency),Reason:c.reason})),...refunds.map((r:any)=>({Date:dateOnly(r.refunded_at),Type:"Refund",Reference:r.reference,Invoice:r.invoice_id,Currency:r.currency,Amount:money(amount(r.amount_cents),r.currency),Reason:r.notes}))].sort((a:any,b:any)=>String(a.Date).localeCompare(String(b.Date)));
  return [];
 },[data,report,from,to]);
 const cols=rows.length?Object.keys(rows[0]):[];
 return <div className="workspace-stack"><section className="workspace-card"><div className="workspace-heading"><div><h2>Billing and receivables</h2><p>Collections, invoicing and receivables from shared cloud records. Statutory statements are under Accounting.</p></div><button className="secondary-action" onClick={()=>void load()} disabled={loading}>Refresh</button></div>
  <div className="workspace-toolbar"><label>Report<select value={report} onChange={e=>setReport(e.target.value)}>{reports.map(x=><option key={x}>{x}</option>)}</select></label><label>From<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label><span className="spacer"/><button className="secondary-action" disabled={!rows.length} onClick={()=>exportCsv(report,rows)}>Export CSV</button><button className="primary-action" disabled={!rows.length} onClick={()=>window.print()}>Print / Save PDF</button></div>
  <p className="workspace-footnote">Amounts remain separated by currency. Collected means recorded payments, not issued invoices. Outstanding balances deduct payments and issued credit notes; verify refunds and reversals against the payment ledger before relying on aged receivables.</p>
  {error&&<div className="workspace-alert">{error}</div>}
  <div className="table-wrap"><table><thead><tr>{cols.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map((r:any,i:number)=><tr key={i}>{cols.map(c=><td key={c}>{r[c]??"—"}</td>)}</tr>)}</tbody></table>{loading?<p className="empty">Loading billing data…</p>:!rows.length&&<p className="empty">No data for this selection.</p>}</div>
 </section></div>;
}
