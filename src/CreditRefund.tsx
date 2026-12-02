import {useEffect,useState} from "react";
import {useC} from "./ctx";
import * as L from "./lib";
import {lineTotal,totals,r2,today,usd} from "./calc";
import {PageHeader} from "./ui";

const q=L.q,x=L.x,note=L.note,confirmBox=L.confirmBox;
function useRows(sql:string,args:any[]=[]){
 const {tick}=useC();const [rows,setRows]=useState<any[]>([]);
 useEffect(()=>{let live=true;q(sql,args).then(r=>{if(live)setRows(r)}).catch(e=>note(e));return()=>{live=false}},[sql,JSON.stringify(args),tick]);
 return rows;
}
const Field=({label,value,onChange,type="text",step,min}:any)=><label className="f">{label}<input type={type} value={value??""} min={min} step={step} onChange={e=>onChange(e.target.value)}/></label>;

export function validCreditLine(line:{description:string;qty:number;originalQty:number;rate:number;disc:number}){
 return !!line.description.trim()&&Number.isFinite(line.qty)&&line.qty>0&&line.qty<=line.originalQty&&Number.isFinite(line.rate)&&line.rate>=0&&Number.isFinite(line.disc)&&line.disc>=0&&line.disc<=100;
}
export function creditNoteTotals(lines:{qty:number;rate:number;disc:number}[],taxRate:number){
 return totals(lines.map(i=>({qty:i.qty,rate:i.rate,disc:i.disc})),0,taxRate);
}
export function creditAllowance(invoiceTotal:number,issuedCredits:number){return r2(Math.max(0,invoiceTotal-issuedCredits))}
export function refundableAmount(paymentAmount:number,alreadyRefunded:number){return r2(Math.max(0,paymentAmount-alreadyRefunded))}
export function validRefundAmount(amount:number,available:number){return Number.isFinite(amount)&&amount>0&&r2(amount)<=r2(available)}


export function CreditNotes(){
 const {bump}=useC();const canEdit=L.allowed("invoices.edit");
 const invoiceRows=useRows(`SELECT i.id,i.number,i.issue_date,i.due_date,i.total,i.discount,i.tax_rate,i.status,${L.allowed("clients.view")?"c.name":"c.client_code"} client FROM invoices i JOIN clients c ON c.id=i.client_id WHERE i.status='sent' ORDER BY i.issue_date DESC,i.id DESC`);
 const [creating,setCreating]=useState(false),[invoiceId,setInvoiceId]=useState(""),[date,setDate]=useState(today()),[reason,setReason]=useState(""),[items,setItems]=useState<any[]>([]),[busy,setBusy]=useState(false);
 const invoice=invoiceRows.find(r=>r.id===Number(invoiceId));
 const sourceLines=useRows("SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY id",[Number(invoiceId)||0]);
 const previous=useRows("SELECT COALESCE(SUM(total),0) total FROM credit_notes WHERE invoice_id=? AND status='issued'",[Number(invoiceId)||0]);
 useEffect(()=>{const base=sourceLines.reduce((sum:number,r:any)=>sum+lineTotal(Number(r.qty),Number(r.rate),Number(r.discount_pct||0)),0),globalDiscount=Math.min(base,Number(invoice?.discount||0));setItems(sourceLines.map((r:any)=>{const gross=Number(r.qty)*Number(r.rate),net=lineTotal(Number(r.qty),Number(r.rate),Number(r.discount_pct||0)),allocated=base>0?globalDiscount*net/base:0,effectiveDiscount=gross>0?100*(1-(net-allocated)/gross):0;return {description:r.description||r.service_name,qty:String(r.qty),originalQty:Number(r.qty),rate:String(r.rate),disc:String(effectiveDiscount)}}))},[invoiceId,sourceLines.length,invoice?.discount]);
 const amount=creditNoteTotals(items.map(i=>({qty:Number(i.qty),rate:Number(i.rate),disc:Number(i.disc)})),Number(invoice?.tax_rate||0));
 const update=(index:number,key:string,value:string)=>setItems(old=>old.map((r,i)=>i===index?{...r,[key]:value}:r));
 const create=async()=>{
  if(busy)return;
  if(!invoice)throw new Error("Select an issued invoice.");
  if(!reason.trim())throw new Error("Enter the reason for the credit note.");
  if(!date)throw new Error("Enter the credit note date.");
  if(!items.length||items.some(i=>!validCreditLine({description:i.description,qty:Number(i.qty),originalQty:i.originalQty,rate:Number(i.rate),disc:Number(i.disc)})))throw new Error("Check each credit line. Quantities must be positive and cannot exceed the original invoice quantities; discounts must be 0–100%.");
  if(!(amount.total>0))throw new Error("The credit note total must be greater than zero.");
  const remaining=creditAllowance(Number(invoice.total),Number(previous[0]?.total||0));
  if(r2(amount.total)>remaining)throw new Error("This credit note exceeds the remaining invoice value available to credit ("+usd(remaining)+").");
  setBusy(true);let id:number|undefined,no="";
  try{
   no=await L.nextNo("CRN","CN");
   id=(await x("INSERT INTO credit_notes(number,invoice_id,issue_date,reason,ccy,subtotal,tax,total,status) VALUES(?,?,?,?,?,?,?,?,?)",[no,invoice.id,date,reason.trim(),"USD",amount.sub,amount.tax,amount.total,"draft"])).lastInsertId;
   for(let i=0;i<items.length;i++){const r=items[i];await x("INSERT INTO credit_note_items(credit_note_id,line_no,description,qty,rate,discount_pct,total) VALUES(?,?,?,?,?,?,?)",[id,i+1,r.description.trim(),Number(r.qty),Number(r.rate),Number(r.disc),lineTotal(Number(r.qty),Number(r.rate),Number(r.disc))]);}
   await L.audit("create","credit_note",id,no+" "+usd(amount.total));
   setCreating(false);setInvoiceId("");setReason("");setItems([]);bump();note("Credit note "+no+" saved as a draft. Issue it when it has been reviewed.");
  }catch(e){if(id){await x("DELETE FROM credit_note_items WHERE credit_note_id=?",[id]).catch(()=>{});await x("DELETE FROM credit_notes WHERE id=?",[id]).catch(()=>{});}if(no)await L.releaseNo("CRN",no).catch(()=>{});throw e}
  finally{setBusy(false)}
 };
 const rows=useRows("SELECT n.*,i.number invoice_number FROM credit_notes n JOIN invoices i ON i.id=n.invoice_id ORDER BY n.issue_date DESC,n.id DESC");
 const issue=async(r:any)=>{if(!await confirmBox("Issue credit note "+r.number+" for "+usd(r.total)+"? Issued credit notes are immutable."))return;try{await x("UPDATE credit_notes SET status='issued' WHERE id=? AND status='draft'",[r.id]);await L.audit("issue","credit_note",r.id,r.number);bump()}catch(e){note(e)}};
 return <><PageHeader title="Credit notes">{canEdit&&<button className="btn" onClick={()=>setCreating(v=>!v)}>{creating?"Close":"＋ New credit note"}</button>}</PageHeader>
 <p className="mut">Create a traceable credit against an issued invoice. Drafts can be reviewed before issue; issued credit notes are immutable and synchronise to the organisation cloud.</p>
 {creating&&canEdit&&<div className="card" style={{marginBottom:14}}><h2>New credit note</h2><div className="f2"><label className="f">Original invoice<select value={invoiceId} onChange={e=>setInvoiceId(e.target.value)}><option value="">Select issued invoice…</option>{invoiceRows.map(r=><option key={r.id} value={r.id}>{r.number} · {r.client} · {usd(r.total)}</option>)}</select></label><Field label="Credit note date" type="date" value={date} onChange={setDate}/></div>
 <Field label="Reason" value={reason} onChange={setReason}/>
 {invoice&&<><p className="mut">Invoice {invoice.number}: {usd(invoice.total)} · Previously issued credits: {usd(Number(previous[0]?.total||0))} · Remaining credit allowance: {usd(r2(Number(invoice.total)-Number(previous[0]?.total||0)))}</p><h3>Credit lines</h3><table><thead><tr><th>Description</th><th>Quantity</th><th>Rate (USD)</th><th>Discount %</th><th className="r">Line total</th></tr></thead><tbody>{items.map((r,i)=><tr key={i}><td><input value={r.description} onChange={e=>update(i,"description",e.target.value)}/></td><td><input type="number" min="0.01" step="0.01" max={r.originalQty} value={r.qty} onChange={e=>update(i,"qty",e.target.value)}/></td><td><input type="number" min="0" step="0.01" value={r.rate} onChange={e=>update(i,"rate",e.target.value)}/></td><td><input type="number" min="0" max="100" step="0.01" value={r.disc} onChange={e=>update(i,"disc",e.target.value)}/></td><td className="r">{usd(lineTotal(Number(r.qty),Number(r.rate),Number(r.disc)))}</td></tr>)}</tbody></table><div className="row" style={{justifyContent:"flex-end",gap:18}}><span>Subtotal <b>{usd(amount.sub)}</b></span><span>Tax <b>{usd(amount.tax)}</b></span><span>Total <b>{usd(amount.total)}</b></span></div></>}
 <div className="row" style={{marginTop:12}}><button className="btn" disabled={busy||!invoice} onClick={()=>create().catch(note)}>{busy?"Saving…":"Save draft credit note"}</button><button className="btn s" onClick={()=>setCreating(false)}>Cancel</button></div></div>}
 <div className="card"><table><thead><tr><th>Credit note</th><th>Invoice</th><th>Date</th><th>Reason</th><th className="r">Total (USD)</th><th>Status</th><th/></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><b>{r.number}</b></td><td>{r.invoice_number}</td><td>{r.issue_date}</td><td>{r.reason}</td><td className="r">{usd(r.total)}</td><td><span className={"b "+r.status}>{r.status}</span></td><td className="r">{canEdit&&r.status==="draft"&&<button className="btn s sm" onClick={()=>issue(r)}>Issue</button>}</td></tr>)}</tbody></table>{!rows.length&&<p className="empty">No credit notes recorded.</p>}</div></>;
}

export function Refunds(){
 const {bump}=useC();const canEdit=L.allowed("payments.edit");
 const payments=useRows(`SELECT p.id,p.date,p.reference,p.amount,p.method,i.number invoice_number,COALESCE((SELECT SUM(r.amount) FROM refunds r WHERE r.payment_id=p.id),0) refunded FROM payments p JOIN invoices i ON i.id=p.invoice_id ORDER BY p.date DESC,p.id DESC`);
 const [creating,setCreating]=useState(false),[paymentId,setPaymentId]=useState(""),[amount,setAmount]=useState(""),[date,setDate]=useState(today()),[method,setMethod]=useState("Bank transfer"),[reference,setReference]=useState(""),[notes,setNotes]=useState(""),[busy,setBusy]=useState(false);
 const payment=payments.find(p=>p.id===Number(paymentId)),available=payment?refundableAmount(Number(payment.amount),Number(payment.refunded)):0;
 const rows=useRows("SELECT r.*,i.number invoice_number,p.reference payment_reference FROM refunds r JOIN invoices i ON i.id=r.invoice_id JOIN payments p ON p.id=r.payment_id ORDER BY r.date DESC,r.id DESC");
 const save=async()=>{
  if(busy)return;if(!payment)throw new Error("Select the original payment.");
  const value=r2(Number(amount));if(!validRefundAmount(value,available))throw new Error("Refund must be greater than zero and no more than the unrefunded payment amount ("+usd(available)+").");
  if(!date||!reference.trim())throw new Error("Enter the refund date and a unique refund reference.");
  if(!method.trim())throw new Error("Select a refund method.");
  setBusy(true);let id:number|undefined;
  try{
   id=(await x("INSERT INTO refunds(payment_id,invoice_id,amount,ccy,date,method,reference,notes) VALUES(?,?,?,?,?,?,?,?)",[payment.id,(await q("SELECT invoice_id FROM payments WHERE id=?",[payment.id]))[0].invoice_id,value,"USD",date,method.trim(),reference.trim(),notes.trim()||null])).lastInsertId;
   await L.audit("create","refund",id,payment.invoice_number+" "+usd(value)+" "+reference.trim());
   setCreating(false);setPaymentId("");setAmount("");setReference("");setNotes("");bump();note("Refund recorded. The original payment remains unchanged; the refund is a separate immutable record.");
  }catch(e){if(id)await x("DELETE FROM refunds WHERE id=?",[id]).catch(()=>{});throw e}
  finally{setBusy(false)}
 };
 return <><PageHeader title="Refunds">{canEdit&&<button className="btn" onClick={()=>setCreating(v=>!v)}>{creating?"Close":"＋ Record refund"}</button>}</PageHeader>
 <p className="mut">Refunds are recorded separately from original payments. They cannot exceed the remaining refundable amount and are synchronised as immutable financial records.</p>
 {creating&&canEdit&&<div className="card" style={{marginBottom:14}}><h2>Record refund</h2><label className="f">Original payment<select value={paymentId} onChange={e=>{setPaymentId(e.target.value);setAmount("")}}><option value="">Select payment…</option>{payments.filter(p=>Number(p.amount)-Number(p.refunded)>0.004).map(p=><option key={p.id} value={p.id}>{p.invoice_number} · {p.reference} · paid {usd(p.amount)} · refundable {usd(r2(Number(p.amount)-Number(p.refunded)))}</option>)}</select></label>
 {payment&&<p className="mut">Original payment {payment.reference}: {usd(payment.amount)} · Already refunded: {usd(payment.refunded)} · Available: {usd(available)}</p>}
 <div className="f2"><Field label="Refund amount (USD)" type="number" min="0.01" step="0.01" value={amount} onChange={setAmount}/><Field label="Refund date" type="date" value={date} onChange={setDate}/><label className="f">Refund method<select value={method} onChange={e=>setMethod(e.target.value)}>{["Bank transfer","Wise","Remitly","M-Pesa","Other"].map(v=><option key={v}>{v}</option>)}</select></label><Field label="Refund transaction reference" value={reference} onChange={setReference}/></div>
 <label className="f">Notes<textarea rows={3} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
 <div className="row" style={{marginTop:12}}><button className="btn" disabled={busy||!payment} onClick={()=>save().catch(note)}>{busy?"Saving…":"Save refund"}</button><button className="btn s" onClick={()=>setCreating(false)}>Cancel</button></div></div>}
 <div className="card"><table><thead><tr><th>Date</th><th>Invoice</th><th>Original payment</th><th>Refund reference</th><th>Method</th><th className="r">Amount (USD)</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{r.date}</td><td>{r.invoice_number}</td><td>{r.payment_reference}</td><td>{r.reference}</td><td>{r.method}</td><td className="r">{usd(r.amount)}</td></tr>)}</tbody></table>{!rows.length&&<p className="empty">No refunds recorded.</p>}</div></>;
}
