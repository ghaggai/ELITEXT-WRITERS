/* Supplier master list, supplier bills with due dates, aging and payables reports (V3.7).
   A supplier bill IS an expense linked to a supplier: it follows the same approval, posting and payment flow as every expense,
   so there is one payables ledger (account 2000). A supplier has ONE billing currency; its bills must use it. */
import {q,x,audit,me,allowed} from "./lib";
import {today,addDays} from "./calc";
import {registerReport,rateFor} from "./acct";
import {fromMinor} from "./money";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};

export async function saveSupplier(f:any,id?:number){must("suppliers.edit");const name=(f.name||"").trim();if(!name)throw new Error("Enter the supplier's name.");
 if(f.ccy!=="KES"&&f.ccy!=="USD")throw new Error("Choose the supplier's billing currency: KES or USD.");const terms=Math.round(+f.terms_days||0);if(terms<0||terms>365)throw new Error("Payment terms must be between 0 and 365 days.");
 const v=[name,f.contact||null,f.email||null,f.phone||null,f.kra_pin||null,f.ccy,terms,f.notes||null];
 if(id){const old=(await q("SELECT * FROM suppliers WHERE id=?",[id]))[0];if(!old)throw new Error("Supplier not found.");
  if(old.ccy!==f.ccy&&(await q("SELECT 1 FROM expenses WHERE supplier_id=? AND status NOT IN ('Cancelled','Rejected')",[id])).length)throw new Error("This supplier already has bills in "+old.ccy+", so its currency cannot change. Add a new supplier for the other currency.");
  try{await x("UPDATE suppliers SET name=?,contact=?,email=?,phone=?,kra_pin=?,ccy=?,terms_days=?,notes=? WHERE id=?",[...v,id])}catch(e:any){throw new Error(String(e?.message||e).includes("UNIQUE")?"A supplier with that name already exists.":e)}
  await audit("update","supplier",id,name,{ccy:old.ccy,terms:old.terms_days},{ccy:f.ccy,terms});return id}
 try{const r=await x("INSERT INTO suppliers(name,contact,email,phone,kra_pin,ccy,terms_days,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?)",[...v,me().username]);await audit("create","supplier",r.lastInsertId,name);return r.lastInsertId as number}
 catch(e:any){throw new Error(String(e?.message||e).includes("UNIQUE")?"A supplier with that name already exists.":e)}}
export async function toggleSupplier(id:number){must("suppliers.edit");const s=(await q("SELECT * FROM suppliers WHERE id=?",[id]))[0];if(!s)return;await x("UPDATE suppliers SET active=? WHERE id=?",[s.active?0:1,id]);await audit(s.active?"deactivate":"activate","supplier",id,s.name)}
/** Checks a bill against its supplier and fills the due date from the supplier's terms when none is given. */
export async function checkBill(supplierId:any,ccy:string,billDate:string,dueDate?:string|null){
 if(!supplierId)return {supplier:null as any,due:dueDate||null};
 const s=(await q("SELECT * FROM suppliers WHERE id=?",[+supplierId]))[0];if(!s)throw new Error("Choose a supplier from the list.");if(!s.active)throw new Error(`${s.name} is deactivated.`);
 if(s.ccy!==ccy)throw new Error(`${s.name} is billed in ${s.ccy}. Enter this bill in ${s.ccy}, or use a different supplier.`);
 return {supplier:s,due:dueDate||addDays(billDate,s.terms_days)}}

/** Resolves the supplier for a bill or recurring expense. Picks from the list; a typed name that matches an existing supplier is accepted, and a new name creates a supplier (for people who may add suppliers). */
export async function resolveSupplier(f:any,ccy:string):Promise<number|null>{
 if(f.supplier_id)return +f.supplier_id;const name=(f.supplier||"").trim();if(!name)return null;
 const hit=(await q("SELECT id FROM suppliers WHERE name=?",[name]))[0];if(hit)return hit.id;
 if(!allowed("suppliers.edit"))throw new Error(`"${name}" is not in the supplier list. Choose a supplier from the list, or ask someone who can add suppliers.`);
 return saveSupplier({name,ccy,terms_days:30})}
export const BUCKETS=["Not yet due","1-30 days","31-60 days","61-90 days","Over 90 days"];
export const bucketOf=(due:string,asOf:string)=>{const d=Math.round((Date.parse(asOf)-Date.parse(due))/86400000);return d<=0?0:d<=30?1:d<=60?2:d<=90?3:4};
/** Approved, unpaid bills (the ones in accounts payable), grouped per supplier and per currency. Currencies are never added together. */
export async function agingData(asOf:string){
 const bills=await q("SELECT e.*,COALESCE(s.name,e.supplier,'(no supplier)') sname,s.code scode FROM expenses e LEFT JOIN suppliers s ON s.id=e.supplier_id WHERE e.status='Approved' AND e.date<=? ORDER BY sname,COALESCE(e.due_date,e.date)",[asOf]);
 const by=new Map<string,any>();
 for(const b of bills){const due=b.due_date||b.date,k=b.sname+"|"+b.ccy;let r=by.get(k);if(!r){r={supplier:b.sname,code:b.scode||"",ccy:b.ccy,b:[0,0,0,0,0],total:0,n:0};by.set(k,r)}
  r.b[bucketOf(due,asOf)]+=b.amount_cents;r.total+=b.amount_cents;r.n++}
 return {bills,rows:[...by.values()].sort((a,b)=>a.ccy.localeCompare(b.ccy)||a.supplier.localeCompare(b.supplier))}}

registerReport("Supplier aging",async o=>{const asOf=o.to,{rows:ag}=await agingData(asOf),out:any[]=[];
 for(const c of ["KES","USD"] as const){const rs=ag.filter((r:any)=>r.ccy===c);if(!rs.length)continue;
  const tot=[0,0,0,0,0];let all=0;
  for(const r of rs){out.push({Currency:c,Supplier:r.supplier,Bills:r.n,...Object.fromEntries(BUCKETS.map((b,i)=>[`${b} (${c})`,fromMinor(r.b[i])])),[`Total (${c})`]:fromMinor(r.total)});r.b.forEach((v:number,i:number)=>tot[i]+=v);all+=r.total}
  out.push({Currency:c,Supplier:`TOTAL ${c}`,Bills:rs.reduce((s:number,r:any)=>s+r.n,0),...Object.fromEntries(BUCKETS.map((b,i)=>[`${b} (${c})`,fromMinor(tot[i])])),[`Total (${c})`]:fromMinor(all)})}
 // keep one header set: fill the other currency's columns with blanks so KES and USD never share a column
 const keys=new Set<string>();out.forEach(r=>Object.keys(r).forEach(k=>keys.add(k)));
 const norm=out.map(r=>Object.fromEntries([...keys].map(k=>[k,r[k]===undefined?"":r[k]])));
 return {rows:norm,ccy:undefined,note:`Approved, unpaid supplier bills as at ${asOf}, by days past the due date. KES and USD bills are shown in separate columns and are never added together.`}});

registerReport("Accounts payable",async o=>{const asOf=o.to||today(),{bills}=await agingData(asOf),rate=await rateFor(asOf),rows:any[]=[];const tot:any={KES:0,USD:0};
 for(const b of bills){const due=b.due_date||b.date;tot[b.ccy]+=b.amount_cents;
  rows.push({Supplier:b.sname,Bill:b.number,"Supplier ref":b.bill_ref||"",Description:b.description,Due:due,Status:due<asOf?"OVERDUE":"Not yet due","Amount (KES)":b.ccy==="KES"?fromMinor(b.amount_cents):"","Amount (USD)":b.ccy==="USD"?fromMinor(b.amount_cents):""})}
 if(rows.length)for(const c of ["KES","USD"] as const)if(tot[c])rows.push({Supplier:`TOTAL ${c}`,Bill:"",Due:"",Status:"","Amount (KES)":c==="KES"?fromMinor(tot.KES):"","Amount (USD)":c==="USD"?fromMinor(tot.USD):""});
 return {rows,ccy:undefined,note:`Approved bills not yet paid, each in its own currency; KES and USD are never added together.${tot.USD&&rate?` For reference, the USD total is about KES ${(tot.USD*rate/100).toLocaleString("en-US",{maximumFractionDigits:0})} at 1 USD = ${rate} KES.`:""}`}});

export async function supplierStatement(id:number){const s=(await q("SELECT * FROM suppliers WHERE id=?",[id]))[0];if(!s)throw new Error("Supplier not found.");
 const bills=await q("SELECT * FROM expenses WHERE supplier_id=? AND status NOT IN ('Draft','Cancelled','Rejected') ORDER BY date DESC",[id]);
 return {supplier:s,bills,owing:bills.filter((b:any)=>b.status==="Approved").reduce((t:number,b:any)=>t+b.amount_cents,0),paid:bills.filter((b:any)=>b.status==="Paid").reduce((t:number,b:any)=>t+b.amount_cents,0)}}
