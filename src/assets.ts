/* Asset register with depreciation (V3.7). Assets are recorded in KES, the base currency (enter the KES value actually paid).
   Depreciation is book depreciation for management accounts: it is NOT the tax "wear and tear" allowance, so confirm tax treatment with your accountant.
   Depreciation starts in the month of acquisition and posts one journal per month: Dr 6600 Depreciation expense, Cr 1510 Accumulated depreciation. */
import {q,x,xs,audit,me,allowed,nextNo,releaseNo} from "./lib";
import {today} from "./calc";
import {post,registerReport,closedThrough} from "./acct";
import {toMinor,fromMinor} from "./money";
import {lastDay} from "./payroll";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
export const METHODS=["Straight-line","Reducing balance"];
export const CATS:[string,number][]=[["Computers and phones",36],["Furniture and fittings",96],["Office equipment",60],["Motor vehicles",48],["Software and websites",36],["Other",60]];
export type A={cost_cents:number;salvage_cents:number;life_months:number;method:string;rate_pct:number|null};
export const monthIndex=(acquired:string,period:string)=>(+period.slice(0,4)-+acquired.slice(0,4))*12+(+period.slice(5,7)-+acquired.slice(5,7))+1;
/** Depreciation for month number k (1 = month of acquisition) given the net book value before it. Never goes below salvage value. */
export function monthlyDep(a:A,k:number,nbvBefore:number){
 const dep=Math.max(0,a.cost_cents-a.salvage_cents),room=Math.max(0,nbvBefore-a.salvage_cents);if(k<1||k>a.life_months||room<=0)return 0;
 if(a.method==="Reducing balance"){if(k===a.life_months)return room;const r=(a.rate_pct&&a.rate_pct>0?a.rate_pct:Math.round((1-Math.pow(Math.max(a.salvage_cents,1)/a.cost_cents,12/a.life_months))*1000)/10||20)/100;return Math.min(room,Math.round(nbvBefore*r/12))}
 const m=Math.floor(dep/a.life_months);return Math.min(room,k===a.life_months?dep-m*(a.life_months-1):m)}
/** Full schedule: [{period,amount}] from acquisition through `through` (YYYY-MM) or the end of life/disposal. */
export function schedule(a:A&{acquired:string;disposed_at?:string|null},through:string){
 const out:{period:string;amount:number}[]=[];let nbv=a.cost_cents;const end=a.disposed_at&&a.disposed_at.slice(0,7)<through?a.disposed_at.slice(0,7):through;
 for(let k=1;k<=a.life_months;k++){const mo=+a.acquired.slice(5,7)-1+k-1,p=`${+a.acquired.slice(0,4)+Math.floor(mo/12)}-${String(mo%12+1).padStart(2,"0")}`;if(p>end)break;const d=monthlyDep(a,k,nbv);out.push({period:p,amount:d});nbv-=d}
 return out}
export async function addAsset(f:any){must("assets.edit");const name=(f.name||"").trim();if(!name)throw new Error("Enter the asset name.");if(!f.acquired)throw new Error("Enter the date acquired.");
 const cost=toMinor(f.cost),salv=toMinor(f.salvage||0),life=Math.round(+f.life_months||0);if(!(cost>0))throw new Error("Enter the cost in KES (above 0).");if(salv<0||salv>=cost)throw new Error("Salvage value must be zero or more, and less than the cost.");if(!(life>=1&&life<=600))throw new Error("Useful life must be between 1 and 600 months.");
 if(!METHODS.includes(f.method))throw new Error("Choose a depreciation method.");const rate=f.method==="Reducing balance"&&+f.rate_pct>0?+f.rate_pct:null;if(rate&&rate>100)throw new Error("Rate must be 100% or less.");
 const acct=f.asset_account||"1500";if(!(await q("SELECT 1 FROM accounts WHERE code=? AND type='Asset' AND active=1",[acct])).length)throw new Error("Choose an asset account.");
 if(f.paid_from&&!(await q("SELECT 1 FROM accounts WHERE code=? AND is_cash=1 AND ccy='KES' AND active=1",[f.paid_from])).length)throw new Error("Assets are recorded in KES: pay from a KES cash or bank account, or leave it blank if the purchase is already in the ledger.");
 const no=await nextNo("AST","AST");let id:any;
 try{id=(await x("INSERT INTO assets(number,name,category,acquired,cost_cents,salvage_cents,life_months,method,rate_pct,asset_account,supplier_id,serial,location,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",[no,name,f.category||null,f.acquired,cost,salv,life,f.method,rate,acct,f.supplier_id?+f.supplier_id:null,f.serial||null,f.location||null,f.notes||null,me().username])).lastInsertId;
  if(f.paid_from){const r=await post({date:f.acquired,memo:`Purchase of ${name} (${no})`,ccy:"KES",source:"asset_purchase",source_id:String(id),lines:[{a:acct,dr:cost,ccy:"KES"},{a:f.paid_from,cr:cost,ccy:"KES"}]});await x("UPDATE assets SET acq_entry_id=? WHERE id=?",[r.id,id])}}
 catch(e){if(id){await xs("DELETE FROM assets WHERE id=?",[id])}await releaseNo("AST",no);throw e}
 await audit("create","asset",id,`${no} ${name}`);return id as number}
export const accumulated=async(id:number)=>(await q("SELECT COALESCE(SUM(amount_cents),0) s FROM asset_dep WHERE asset_id=?",[id]))[0].s as number;
/** Posts all unposted depreciation up to and including `through` (YYYY-MM): one journal per month. Safe to repeat. */
export async function postDepreciation(through:string){must("assets.edit");must("accounting.post");
 if(!/^\d{4}-\d{2}$/.test(through))throw new Error("Use the format YYYY-MM.");if(through>today().slice(0,7))throw new Error("You cannot post depreciation for a future month.");
 const ct=await closedThrough(),assets=await q("SELECT * FROM assets"),by=new Map<string,{asset:any;amount:number}[]>();
 for(const a of assets){const done=new Set((await q("SELECT period FROM asset_dep WHERE asset_id=?",[a.id])).map((r:any)=>r.period));
  for(const s of schedule(a,through)){if(done.has(s.period)||s.amount<=0)continue;(by.get(s.period)||by.set(s.period,[]).get(s.period)!).push({asset:a,amount:s.amount})}}
 const periods=[...by.keys()].sort(),posted:string[]=[];
 for(const p of periods){if(ct&&lastDay(p)<=ct)throw new Error(`Depreciation for ${p} is still unposted but the books are closed through ${ct}. Reopen the period or adjust the closing date.`)}
 for(const p of periods){const items=by.get(p)!,total=items.reduce((s,i)=>s+i.amount,0);
  const n=(await q("SELECT COUNT(*) n FROM journal_entries WHERE source='depreciation' AND substr(source_id,1,7)=?",[p]))[0].n;
  const r=await post({date:lastDay(p),memo:`Depreciation for ${p}`,ccy:"KES",source:"depreciation",source_id:n?`${p}#${n+1}`:p,lines:[{a:"6600",dr:total,ccy:"KES"},{a:"1510",cr:total,ccy:"KES"}]});
  for(const i of items)await xs("INSERT INTO asset_dep(asset_id,period,amount_cents,entry_id) VALUES(?,?,?,?)",[i.asset.id,p,i.amount,r.id]);posted.push(p)}
 if(posted.length)await audit("post depreciation","assets",through,`${posted.length} month(s)`);return posted}
export async function disposeAsset(id:number,f:{date:string;proceeds:any;deposit_to?:string}){must("assets.edit");must("accounting.post");
 const a=(await q("SELECT * FROM assets WHERE id=?",[id]))[0];if(!a)throw new Error("Asset not found.");if(a.status!=="Active")throw new Error("This asset is already disposed of.");
 if(!f.date||f.date<a.acquired)throw new Error("Enter a disposal date on or after the date acquired.");const pro=toMinor(f.proceeds||0);if(pro<0)throw new Error("Proceeds cannot be negative.");
 if(pro>0&&!(await q("SELECT 1 FROM accounts WHERE code=? AND is_cash=1 AND ccy='KES' AND active=1",[f.deposit_to||""])).length)throw new Error("Choose the KES cash or bank account that received the proceeds.");
 await xs("UPDATE assets SET disposed_at=? WHERE id=?",[f.date,id]);
 try{await postDepreciation(f.date.slice(0,7));const acc=await accumulated(id),nbv=a.cost_cents-acc,gain=pro-nbv;
  const lines:any[]=[{a:a.asset_account,cr:a.cost_cents,ccy:"KES"}];if(acc>0)lines.push({a:"1510",dr:acc,ccy:"KES"});if(pro>0)lines.push({a:f.deposit_to,dr:pro,ccy:"KES"});
  if(gain>0)lines.push({a:"4900",cr:gain,ccy:"KES",memo:"Gain on disposal"});if(gain<0)lines.push({a:"6950",dr:-gain,ccy:"KES",memo:"Loss on disposal"});
  await post({date:f.date,memo:`Disposal of ${a.name} (${a.number})`,ccy:"KES",source:"asset_disposal",source_id:String(id),lines});
  await x("UPDATE assets SET status='Disposed',disposal_cents=? WHERE id=?",[pro,id]);await audit("dispose","asset",id,`${a.number} proceeds ${fromMinor(pro)} KES, ${gain>=0?"gain":"loss"} ${fromMinor(Math.abs(gain))} KES`)}
 catch(e){await xs("UPDATE assets SET disposed_at=NULL WHERE id=?",[id]);throw e}}

registerReport("Asset register",async o=>{const rows:any[]=[];let c=0,ac=0,nb=0;
 for(const a of await q("SELECT * FROM assets ORDER BY number")){const acc=await accumulated(a.id),nbv=a.status==="Disposed"?0:a.cost_cents-acc;
  rows.push({Number:a.number,Asset:a.name,Category:a.category||"",Acquired:a.acquired,Method:a.method,"Life (months)":a.life_months,"Cost (KES)":fromMinor(a.cost_cents),"Accumulated depreciation (KES)":fromMinor(acc),"Net book value (KES)":fromMinor(nbv),Status:a.status});
  if(a.status==="Active"){c+=a.cost_cents;ac+=acc;nb+=nbv}}
 if(rows.length)rows.push({Number:"",Asset:"TOTAL (active assets)",Category:"",Acquired:"",Method:"","Life (months)":"","Cost (KES)":fromMinor(c),"Accumulated depreciation (KES)":fromMinor(ac),"Net book value (KES)":fromMinor(nb),Status:""});
 return {rows,ccy:undefined,note:"All asset amounts are in KES. Book depreciation for management accounts; not the tax wear-and-tear allowance."}});
registerReport("Depreciation schedule",async o=>{const y=+(o.to||today()).slice(0,4),rows:any[]=[],tot=Array(12).fill(0);const M=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
 for(const a of await q("SELECT * FROM assets ORDER BY number")){const s=schedule(a,`${y}-12`).filter(z=>z.period.startsWith(String(y)));if(!s.length)continue;const r:any={Number:a.number,Asset:a.name};let t=0;
  M.forEach((m,i)=>{const v=s.find(z=>z.period===`${y}-${String(i+1).padStart(2,"0")}`)?.amount||0;r[`${m} (KES)`]=fromMinor(v);tot[i]+=v;t+=v});r[`Year ${y} (KES)`]=fromMinor(t);rows.push(r)}
 if(rows.length){const r:any={Number:"",Asset:"TOTAL"};let t=0;M.forEach((m,i)=>{r[`${m} (KES)`]=fromMinor(tot[i]);t+=tot[i]});r[`Year ${y} (KES)`]=fromMinor(t);rows.push(r)}
 return {rows,ccy:undefined,note:`Depreciation for ${y} in KES, computed from each asset's method and life (posted and not yet posted).`}});
