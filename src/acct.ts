import {q,x,xs,audit,me,allowed,nextNo,releaseNo} from "./lib";
import {today,addDays,methodKey} from "./calc";
import {lastDay} from "./payroll";
import {prepare,LineIn} from "./ledger";
export const TYPES=["Asset","Liability","Equity","Revenue","Cost of Sales","Expense"];
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
export const toMinor=(v:any)=>Math.round((+v||0)*100);
export const money=(c:number,ccy:string)=>(ccy==="USD"?"$":"KES ")+((c||0)/100).toLocaleString(ccy==="USD"?"en-US":"en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
export const closedThrough=async():Promise<string>=>(await q("SELECT value FROM business_settings WHERE key='books_closed_through'"))[0]?.value||"";
export const rateFor=async(date:string):Promise<number>=>(await q("SELECT kes_per_usd r FROM exchange_rates WHERE date<=? ORDER BY date DESC LIMIT 1",[date]))[0]?.r||0;
export async function addRate(date:string,rate:any,note:string){must("accounting.manage");if(!date||!(+rate>0))throw new Error("Enter a date and a rate above 0 (KES per 1 USD).");
 try{await x("INSERT INTO exchange_rates(date,kes_per_usd,note,created_by) VALUES(?,?,?,?)",[date,+rate,note||null,me().username])}catch(e:any){throw new Error(String(e?.message||e).includes("UNIQUE")?"A rate for that date already exists.":e)}
 await audit("add rate","exchange rate",date,`1 USD = ${rate} KES`)}
export async function addAccount(f:any){must("accounting.manage");if(!/^\d{4}$/.test(f.code||""))throw new Error("Account code must be 4 digits.");if(!(f.name||"").trim())throw new Error("Enter an account name.");if(!TYPES.includes(f.type))throw new Error("Choose a type.");
 try{await x("INSERT INTO accounts(code,name,type,ccy,is_cash,system) VALUES(?,?,?,?,?,0)",[f.code,f.name.trim(),f.type,f.ccy||null,f.is_cash?1:0])}catch(e:any){throw new Error(String(e?.message||e).includes("UNIQUE")?"That account code or name already exists.":e)}
 await audit("create","account",f.code,f.name)}
export async function toggleAccount(id:number){must("accounting.manage");const a=(await q("SELECT * FROM accounts WHERE id=?",[id]))[0];if(a.system)throw new Error("System accounts cannot be deactivated.");
 if(a.active&&(await balanceOf(a.code,"KES"))!==0)throw new Error("This account has a balance; clear it first.");await x("UPDATE accounts SET active=? WHERE id=?",[a.active?0:1,id]);await audit(a.active?"deactivate":"activate","account",a.code,a.name)}
/* ---------- posting engine ---------- */
export async function post(e:{date:string;memo:string;ccy:string;rate?:number;source:string;source_id?:string;lines:LineIn[]}){
 const ct=await closedThrough();if(ct&&e.date<=ct)throw new Error(`The books are closed through ${ct}.`);
 const rate=e.rate||await rateFor(e.date);if(!rate)throw new Error(`No exchange rate on or before ${e.date}. Add one under Accounting > Exchange rates.`);
 const ls=prepare(e.lines,rate,await q("SELECT id,code,ccy,active FROM accounts"));const no=await nextNo("JE","JE");let id:any;
 try{id=(await xs("INSERT INTO journal_entries(number,date,memo,ccy,rate,source,source_id,status,created_by) VALUES(?,?,?,?,?,?,?,'pending',?)",[no,e.date,e.memo,e.ccy,rate,e.source,e.source_id??null,me()?.id||null])).lastInsertId;
  for(const l of ls)await xs("INSERT INTO journal_lines(entry_id,account_id,debit_kes,credit_kes,orig_debit,orig_credit,ccy,memo) VALUES(?,?,?,?,?,?,?,?)",[id,l.account_id,l.bd,l.bc,l.od,l.oc,l.ccy,l.memo]);
  const c=(await q("SELECT SUM(debit_kes) d,SUM(credit_kes) c FROM journal_lines WHERE entry_id=?",[id]))[0];if(c.d!==c.c)throw new Error("Posting check failed.");
  await xs("UPDATE journal_entries SET status='posted' WHERE id=?",[id])}
 catch(er){if(id){await xs("DELETE FROM journal_lines WHERE entry_id=?",[id]);await xs("DELETE FROM journal_entries WHERE id=?",[id])}await releaseNo("JE",no);throw er}
 return {id:id as number,no}}
async function reverseCore(id:number,reason:string){
 const e=(await q("SELECT * FROM journal_entries WHERE id=?",[id]))[0];if(!e||e.status!=="posted")throw new Error("Only posted entries can be reversed.");if(e.reverses_id)throw new Error("A reversal cannot be reversed; post a correcting entry instead.");
 const ct=await closedThrough(),date=ct&&today()<=ct?addDays(ct,1):today(),ls=await q("SELECT * FROM journal_lines WHERE entry_id=?",[id]),no=await nextNo("JE","JE");let nid:any;
 try{nid=(await xs("INSERT INTO journal_entries(number,date,memo,ccy,rate,source,source_id,status,reverses_id,created_by) VALUES(?,?,?,?,?,'reversal',?,'pending',?,?)",[no,date,`Reversal of ${e.number}: ${reason}`,e.ccy,e.rate,String(id),id,me()?.id||null])).lastInsertId;
  for(const l of ls)await xs("INSERT INTO journal_lines(entry_id,account_id,debit_kes,credit_kes,orig_debit,orig_credit,ccy,memo) VALUES(?,?,?,?,?,?,?,?)",[nid,l.account_id,l.credit_kes,l.debit_kes,l.orig_credit,l.orig_debit,l.ccy,l.memo]);
  await xs("UPDATE journal_entries SET status='posted' WHERE id=?",[nid]);await xs("UPDATE journal_entries SET status='reversed' WHERE id=?",[id])}
 catch(er){if(nid){await xs("DELETE FROM journal_lines WHERE entry_id=?",[nid]);await xs("DELETE FROM journal_entries WHERE id=?",[nid])}await releaseNo("JE",no);throw er}
 await audit("reverse","journal entry",id,e.number,null,{reason})}
export async function reverseEntry(id:number,reason:string){must("accounting.post");if(!(reason||"").trim())throw new Error("Please give a reason.");await reverseCore(id,reason.trim())}
export async function postManual(f:{date:string;memo:string;ccy:string;lines:{a:string;dr:any;cr:any}[]}){must("accounting.post");
 if(!f.date)throw new Error("Enter the date.");if(!(f.memo||"").trim())throw new Error("Enter a description.");if(f.ccy!=="KES"&&f.ccy!=="USD")throw new Error("Choose the entry currency: KES or USD.");
 const accts=await q("SELECT code,ccy FROM accounts");
 const lines=f.lines.filter(l=>l.a&&(+l.dr||+l.cr)).map(l=>{const a=accts.find((z:any)=>z.code===l.a);if(!a)throw new Error(`Unknown account ${l.a}.`);return {a:l.a,dr:toMinor(l.dr),cr:toMinor(l.cr),ccy:(a.ccy||f.ccy) as string}});
 const mixed=new Set(lines.map(l=>l.ccy)).size>1,d=lines.reduce((s,l)=>s+l.dr,0),c=lines.reduce((s,l)=>s+l.cr,0);
 if(!mixed&&d!==c)throw new Error(`Debits (${money(d,lines[0]?.ccy||f.ccy)}) must equal credits (${money(c,lines[0]?.ccy||f.ccy)}).`);
 if(mixed){const rate=await rateFor(f.date);if(!rate)throw new Error(`No exchange rate on or before ${f.date}. Add one under Accounting > Exchange rates.`);
  const base=(l:any)=>l.ccy==="KES"?1:rate,dk=lines.reduce((s,l)=>s+Math.round(l.dr*base(l)),0),ck=lines.reduce((s,l)=>s+Math.round(l.cr*base(l)),0);
  if(Math.abs(dk-ck)>lines.length)throw new Error(`This entry mixes KES and USD accounts and does not balance at 1 USD = ${rate} KES (debits ${money(dk,"KES")}, credits ${money(ck,"KES")}).`)}
 const r=await post({date:f.date,memo:f.memo.trim(),ccy:f.ccy,source:"manual",lines});await audit("post","journal entry",r.id,r.no);return r}
export async function recordExpense(f:any){must("accounting.post");if(!(+f.amount>0))throw new Error("Enter an amount above 0.");if(!f.expense||!f.paid_from)throw new Error("Choose the expense category and the account it was paid from.");
 const a=toMinor(f.amount);return postManual({date:f.date,memo:f.memo||"Expense",ccy:f.ccy,lines:[{a:f.expense,dr:a/100,cr:0},{a:f.paid_from,dr:0,cr:a/100}]})}
export async function closeBooks(date:string){must("accounting.close");if(date>today())throw new Error("You cannot close a future date.");
 await xs("INSERT INTO business_settings(key,value) VALUES('books_closed_through',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[date]);await audit("close books","accounting",date,`Books closed through ${date||"(open)"}`)}
/** System entries (revaluation, year-end closing, depreciation) state exact KES and original amounts per line. */
export type RawLine={account_id:number;debit_kes:number;credit_kes:number;orig_debit:number;orig_credit:number;ccy:string;memo?:string};
export async function postRaw(e:{date:string;memo:string;ccy:string;rate:number;source:string;source_id:string;lines:RawLine[]}){
 const ct=await closedThrough();if(ct&&e.date<=ct)throw new Error(`The books are closed through ${ct}.`);
 const no=await nextNo("JE","JE");let id:any;
 try{id=(await xs("INSERT INTO journal_entries(number,date,memo,ccy,rate,source,source_id,status,created_by) VALUES(?,?,?,?,?,?,?,'pending',?)",[no,e.date,e.memo,e.ccy,e.rate,e.source,e.source_id,me()?.id||null])).lastInsertId;
  for(const l of e.lines)await xs("INSERT INTO journal_lines(entry_id,account_id,debit_kes,credit_kes,orig_debit,orig_credit,ccy,memo) VALUES(?,?,?,?,?,?,?,?)",[id,l.account_id,l.debit_kes,l.credit_kes,l.orig_debit,l.orig_credit,l.ccy,l.memo??null]);
  const c=(await q("SELECT SUM(debit_kes) d,SUM(credit_kes) c FROM journal_lines WHERE entry_id=?",[id]))[0];if(c.d!==c.c)throw new Error("Posting check failed: the entry does not balance.");
  await xs("UPDATE journal_entries SET status='posted' WHERE id=?",[id])}
 catch(er){if(id){await xs("DELETE FROM journal_lines WHERE entry_id=?",[id]);await xs("DELETE FROM journal_entries WHERE id=?",[id])}await releaseNo("JE",no);throw er}
 return {id:id as number,no}}
const acctId=async(code:string)=>{const a=(await q("SELECT id FROM accounts WHERE code=?",[code]))[0];if(!a)throw new Error(`Account ${code} is missing from the chart of accounts.`);return a.id as number};
/** How far USD-denominated balances (client receivables, the Wise USD account, USD payables) are from their value at the rate on a date. */
export async function fxGap(asOf:string){const rate=await rateFor(asOf);if(!rate)return {rate:0,items:[] as any[],total:0,net:0};
 const rows=await q("SELECT a.id,a.code,a.name,COALESCE(SUM(l.orig_debit-l.orig_credit),0) usd,COALESCE(SUM(l.debit_kes-l.credit_kes),0) kes FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id WHERE l.ccy='USD' AND a.type IN ('Asset','Liability') AND e.status IN ('posted','reversed') AND e.date<=? GROUP BY a.id",[asOf]);
 const items=rows.map((r:any)=>({...r,adj:Math.round(r.usd*rate)-r.kes})).filter((r:any)=>r.adj!==0);
 return {rate,items,total:items.reduce((s:number,r:any)=>s+Math.abs(r.adj),0),net:items.reduce((s:number,r:any)=>s+r.adj,0)}}
/** Restates every USD balance in the KES books at the rate on `asOf`; the difference is booked to 7000 Foreign exchange gain/(loss).
 *  Revaluation lines carry no USD amount, so USD figures are untouched: only the KES value moves. Safe to repeat. */
export async function fxRevalue(asOf:string,backdate=false){must("accounting.post");if(!asOf)throw new Error("Choose the date to revalue to.");if(asOf>today())throw new Error("You cannot revalue to a future date.");
 const g=await fxGap(asOf);if(!g.rate)throw new Error(`No exchange rate on or before ${asOf}. Add one under Accounting > Exchange rates.`);
 const last=(await q("SELECT MAX(date) d FROM journal_entries WHERE source='fx_reval' AND status='posted'"))[0].d;if(last&&asOf<last&&!backdate)throw new Error(`USD balances were already revalued on ${last}. Use that date or a later one.`);
 if(!g.items.length)return {posted:false,net:0,no:""};
 const fx=await acctId("7000"),lines:RawLine[]=g.items.map((i:any)=>({account_id:i.id,debit_kes:i.adj>0?i.adj:0,credit_kes:i.adj<0?-i.adj:0,orig_debit:0,orig_credit:0,ccy:"USD",memo:`Revalue ${i.code} at ${g.rate}`}));
 lines.push({account_id:fx,debit_kes:g.net<0?-g.net:0,credit_kes:g.net>0?g.net:0,orig_debit:0,orig_credit:0,ccy:"USD",memo:"Exchange difference"});
 const n=(await q("SELECT COUNT(*) n FROM journal_entries WHERE source='fx_reval' AND substr(source_id,1,10)=?",[asOf]))[0].n;
 const r=await postRaw({date:asOf,memo:`Revaluation of USD balances at 1 USD = ${g.rate} KES`,ccy:"KES",rate:g.rate,source:"fx_reval",source_id:n?`${asOf}#${n+1}`:asOf,lines});
 await audit("fx revaluation","accounting",r.no,`${asOf} net ${g.net/100} KES`);return {posted:true,net:g.net,no:r.no}}
/* ---------- automatic posting from other modules ---------- */
const NOT=(src:string,idx:string)=>`NOT EXISTS(SELECT 1 FROM journal_entries je WHERE je.source='${src}' AND je.source_id=CAST(${idx} AS TEXT) AND je.reverses_id IS NULL)`;
const c100=(v:number)=>Math.round(v*100);
export function refundLedgerAllocation(amountCents:number,originalOverpaymentCents:number,previousRefundsCents:number){const excessRefund=Math.min(amountCents,Math.max(0,originalOverpaymentCents-previousRefundsCents));return {excessRefund,receivableRefund:amountCents-excessRefund};}
async function collect(){const t:{label:string;fn:()=>Promise<any>}[]=[];
 for(const i of await q(`SELECT i.* FROM invoices i WHERE i.status='sent' AND ${NOT("invoice","i.id")}`))t.push({label:"Invoice "+i.number,fn:async()=>{const tot=c100(i.total);
  await post({date:i.issue_date,memo:`Invoice ${i.number}`,ccy:"USD",source:"invoice",source_id:String(i.id),lines:[{a:"1100",dr:tot,ccy:"USD"},{a:"4000",cr:tot,ccy:"USD"}]})}});
 for(const i of await q(`SELECT i.id,i.number,i.issue_date,SUM(l.orig_credit-l.orig_debit) uplift FROM invoices i JOIN journal_entries je ON je.source='invoice' AND je.source_id=CAST(i.id AS TEXT) AND je.reverses_id IS NULL AND je.status='posted' JOIN journal_lines l ON l.entry_id=je.id JOIN accounts a ON a.id=l.account_id AND a.code='2400' WHERE i.status='sent' AND NOT EXISTS(SELECT 1 FROM journal_entries x WHERE x.source='invoice_uplift_reclass' AND x.source_id=CAST(i.id AS TEXT) AND x.reverses_id IS NULL) GROUP BY i.id,i.number HAVING uplift>0`))t.push({label:"Reclassify invoice uplift "+i.number,fn:async()=>{const ct=await closedThrough(),date=ct&&i.issue_date<=ct?addDays(ct,1):i.issue_date,amount=Math.round(i.uplift);await post({date,memo:`Reclassify commercial price uplift on invoice ${i.number} from legacy tax clearing to revenue`,ccy:"USD",source:"invoice_uplift_reclass",source_id:String(i.id),lines:[{a:"2400",dr:amount,ccy:"USD"},{a:"4000",cr:amount,ccy:"USD"}]})}});
 for(const r of await q(`SELECT je.id eid,i.number FROM invoices i JOIN journal_entries je ON je.source='invoice' AND je.source_id=CAST(i.id AS TEXT) AND je.reverses_id IS NULL AND je.status='posted' WHERE i.status='cancelled'`))t.push({label:"Reverse invoice "+r.number,fn:()=>reverseCore(r.eid,"Invoice cancelled")});
 for(const p of await q(`SELECT p.*,i.number inv_no,i.total inv_total,(SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=p.invoice_id AND id<=p.id) cum,(SELECT COALESCE(SUM(amount),0) FROM write_offs WHERE invoice_id=p.invoice_id AND reversed_at IS NULL) wo FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE ${NOT("payment","p.id")}`))t.push({label:`Payment ${p.reference}`,fn:async()=>{
  const amt=c100(p.amount),ex=p.overpay?Math.max(0,Math.min(amt,c100(p.cum)-c100(p.inv_total-p.wo))):0,rem=methodKey(p.method)==="remitly",rate=await rateFor(p.date);if(!rate)throw new Error(`No exchange rate on or before ${p.date}.`);
  await post({date:p.date,memo:`Payment ${p.reference} for ${p.inv_no} (${p.method})`,ccy:"USD",rate,source:"payment",source_id:String(p.id),lines:[rem?{a:"1020",dr:Math.round(amt*rate),ccy:"KES"}:{a:"1010",dr:amt,ccy:"USD"},{a:"1100",cr:amt-ex,ccy:"USD"},...(ex>0?[{a:"2300",cr:ex,ccy:"USD"}]:[])]})}});
 for(const c of await q('SELECT c.* FROM credit_notes c WHERE c.status=\'issued\' AND NOT EXISTS(SELECT 1 FROM journal_entries je WHERE je.source=\'credit_note\' AND je.source_id=CAST(c.id AS TEXT) AND je.reverses_id IS NULL)'))t.push({label:'Credit note '+c.number,fn:()=>post({date:c.issue_date,memo:'Credit note '+c.number,ccy:'USD',source:'credit_note',source_id:String(c.id),lines:[{a:'4000',dr:c100(c.total),ccy:'USD'},{a:'1100',cr:c100(c.total),ccy:'USD'}]})});
 for(const r of await q('SELECT je.id eid,c.number FROM credit_notes c JOIN journal_entries je ON je.source=\'credit_note\' AND je.source_id=CAST(c.id AS TEXT) AND je.reverses_id IS NULL AND je.status=\'posted\' WHERE c.status=\'void\''))t.push({label:'Reverse credit note '+r.number,fn:()=>reverseCore(r.eid,'Credit note voided')});
 for(const r of await q('SELECT r.*,p.amount payment_amount,p.overpay,i.number inv_no,i.total inv_total,(SELECT COALESCE(SUM(amount),0) FROM payments WHERE invoice_id=p.invoice_id AND id<=p.id) cum,(SELECT COALESCE(SUM(amount),0) FROM write_offs WHERE invoice_id=p.invoice_id AND reversed_at IS NULL) wo,(SELECT COALESCE(SUM(amount),0) FROM refunds WHERE payment_id=p.id AND id<r.id) prior_refunds FROM refunds r JOIN payments p ON p.id=r.payment_id JOIN invoices i ON i.id=r.invoice_id WHERE NOT EXISTS(SELECT 1 FROM journal_entries je WHERE je.source=\'refund\' AND je.source_id=CAST(r.id AS TEXT) AND je.reverses_id IS NULL) ORDER BY r.id ASC'))t.push({label:'Refund '+r.reference,fn:async()=>{
  const amt=c100(r.amount),ex=r.overpay?Math.max(0,Math.min(c100(r.payment_amount),c100(r.cum)-c100(r.inv_total-r.wo))):0;
  const {excessRefund,receivableRefund}=refundLedgerAllocation(amt,ex,c100(r.prior_refunds||0));
  const rem=methodKey(r.method)==='remitly',rate=await rateFor(r.date);if(!rate)throw new Error('No exchange rate on or before '+r.date+'.');
  const lines:any[]=[];if(excessRefund>0)lines.push({a:'2300',dr:excessRefund,ccy:'USD'});if(receivableRefund>0)lines.push({a:'1100',dr:receivableRefund,ccy:'USD'});
  lines.push(rem?{a:'1020',cr:Math.round(amt*rate),ccy:'KES'}:{a:'1010',cr:amt,ccy:'USD'});
  await post({date:r.date,memo:'Refund '+r.reference+' for '+r.inv_no,ccy:'USD',rate,source:'refund',source_id:String(r.id),lines});
 }});
 for(const w of await q(`SELECT w.*,i.number inv_no FROM write_offs w JOIN invoices i ON i.id=w.invoice_id WHERE w.reversed_at IS NULL AND ${NOT("write_off","w.id")}`))t.push({label:"Write-off "+w.number,fn:()=>post({date:w.date,memo:`Write-off ${w.number} on ${w.inv_no}`,ccy:"USD",source:"write_off",source_id:String(w.id),lines:[{a:"6900",dr:c100(w.amount),ccy:"USD"},{a:"1100",cr:c100(w.amount),ccy:"USD"}]})});
 for(const r of await q(`SELECT je.id eid,w.number FROM write_offs w JOIN journal_entries je ON je.source='write_off' AND je.source_id=CAST(w.id AS TEXT) AND je.reverses_id IS NULL AND je.status='posted' WHERE w.reversed_at IS NOT NULL`))t.push({label:"Reverse write-off "+r.number,fn:()=>reverseCore(r.eid,"Write-off reversed")});
 for(const e of await q(`SELECT ee.*,o.number FROM writer_earnings ee JOIN orders o ON o.id=ee.order_id WHERE ee.status IN ('Approved','Paid') AND ${NOT("earning_accrual","ee.id")}`))t.push({label:"Writer earning "+e.number,fn:()=>post({date:(e.decided_at||today()).slice(0,10),memo:`Writer earnings for ${e.number}`,ccy:"KES",source:"earning_accrual",source_id:String(e.id),lines:[{a:"5000",dr:e.gross_cents+e.bonus_cents,ccy:"KES"},{a:"2100",cr:e.gross_cents+e.bonus_cents,ccy:"KES"}]})});
 for(const e of await q(`SELECT ee.*,o.number FROM writer_earnings ee JOIN orders o ON o.id=ee.order_id WHERE ee.status='Paid' AND ee.payroll_slip_id IS NULL AND ${NOT("earning_payment","ee.id")}`))t.push({label:"Writer payment "+e.number,fn:()=>post({date:(e.paid_at||today()).slice(0,10),memo:`Paid writer for ${e.number} (ref ${e.pay_ref})`,ccy:"KES",source:"earning_payment",source_id:String(e.id),lines:[{a:"2100",dr:e.gross_cents+e.bonus_cents,ccy:"KES"},{a:"1020",cr:e.gross_cents+e.bonus_cents-e.wht_cents,ccy:"KES"},...(e.wht_cents>0?[{a:"2270",cr:e.wht_cents,ccy:"KES"}]:[])]})});
 for(const d of await q(`SELECT d.*,u.full_name owner_name FROM owner_distributions d JOIN users u ON u.id=d.owner_user_id WHERE ${NOT("owner_distribution","d.id")}`))t.push({label:"Owner dividend "+d.id,fn:()=>post({date:d.date,memo:`Owner dividend paid to ${d.owner_name} (ref ${d.reference})`,ccy:d.ccy,source:"owner_distribution",source_id:String(d.id),lines:[{a:"3210",dr:d.gross_cents,ccy:d.ccy},{a:d.paid_from,cr:d.net_cents,ccy:d.ccy},...(d.wht_cents>0?[{a:"2280",cr:d.wht_cents,ccy:d.ccy}]:[])]})});
 for(const x2 of await q(`SELECT x.* FROM expenses x WHERE x.status IN ('Approved','Paid') AND ${NOT("expense_accrual","x.id")}`))t.push({label:"Expense "+x2.number,fn:()=>post({date:x2.date,memo:`Expense ${x2.number}: ${x2.description}`,ccy:x2.ccy,source:"expense_accrual",source_id:String(x2.id),lines:[{a:x2.category,dr:x2.amount_cents,ccy:x2.ccy},{a:"2000",cr:x2.amount_cents,ccy:x2.ccy}]})});
 for(const x2 of await q(`SELECT x.* FROM expenses x WHERE x.status='Paid' AND ${NOT("expense_payment","x.id")}`))t.push({label:"Expense payment "+x2.number,fn:()=>post({date:x2.paid_at,memo:`Paid ${x2.number} (ref ${x2.pay_ref})`,ccy:x2.ccy,source:"expense_payment",source_id:String(x2.id),lines:[{a:"2000",dr:x2.amount_cents,ccy:x2.ccy},{a:x2.paid_from,cr:x2.amount_cents,ccy:x2.ccy}]})});
 for(const r of await q(`SELECT je.id eid,x.number FROM expenses x JOIN journal_entries je ON je.source='expense_accrual' AND je.source_id=CAST(x.id AS TEXT) AND je.reverses_id IS NULL AND je.status='posted' WHERE x.status='Cancelled'`))t.push({label:"Reverse expense "+r.number,fn:()=>reverseCore(r.eid,"Expense cancelled")});
 for(const r of await q(`SELECT w.period,w.remitted_at,w.ref,(SELECT COALESCE(SUM(wht_cents),0) FROM writer_earnings WHERE status='Paid' AND substr(paid_at,1,7)=w.period AND substr(paid_at,1,10)<=substr(w.remitted_at,1,10)) amt FROM wht_remit w WHERE ${NOT("wht_remit","w.period")} AND EXISTS(SELECT 1 FROM writer_earnings e WHERE e.status='Paid' AND e.wht_cents>0 AND substr(e.paid_at,1,7)=w.period AND substr(e.paid_at,1,10)<=substr(w.remitted_at,1,10))`))t.push({label:"Legacy withholding tax remittance "+r.period,fn:()=>post({date:r.remitted_at,memo:`Legacy withholding tax remitted for ${r.period} (ref ${r.ref})`,ccy:"KES",source:"wht_remit",source_id:r.period,lines:[{a:"2270",dr:r.amt,ccy:"KES"},{a:"1020",cr:r.amt,ccy:"KES"}]})});
  for(const r of await q(`SELECT i.due_date,i.remitted_at,i.reference,SUM(e.wht_cents) amt FROM wht_remittance_items i JOIN writer_earnings e ON e.id=i.earning_id WHERE i.remitted_at IS NOT NULL AND e.status='Paid' AND e.wht_cents>0 AND NOT EXISTS(SELECT 1 FROM wht_remit w WHERE w.period=substr(e.paid_at,1,7) AND substr(e.paid_at,1,10)<=substr(w.remitted_at,1,10)) AND ${NOT("wht_remittance_items","(i.due_date||'|'||i.remitted_at||'|'||i.reference)")} GROUP BY i.due_date,i.remitted_at,i.reference`))t.push({label:"Withholding tax remittance due "+r.due_date,fn:()=>post({date:r.remitted_at,memo:`Withholding tax remitted for deadline ${r.due_date} (ref ${r.reference})`,ccy:"KES",source:"wht_remittance_items",source_id:`${r.due_date}|${r.remitted_at}|${r.reference}`,lines:[{a:"2270",dr:r.amt,ccy:"KES"},{a:"1020",cr:r.amt,ccy:"KES"}]})});
  const cash=(await q("SELECT value FROM business_settings WHERE key='payroll_cash_account'"))[0]?.value||"1020";
 const K=(a:string,dr:number,cr:number)=>({a,dr:dr||undefined,cr:cr||undefined,ccy:"KES"});const only=(l:any[])=>l.filter(z=>z.dr||z.cr);
 for(const r of await q(`SELECT r.* FROM payroll_runs r WHERE r.status IN ('Approved','Paid') AND ${NOT("payroll_accrual","r.id")}`))t.push({label:"Payroll "+r.period,fn:async()=>{
  const s=(await q("SELECT COALESCE(SUM(gross_cents),0) g,COALESCE(SUM(piece_cents),0) pc,COALESCE(SUM(nssf_cents),0) n,COALESCE(SUM(nssf_er_cents),0) ne,COALESCE(SUM(shif_cents),0) sh,COALESCE(SUM(ahl_cents),0) a,COALESCE(SUM(ahl_er_cents),0) ae,COALESCE(SUM(nita_cents),0) ni,COALESCE(SUM(paye_cents),0) p,COALESCE(SUM(other_ded_cents),0) o,COALESCE(SUM(net_cents),0) net FROM payslips WHERE run_id=?",[r.id]))[0];
  await post({date:lastDay(r.period),memo:`Payroll for ${r.period}`,ccy:"KES",source:"payroll_accrual",source_id:String(r.id),lines:only([K("6000",s.g-s.pc,0),K("2100",s.pc,0),K("6010",s.ne+s.ae+s.ni,0),K("2210",0,s.net),K("2220",0,s.p),K("2230",0,s.n+s.ne),K("2240",0,s.sh),K("2250",0,s.a+s.ae),K("2260",0,s.ni),K("1600",0,s.o)])})}});
 for(const s of await q(`SELECT s.*,e.full_name,r.period FROM payslips s JOIN payroll_runs r ON r.id=s.run_id JOIN employees e ON e.id=s.employee_id WHERE s.status='Paid' AND s.net_cents>0 AND ${NOT("payroll_payment","s.id")}`))t.push({label:`Salary ${s.full_name} ${s.period}`,fn:()=>post({date:s.paid_at,memo:`Salary paid: ${s.full_name} ${s.period} (ref ${s.pay_ref})`,ccy:"KES",source:"payroll_payment",source_id:String(s.id),lines:[K("2210",s.net_cents,0),K(cash,0,s.net_cents)]})});
 for(const r of await q(`SELECT r.*,COALESCE(SUM(s.paye_cents),0) p,COALESCE(SUM(s.nssf_cents+s.nssf_er_cents),0) n,COALESCE(SUM(s.shif_cents),0) sh,COALESCE(SUM(s.ahl_cents+s.ahl_er_cents),0) a,COALESCE(SUM(s.nita_cents),0) ni FROM payroll_runs r JOIN payslips s ON s.run_id=r.id WHERE r.remitted_at IS NOT NULL AND ${NOT("payroll_remit","r.id")} GROUP BY r.id`))t.push({label:"Statutory remittance "+r.period,fn:()=>post({date:r.remitted_at,memo:`Statutory remittance for ${r.period} (ref ${r.remit_ref})`,ccy:"KES",source:"payroll_remit",source_id:String(r.id),lines:only([K("2220",r.p,0),K("2230",r.n,0),K("2240",r.sh,0),K("2250",r.a,0),K("2260",r.ni,0),K(cash,0,r.p+r.n+r.sh+r.a+r.ni)])})});
 return t}
export const pendingList=async()=>(await collect()).map(t=>t.label);
let running=false;
export async function syncPosting(){const res={posted:0,errors:[] as string[]};if(running||!me())return res;running=true;
 try{for(const t of await collect()){try{await t.fn();res.posted++}catch(e:any){res.errors.push(`${t.label}: ${e?.message||e}`)}}}finally{running=false}return res}
/* ---------- reports (all from the ledger) ---------- */
const LSF=(noClose:boolean)=>"(SELECT l.id lid,l.account_id,l.ccy,l.debit_kes,l.credit_kes,l.orig_debit,l.orig_credit,e.rate,e.date,e.source,e.number,e.memo,e.id eid FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.status IN ('posted','reversed') AND e.date BETWEEN ? AND ?"+(noClose?" AND e.source<>'year_end_close'":"")+")";
const LS=LSF(false);
const val=(c:string,s:string)=>c==="KES"?`l.${s}_kes`:`(CASE WHEN l.ccy='USD' THEN l.orig_${s} ELSE CAST(ROUND(l.${s}_kes*1.0/l.rate) AS INTEGER) END)`;
export const byAccount=(ccy:string,from:string,to:string,noClose=false)=>q(`SELECT a.id,a.code,a.name,a.type,a.is_cash,COALESCE(SUM(${val(ccy,"debit")}),0) dr,COALESCE(SUM(${val(ccy,"credit")}),0) cr FROM accounts a LEFT JOIN ${LSF(noClose)} l ON l.account_id=a.id GROUP BY a.id ORDER BY a.code`,[from,to]);
export async function balanceOf(code:string,ccy:string){const a=(await byAccount(ccy,"0000-01-01","9999-12-31")).find((r:any)=>r.code===code);if(!a)return 0;return a.type==="Asset"||a.type==="Expense"||a.type==="Cost of Sales"?a.dr-a.cr:a.cr-a.dr}
export async function netProfit(ccy:string,from="0000-01-01",to="9999-12-31",noClose=true){const r=await byAccount(ccy,from,to,noClose);return r.reduce((s:number,a:any)=>s+(["Revenue","Cost of Sales","Expense"].includes(a.type)?a.cr-a.dr:0),0)}
/** Pre-tax accounting profit proxy. The tax expense itself is excluded to avoid taxing the provision. */
export async function corporationTaxEstimate(year:number){
 if(!Number.isInteger(year)||year<2000||year>2100)throw new Error("Choose a valid tax year.");
 const rows=await byAccount("KES",`${year}-01-01`,`${year}-12-31`,true);
 const profit=rows.reduce((s:number,a:any)=>s+(["Revenue","Cost of Sales","Expense"].includes(a.type)&&a.code!=="6700"?a.cr-a.dr:0),0);
 return {profit,tax:Math.max(0,Math.round(profit*0.30))};
}
/** Books a 30% corporation-tax provision on the year's pre-tax accounting profit. Tax adjustments and credits must be reviewed separately before filing. */
export async function provisionCorporationTax(year:number){
 must("accounting.post");const estimate=await corporationTaxEstimate(year),{profit,tax}=estimate;
 if(`${year}-12-31`>today())throw new Error("Post the annual corporation-tax provision after the tax year has ended.");
 const key=String(year),existing=(await q("SELECT id,number FROM journal_entries WHERE source='corp_tax_provision' AND source_id=? AND status IN('posted','pending')",[key]))[0];
 if(existing)throw new Error(`A corporation-tax provision already exists for ${year} (${existing.number}). Reverse it before posting a replacement.`);
 if(!tax)return {profit,tax:0,posted:false};
 const ct=await closedThrough(),periodEnd=`${year}-12-31`;if(ct&&periodEnd<=ct)throw new Error(`Books are closed through ${ct}. Reopen the year or post an approved prior-period adjustment before recording the corporation-tax provision.`);
 const r=await post({date:periodEnd,memo:`Estimated corporation tax provision for ${year} (30% of pre-tax accounting profit; subject to tax adjustments)`,ccy:"KES",source:"corp_tax_provision",source_id:key,lines:[{a:"6700",dr:tax/100,ccy:"KES"},{a:"2290",cr:tax/100,ccy:"KES"}]});
 await audit("corporation tax provision","accounting",r.no,`${year}: profit KES ${profit/100}, provision KES ${tax/100}`);
 return {profit,tax,posted:true,no:r.no};
}
export const cashBalances=()=>q("SELECT a.code,a.name,a.ccy,COALESCE(SUM(l.orig_debit-l.orig_credit),0) bal FROM accounts a LEFT JOIN (SELECT l.* FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.status IN ('posted','reversed')) l ON l.account_id=a.id WHERE a.is_cash=1 AND a.active=1 GROUP BY a.id ORDER BY a.code");
export const REPORTS:string[]=["Trial balance","Profit & Loss","Balance sheet","Cash flow","General ledger","Budget vs actual"];
export type ReportOpts={from:string;to:string;ccy:string;account?:string;year?:number};
export type ReportOut={rows:any[];note:string;ccy?:string};
/** Other modules (suppliers, assets, comparative statements) add their reports here, so every report goes through the same screen, PDF and Excel export. */
const EXTRA:Record<string,(o:ReportOpts)=>Promise<ReportOut>>={};
export function registerReport(name:string,fn:(o:ReportOpts)=>Promise<ReportOut>){EXTRA[name]=fn;if(!REPORTS.includes(name))REPORTS.push(name)}
/** Balance-type statements in USD: the KES balances translated at ONE rate (the rate on the statement date), so assets, liabilities and equity still balance. Rounding residue goes to the largest line. */
export async function balancesAt(C:string,to:string){
 const kes=await byAccount("KES","0000-01-01",to);if(C==="KES")return {rows:kes,rate:1};
 const rate=await rateFor(to);if(!rate&&kes.every((a:any)=>a.dr===a.cr))return {rows:kes,rate:0};if(!rate)throw new Error(`No exchange rate on or before ${to}. Add one under Exchange rates.`);
 const rows=kes.map((a:any)=>({...a,net:a.dr-a.cr}));const conv=rows.map((a:any)=>Math.round(a.net/rate));const resid=-conv.reduce((x:number,y:number)=>x+y,0);
 if(resid){let k=0;conv.forEach((v:number,i:number)=>{if(Math.abs(v)>Math.abs(conv[k]))k=i});conv[k]+=resid}
 return {rows:rows.map((a:any,i:number)=>({...a,dr:conv[i]>0?conv[i]:0,cr:conv[i]<0?-conv[i]:0})),rate}}
const FXTOL=100; // KES 1.00
export async function report(kind:string,o:ReportOpts):Promise<ReportOut>{const m=(c:number)=>c/100,C=o.ccy;let rows:any[]=[],note=`Amounts in ${C}. Income statement and cash figures in USD use each entry's own exchange rate.`;
 if(EXTRA[kind])return EXTRA[kind](o);
 if(kind==="Trial balance"){const bt=await balancesAt(C,o.to),r=bt.rows;if(C==="USD")note=`Amounts in USD: KES balances translated at 1 USD = ${bt.rate} KES (rate on ${o.to}).`;let td=0,tc=0;for(const a of r){const n=a.dr-a.cr;if(!n&&!a.dr)continue;const d=n>0?n:0,c=n<0?-n:0;td+=d;tc+=c;rows.push({Code:a.code,Account:a.name,Type:a.type,Debit:m(d),Credit:m(c)})}rows.push({Code:"",Account:"TOTAL",Type:"",Debit:m(td),Credit:m(tc)});note+=Math.abs(td-tc)<=2?" Books balance.":" WARNING: the trial balance does not balance.";}
 else if(kind==="Profit & Loss"){const r=await byAccount(C,o.from,o.to,true);const sec=(t:string,sign:number)=>{const l=r.filter((a:any)=>a.type===t&&(a.dr||a.cr));l.forEach((a:any)=>rows.push({Section:t,Account:`${a.code} ${a.name}`,Amount:m(sign*(a.dr-a.cr))}));return l.reduce((s:number,a:any)=>s+sign*(a.dr-a.cr),0)};
  const rev=sec("Revenue",-1),cos=sec("Cost of Sales",1);rows.push({Section:"",Account:"GROSS PROFIT",Amount:m(rev-cos)});const ex=sec("Expense",1);rows.push({Section:"",Account:"NET PROFIT",Amount:m(rev-cos-ex)})}
 else if(kind==="Balance sheet"){const bt=await balancesAt(C,o.to),r=bt.rows;if(C==="USD")note=`Amounts in USD: KES balances translated at 1 USD = ${bt.rate} KES (rate on ${o.to}).`;const sec=(t:string,sign:number)=>{const l=r.filter((a:any)=>a.type===t&&(a.dr||a.cr));l.forEach((a:any)=>rows.push({Section:t,Account:`${a.code} ${a.name}`,Amount:m(sign*(a.dr-a.cr))}));const s=l.reduce((z:number,a:any)=>z+sign*(a.dr-a.cr),0);rows.push({Section:"",Account:`Total ${({Asset:"assets",Liability:"liabilities",Equity:"equity"} as any)[t]}`,Amount:m(s)});return s};
  const A=sec("Asset",1),L=sec("Liability",-1),E=sec("Equity",-1),np=r.reduce((z:number,a:any)=>z+(["Revenue","Cost of Sales","Expense"].includes(a.type)?a.cr-a.dr:0),0);rows.push({Section:"Equity",Account:"Profit not yet closed to retained earnings",Amount:m(np)});rows.push({Section:"",Account:"TOTAL LIABILITIES + EQUITY",Amount:m(L+E+np)});note+=Math.abs(A-(L+E+np))<=r.length?" Assets equal liabilities plus equity.":" WARNING: the balance sheet does not balance.";const gap=await fxGap(o.to);if(gap.total>FXTOL)note+=` WARNING: USD balances are carried at older exchange rates (difference KES ${(gap.total/100).toLocaleString("en-US",{minimumFractionDigits:2})}). Use Accounting > Overview > Revalue USD balances.`}
 else if(kind==="Cash flow"){const op=(await byAccount(C,"0000-01-01",addDays(o.from,-1))).filter((a:any)=>a.is_cash).reduce((s:number,a:any)=>s+a.dr-a.cr,0);
  const fl=await q(`SELECT l.source,COALESCE(SUM(${val(C,"debit")}-${val(C,"credit")}),0) net FROM accounts a JOIN ${LS} l ON l.account_id=a.id WHERE a.is_cash=1 GROUP BY l.source ORDER BY 1`,[o.from,o.to]);
  const lab:any={payment:"Client payments received",refund:"Client refunds",earning_payment:"Writer payments",owner_distribution:"Owner dividends",manual:"Manual entries and expenses",reversal:"Reversals"};rows.push({Item:"Opening cash and bank",Amount:m(op)});let n=0;for(const f of fl){n+=f.net;rows.push({Item:lab[f.source]||f.source,Amount:m(f.net)})}rows.push({Item:"Net change",Amount:m(n)},{Item:"Closing cash and bank",Amount:m(op+n)})}
 else if(kind==="Budget vs actual"){const y=o.to.slice(0,4);if(o.from.slice(0,4)!==y)throw new Error("Budget vs actual covers one calendar year at a time.");
  const bud:any=Object.fromEntries((await q("SELECT account_code c,SUM(amount_cents) a FROM budgets WHERE year=? AND month BETWEEN ? AND ? GROUP BY 1",[+y,+o.from.slice(5,7),+o.to.slice(5,7)])).map((r:any)=>[r.c,r.a]));
  const act=await byAccount("KES",o.from,o.to,true);note="Amounts in KES (the base currency). Variance is favourable when positive: revenue above budget, costs below budget.";const tot={rev:[0,0],cost:[0,0]};
  for(const t of ["Revenue","Cost of Sales","Expense"])for(const a of act.filter((z:any)=>z.type===t)){const ac=t==="Revenue"?a.cr-a.dr:a.dr-a.cr,bu=bud[a.code]||0;if(!ac&&!bu)continue;rows.push({Section:t,Account:`${a.code} ${a.name}`,Budget:m(bu),Actual:m(ac),Variance:m(t==="Revenue"?ac-bu:bu-ac),"% of budget":bu?Math.round(ac/bu*1000)/10:0});const k=t==="Revenue"?tot.rev:tot.cost;k[0]+=bu;k[1]+=ac}
  rows.push({Section:"",Account:"NET PROFIT",Budget:m(tot.rev[0]-tot.cost[0]),Actual:m(tot.rev[1]-tot.cost[1]),Variance:m(tot.rev[1]-tot.cost[1]-(tot.rev[0]-tot.cost[0])),"% of budget":0})}
 else{const a=(await q("SELECT * FROM accounts WHERE code=?",[o.account||""]))[0];if(!a)throw new Error("Choose an account.");const sg=a.type==="Asset"||a.type==="Expense"||a.type==="Cost of Sales"?1:-1;let run=0;
  for(const l of await q(`SELECT l.date,l.number,l.memo,${val(C,"debit")} dr,${val(C,"credit")} cr FROM ${LS} l WHERE l.account_id=? ORDER BY l.date,l.lid`,[o.from,o.to,a.id])){run+=sg*(l.dr-l.cr);rows.push({Date:l.date,Entry:l.number,Description:l.memo,Debit:m(l.dr),Credit:m(l.cr),Balance:m(run)})}}
 return {rows,note,ccy:["Budget vs actual"].includes(kind)?"KES":C}}

export async function saveBudget(year:number,annual:Record<string,any>){must("accounting.manage");if(!(year>=2000&&year<=2100))throw new Error("Enter a valid year.");
 const accts=await q("SELECT code,type FROM accounts WHERE type IN ('Revenue','Cost of Sales','Expense')");
 for(const [code,v] of Object.entries(annual)){if(!accts.find((z:any)=>z.code===code))throw new Error(`Account ${code} cannot be budgeted.`);const cents=toMinor(v);if(cents<0)throw new Error("Budgets cannot be negative.");
  const before=(await q("SELECT COALESCE(SUM(amount_cents),0) a FROM budgets WHERE year=? AND account_code=?",[year,code]))[0].a;if(before===cents)continue;
  await x("DELETE FROM budgets WHERE year=? AND account_code=?",[year,code]);const base=Math.floor(cents/12);if(cents>0)for(let mo=1;mo<=12;mo++)await x("INSERT INTO budgets(year,account_code,month,amount_cents) VALUES(?,?,?,?)",[year,code,mo,base+(mo===12?cents-base*12:0)]);
  await audit("budget","account",code,String(year),before,cents)}}
export async function monthlySeries(ccy:string,year:number){const rows=await q(`SELECT substr(l.date,1,7) m,a.type t,COALESCE(SUM(${val(ccy,"debit")}),0) dr,COALESCE(SUM(${val(ccy,"credit")}),0) cr FROM accounts a JOIN ${LSF(true)} l ON l.account_id=a.id WHERE a.type IN ('Revenue','Cost of Sales','Expense') GROUP BY 1,2`,[`${year}-01-01`,`${year}-12-31`]);
 return Array.from({length:12},(_,i)=>{const k=`${year}-${String(i+1).padStart(2,"0")}`,g=(ts:string[])=>rows.filter((r:any)=>r.m===k&&ts.includes(r.t));return {label:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][i],a:g(["Revenue"]).reduce((s:number,r:any)=>s+r.cr-r.dr,0)/100,b:g(["Cost of Sales","Expense"]).reduce((s:number,r:any)=>s+r.dr-r.cr,0)/100}})}
/** Biggest costs. `value` is only for bar lengths (in `ccy`). `amount`/`nccy` is the figure to DISPLAY: an account kept in USD (e.g. 6900 Bad debts) shows the real USD amount, a KES account shows KES. */
export async function expenseMix(ccy:string,from:string,to:string){
 const [k,u,accts]=await Promise.all([byAccount("KES",from,to,true),byAccount("USD",from,to,true),q("SELECT code,ccy FROM accounts")]);
 const cc:Record<string,string|null>=Object.fromEntries(accts.map((a:any)=>[a.code,a.ccy]));
 return k.filter((a:any)=>["Cost of Sales","Expense"].includes(a.type)&&a.dr-a.cr>0).map((a:any)=>{const us=u.find((z:any)=>z.id===a.id),nccy=cc[a.code]==="USD"?"USD":"KES",pick=ccy==="USD"?us:a;
  return {label:`${a.code} ${a.name}`,value:(pick.dr-pick.cr)/100,nccy,amount:nccy==="USD"?us.dr-us.cr:a.dr-a.cr}}).sort((p:any,q2:any)=>q2.value-p.value).slice(0,6)}
