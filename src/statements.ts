/* Withholding tax certificates, writer earnings statements and payment schedules (V3.7). All amounts KES. Client names never appear. */
import {q,x,audit,me,allowed,nextNo,releaseNo} from "./lib";
import {registerReport} from "./acct";
import {previewPay,myWriter} from "./ops";
import {fromMinor} from "./money";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
const canSee=async(wid:number)=>{if(allowed("certificates.issue")||allowed("earnings.pay"))return true;const w=await myWriter();return !!w&&w.id===wid&&allowed("portal.writer")};

/* ----- withholding tax certificates ----- */
export async function certificateData(writerId:number,period:string){
 if(!(await canSee(writerId)))throw new Error("You cannot view this writer's certificate.");
 if(!/^\d{4}-\d{2}$/.test(period))throw new Error("Use the format YYYY-MM.");
 const w=(await q("SELECT id,full_name,kra_pin,wht_category,classification FROM writers WHERE id=?",[writerId]))[0];if(!w)throw new Error("Writer not found.");
 const rows=await q("SELECT e.id,o.number order_no,e.paid_at,e.pay_ref,e.gross_cents+e.bonus_cents gross,e.wht_cents wht FROM writer_earnings e JOIN orders o ON o.id=e.order_id WHERE e.writer_id=? AND e.status='Paid' AND e.payroll_slip_id IS NULL AND substr(e.paid_at,1,7)=? ORDER BY e.paid_at,e.id",[writerId,period]);
 const gross=rows.reduce((s:number,r:any)=>s+r.gross,0),wht=rows.reduce((s:number,r:any)=>s+r.wht,0);
 return {writer:w,period,rows,gross,wht,net:gross-wht,rate:gross?Math.round(wht/gross*10000)/100:0}}
export async function issueCertificate(writerId:number,period:string){must("certificates.issue");const d=await certificateData(writerId,period);
 if(!(d.wht>0))throw new Error("No tax was withheld from this writer in that month, so there is no certificate to issue.");
 if(!(d.writer.kra_pin||"").trim())throw new Error("Add the writer's KRA PIN on the writer's profile first: a certificate without a PIN cannot be used to claim the credit.");
 const ex=(await q("SELECT * FROM wht_certificates WHERE writer_id=? AND period=? AND status='Issued'",[writerId,period]))[0];
 if(ex){if(ex.wht_cents===d.wht&&ex.gross_cents===d.gross)return ex.id as number;throw new Error(`Certificate ${ex.number} was issued before more payments were made that month. Void it and issue a new one.`)}
 const no=await nextNo("WHTC","WHTC");try{const id=(await x("INSERT INTO wht_certificates(number,writer_id,period,payee_name,payee_pin,category,gross_cents,wht_cents,net_cents,snap,issued_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)",[no,writerId,period,d.writer.full_name,d.writer.kra_pin,d.writer.wht_category||"",d.gross,d.wht,d.net,JSON.stringify(d.rows),me().username])).lastInsertId;await audit("issue","wht certificate",id,`${no} ${d.writer.full_name} ${period}`);return id as number}catch(e){await releaseNo("WHTC",no);throw e}}
export async function voidCertificate(id:number,reason:string){must("certificates.issue");if(!(reason||"").trim())throw new Error("Please give a reason.");const c=(await q("SELECT * FROM wht_certificates WHERE id=?",[id]))[0];if(!c||c.status!=="Issued")throw new Error("Only issued certificates can be voided.");
 await x("UPDATE wht_certificates SET status='Void',void_reason=? WHERE id=?",[reason.trim(),id]);await audit("void","wht certificate",id,c.number,"Issued","Void")}
export const certificates=()=>q("SELECT * FROM wht_certificates ORDER BY id DESC");
/** Writers with tax withheld in a month, and whether a current certificate exists. */
export async function certificateCandidates(period:string){return q("SELECT w.id,w.full_name,w.kra_pin,SUM(e.wht_cents) wht,SUM(e.gross_cents+e.bonus_cents) gross,(SELECT number FROM wht_certificates c WHERE c.writer_id=w.id AND c.period=? AND c.status='Issued') cert FROM writer_earnings e JOIN writers w ON w.id=e.writer_id WHERE e.status='Paid' AND e.wht_cents>0 AND substr(e.paid_at,1,7)=? GROUP BY w.id ORDER BY w.full_name",[period,period])}

/* ----- earnings statements ----- */
export async function statementData(writerId:number,from:string,to:string){
 if(!(await canSee(writerId)))throw new Error("You cannot view this writer's statement.");if(!from||!to||to<from)throw new Error("Choose a valid period.");
 const w=(await q("SELECT id,full_name,kra_pin,phone,classification FROM writers WHERE id=?",[writerId]))[0];if(!w)throw new Error("Writer not found.");
 const rows=await q("SELECT e.id,o.number order_no,o.title,e.pages,e.rate_cents,e.gross_cents,e.bonus_cents,e.wht_cents,e.status,e.paid_at,e.pay_ref,e.payroll_slip_id,COALESCE(CASE WHEN e.status='Paid' THEN e.paid_at END,e.decided_at,e.created_at) dt FROM writer_earnings e JOIN orders o ON o.id=e.order_id WHERE e.writer_id=? AND substr(COALESCE(CASE WHEN e.status='Paid' THEN e.paid_at END,e.decided_at,e.created_at),1,10) BETWEEN ? AND ? ORDER BY dt,e.id",[writerId,from,to]);
 const g=(r:any)=>r.gross_cents+r.bonus_cents,sum=(f:(r:any)=>boolean,v:(r:any)=>number)=>rows.filter(f).reduce((s:number,r:any)=>s+v(r),0);
 return {writer:w,from,to,rows,earned:sum(r=>["Approved","Paid"].includes(r.status),g),paid:sum(r=>r.status==="Paid",g),withheld:sum(r=>r.status==="Paid",r=>r.wht_cents),
  netPaid:sum(r=>r.status==="Paid",r=>g(r)-r.wht_cents),approvedUnpaid:sum(r=>r.status==="Approved",g),pending:sum(r=>r.status==="Pending approval",g)}}

/* ----- payment schedule ----- */
export async function scheduleData(payDate:string){must("earnings.view");
 const approved=await q("SELECT e.*,o.number order_no,w.full_name,w.phone FROM writer_earnings e JOIN orders o ON o.id=e.order_id JOIN writers w ON w.id=e.writer_id WHERE e.status='Approved' AND e.payroll_slip_id IS NULL ORDER BY w.full_name,e.id");
 const by=new Map<number,any>();let cum:Record<number,{g:number;w:number}>={};
 for(const e of approved){const p=await previewPay(e.id,payDate),r=by.get(e.writer_id)||by.set(e.writer_id,{id:e.writer_id,name:e.full_name,phone:e.phone||"",n:0,gross:0,wht:0}).get(e.writer_id);r.n++;r.gross+=p.gross;r.wht+=p.wht}
 void cum;return [...by.values()]}
registerReport("Writer payment schedule",async o=>{const d=await scheduleData(o.to),rows=d.map((r:any)=>({Writer:r.name,Phone:r.phone,Orders:r.n,"Gross (KES)":fromMinor(r.gross),"Tax withheld (KES)":fromMinor(r.wht),"Net to pay (KES)":fromMinor(r.gross-r.wht)}));
 if(rows.length)rows.push({Writer:"TOTAL",Phone:"",Orders:d.reduce((s:number,r:any)=>s+r.n,0),"Gross (KES)":fromMinor(d.reduce((s:number,r:any)=>s+r.gross,0)),"Tax withheld (KES)":fromMinor(d.reduce((s:number,r:any)=>s+r.wht,0)),"Net to pay (KES)":fromMinor(d.reduce((s:number,r:any)=>s+r.gross-r.wht,0))});
 return {rows,ccy:undefined,note:`Approved writer earnings waiting to be paid, with the withholding tax that would apply if paid on ${o.to} (the "To" date). Salaried staff are paid through Payroll.`}});
