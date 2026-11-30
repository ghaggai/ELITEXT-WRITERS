/* Year-end closing, comparative statements, recurring journals and seasonal budgets (V3.7). Financial year = calendar year (1 Jan - 31 Dec). */
import {q,x,audit,me,allowed} from "./lib";
import {today,nextDate,addDays} from "./calc";
import {post,postRaw,fxGap,fxRevalue,rateFor,byAccount,balancesAt,registerReport,pendingList,closedThrough,RawLine,toMinor} from "./acct";
import {fromMinor} from "./money";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
const PL=["Revenue","Cost of Sales","Expense"];

/* ---------- year-end closing ---------- */
export async function yearEndPreview(year:number){
 const from=`${year}-01-01`,to=`${year}-12-31`,kes=await byAccount("KES",from,to,true),blockers:string[]=[];
 const accounts=kes.filter((a:any)=>PL.includes(a.type)&&(a.dr||a.cr));const net=accounts.reduce((s:number,a:any)=>s+a.cr-a.dr,0);
 if(to>=today())blockers.push(`${year} is not finished yet. A year can be closed after 31 December.`);
 if((await q("SELECT 1 FROM fiscal_years WHERE year=?",[year])).length)blockers.push(`${year} is already closed.`);
 const first=(await q("SELECT MIN(substr(date,1,4)) y FROM journal_entries WHERE status IN ('posted','reversed') AND source<>'year_end_close'"))[0].y;
 for(let y=+first||year;y<year;y++)if(!(await q("SELECT 1 FROM fiscal_years WHERE year=?",[y])).length)blockers.push(`Close ${y} first.`);
 const pend=(await pendingList()).length;if(pend)blockers.push(`${pend} transaction(s) are still waiting to be posted. Post them first (Accounting > Overview).`);
 const ct=await closedThrough();if(ct&&ct>=to)blockers.push(`The books are locked through ${ct}. Move "books closed through" to before 31 December ${year}; closing the year locks it again.`);
 if(!(await rateFor(to)))blockers.push(`Add an exchange rate dated on or before ${to}.`);
 const gap=await fxGap(to);return {year,net,accounts,blockers,fxGap:gap.total,fxNet:gap.net}}
/** Revalues USD balances at 31 Dec, moves every income and expense balance of the year into 3200 Retained earnings with ONE closing entry, and locks the books. */
export async function closeYear(year:number){must("accounting.yearend");must("accounting.post");
 const pv=await yearEndPreview(year);if(pv.blockers.length)throw new Error(pv.blockers[0]);const to=`${year}-12-31`,from=`${year}-01-01`;
 const lastRev=(await q("SELECT MAX(date) d FROM journal_entries WHERE source='fx_reval' AND status='posted'"))[0].d;
 await fxRevalue(to,true);if(lastRev&&lastRev>to)await fxRevalue(lastRev); // later revaluations are re-run so they stay correct
 const kes=await byAccount("KES",from,to,true),usd=await byAccount("USD",from,to,true),re=(await q("SELECT id FROM accounts WHERE code='3200'"))[0];if(!re)throw new Error("Account 3200 Retained earnings is missing.");
 const lines:RawLine[]=[];let kd=0,kc=0,od=0,oc=0;
 for(const a of kes.filter((z:any)=>PL.includes(z.type))){const u=usd.find((z:any)=>z.id===a.id)!,nk=a.dr-a.cr,nu=u.dr-u.cr;if(!nk&&!nu)continue;
  const l:RawLine={account_id:a.id,debit_kes:nk<0?-nk:0,credit_kes:nk>0?nk:0,orig_debit:nu<0?-nu:0,orig_credit:nu>0?nu:0,ccy:"USD",memo:`Close ${a.code} for ${year}`};
  kd+=l.debit_kes;kc+=l.credit_kes;od+=l.orig_debit;oc+=l.orig_credit;lines.push(l)}
 let closing=0;
 if(lines.length){const dk=kd-kc,du=od-oc; // RE takes the balance
  lines.push({account_id:re.id,debit_kes:dk<0?-dk:0,credit_kes:dk>0?dk:0,orig_debit:du<0?-du:0,orig_credit:du>0?du:0,ccy:"USD",memo:`Profit/(loss) for ${year}`});closing=(await post0(to,year,lines)).id}
 const net=lines.length?kes.filter((a:any)=>PL.includes(a.type)).reduce((s:number,a:any)=>s+a.cr-a.dr,0):0;
 await x("INSERT INTO fiscal_years(year,status,closed_at,closed_by,closing_entry_id,net_cents) VALUES(?,'Closed',?,?,?,?)",[year,new Date().toISOString(),me().username,closing||null,net]);
 await x("INSERT INTO business_settings(key,value) VALUES('books_closed_through',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[to]);
 await audit("close year","accounting",year,`Net ${net>=0?"profit":"loss"} KES ${fromMinor(Math.abs(net))} moved to retained earnings`);return {net,closing}}
const post0=async(to:string,year:number,lines:RawLine[])=>postRaw({date:to,memo:`Year-end closing entry for ${year}`,ccy:"KES",rate:await rateFor(to),source:"year_end_close",source_id:String(year),lines});

/* ---------- comparative statements ---------- */
const yearOf=(o:{to:string;year?:number})=>o.year||+(o.to||today()).slice(0,4);
const QS=(y:number):[string,string,string][]=>[["Q1",`${y}-01-01`,`${y}-03-31`],["Q2",`${y}-04-01`,`${y}-06-30`],["Q3",`${y}-07-01`,`${y}-09-30`],["Q4",`${y}-10-01`,`${y}-12-31`]];
async function compPL(C:string,cols:[string,string,string][],change?:[number,number]){
 const data=await Promise.all(cols.map(c=>byAccount(C,c[1],c[2],true))),rows:any[]=[],tot=cols.map(()=>({rev:0,cos:0,ex:0}));
 for(const t of PL){const ids=new Set<number>();data.forEach(d=>d.filter((a:any)=>a.type===t&&(a.dr||a.cr)).forEach((a:any)=>ids.add(a.id)));
  for(const id of [...ids].sort((a,b)=>data[0].find((z:any)=>z.id===a)!.code.localeCompare(data[0].find((z:any)=>z.id===b)!.code))){const a0=data[0].find((z:any)=>z.id===id)!,r:any={Section:t,Account:`${a0.code} ${a0.name}`};
   data.forEach((d,i)=>{const a=d.find((z:any)=>z.id===id)!,v=t==="Revenue"?a.cr-a.dr:a.dr-a.cr;r[cols[i][0]]=fromMinor(v);if(t==="Revenue")tot[i].rev+=v;else if(t==="Cost of Sales")tot[i].cos+=v;else tot[i].ex+=v});
   if(change){const a=r[cols[change[0]][0]],b=r[cols[change[1]][0]];r["Change %"]=b?Math.round((a-b)/Math.abs(b)*1000)/10:""}rows.push(r)}}
 const line=(label:string,f:(t:any)=>number)=>{const r:any={Section:"",Account:label};cols.forEach((c,i)=>r[c[0]]=fromMinor(f(tot[i])));if(change){const a=r[cols[change[0]][0]],b=r[cols[change[1]][0]];r["Change %"]=b?Math.round((a-b)/Math.abs(b)*1000)/10:""}rows.push(r)};
 line("GROSS PROFIT",t=>t.rev-t.cos);line("NET PROFIT",t=>t.rev-t.cos-t.ex);return rows}
async function compBS(C:string,dates:[string,string][]){
 const data=await Promise.all(dates.map(d=>balancesAt(C,d[1]))),rows:any[]=[],tot=dates.map(()=>({A:0,L:0,E:0,np:0}));
 for(const [t,sg] of [["Asset",1],["Liability",-1],["Equity",-1]] as const){const ids=new Set<number>();data.forEach(d=>d.rows.filter((a:any)=>a.type===t&&(a.dr||a.cr)).forEach((a:any)=>ids.add(a.id)));
  for(const id of ids){const a0=data[0].rows.find((z:any)=>z.id===id)!,r:any={Section:t,Account:`${a0.code} ${a0.name}`};data.forEach((d,i)=>{const a=d.rows.find((z:any)=>z.id===id)!,v=sg*(a.dr-a.cr);r[dates[i][0]]=fromMinor(v);tot[i][t==="Asset"?"A":t==="Liability"?"L":"E"]+=v});rows.push(r)}
  const k=t==="Asset"?"A":t==="Liability"?"L":"E";if(t==="Equity"){const r:any={Section:"Equity",Account:"Profit not yet closed to retained earnings"};data.forEach((d,i)=>{const np=d.rows.reduce((z:number,a:any)=>z+(PL.includes(a.type)?a.cr-a.dr:0),0);r[dates[i][0]]=fromMinor(np);tot[i].np=np});rows.push(r)}
  const r:any={Section:"",Account:`Total ${t==="Asset"?"assets":t==="Liability"?"liabilities":"equity"}`};dates.forEach((d,i)=>r[d[0]]=fromMinor((tot[i] as any)[k]+(t==="Equity"?tot[i].np:0)));rows.push(r)}
 return rows}
registerReport("Comparative P&L - quarterly",async o=>{const y=yearOf(o),cols:[string,string,string][]=[...QS(y).map(q2=>[`${q2[0]} ${y}`,q2[1],q2[2]] as [string,string,string]),[`Year ${y}`,`${y}-01-01`,`${y}-12-31`],[`Year ${y-1}`,`${y-1}-01-01`,`${y-1}-12-31`]];
 return {rows:await compPL(o.ccy,cols,[4,5]),ccy:o.ccy,note:`Quarters of ${y}, the full year and the previous year. Change % compares ${y} with ${y-1}. Year-end closing entries are excluded. ${o.ccy==="USD"?"USD figures use each entry's own rate.":""}`}});
registerReport("Comparative P&L - annual",async o=>{const y=yearOf(o),cols:[string,string,string][]=[y-2,y-1,y].map(v=>[`Year ${v}`,`${v}-01-01`,`${v}-12-31`] as [string,string,string]);
 return {rows:await compPL(o.ccy,cols,[2,1]),ccy:o.ccy,note:`Three years side by side. Change % compares ${y} with ${y-1}.`}});
registerReport("Comparative balance sheet - quarterly",async o=>{const y=yearOf(o),dates:[string,string][]=[[`31 Dec ${y-1}`,`${y-1}-12-31`],...QS(y).map(q2=>[`${q2[0]} end ${q2[2]}`,q2[2]] as [string,string])];
 return {rows:await compBS(o.ccy,dates),ccy:o.ccy,note:`Balances at each quarter end of ${y} against the previous year end.${o.ccy==="USD"?" USD: each column is translated at the rate on its own date.":""}`}});
registerReport("Comparative balance sheet - annual",async o=>{const y=yearOf(o),dates:[string,string][]=[y-2,y-1,y].map(v=>[`31 Dec ${v}`,`${v}-12-31`] as [string,string]);
 return {rows:await compBS(o.ccy,dates),ccy:o.ccy,note:"Year-end balances for three years. A year not yet finished is shown to date."}});

/* ---------- recurring journal entries ---------- */
export const RJFREQ=["Weekly","Monthly","Quarterly","Yearly"];
export async function addRecurringJournal(f:any){must("accounting.post");if(!(f.name||"").trim()||!(f.memo||"").trim())throw new Error("Enter a name and a description.");if(!f.next_date)throw new Error("Enter the first posting date.");
 if(f.ccy!=="KES"&&f.ccy!=="USD")throw new Error("Choose KES or USD.");if(!RJFREQ.includes(f.frequency))throw new Error("Choose how often.");if(f.end_date&&f.end_date<f.next_date)throw new Error("The end date is before the first date.");
 const accts=await q("SELECT code,ccy FROM accounts WHERE active=1"),ls=(f.lines||[]).filter((l:any)=>l.a&&(+l.dr||+l.cr)).map((l:any)=>({a:l.a,dr:toMinor(l.dr),cr:toMinor(l.cr)}));
 if(ls.length<2)throw new Error("Enter at least two lines.");for(const l of ls){const a=accts.find((z:any)=>z.code===l.a);if(!a)throw new Error(`Unknown or inactive account ${l.a}.`);if(a.ccy&&a.ccy!==f.ccy)throw new Error(`Account ${l.a} only accepts ${a.ccy}: set the template currency to ${a.ccy}.`)}
 if(ls.reduce((s:number,l:any)=>s+l.dr,0)!==ls.reduce((s:number,l:any)=>s+l.cr,0))throw new Error("Debits must equal credits.");
 const id=(await x("INSERT INTO recurring_journals(name,memo,ccy,frequency,next_date,end_date,created_by) VALUES(?,?,?,?,?,?,?)",[f.name.trim(),f.memo.trim(),f.ccy,f.frequency,f.next_date,f.end_date||null,me().username])).lastInsertId;
 for(const l of ls)await x("INSERT INTO recurring_journal_lines(rj_id,account_code,debit_cents,credit_cents) VALUES(?,?,?,?)",[id,l.a,l.dr,l.cr]);await audit("create","recurring journal",id,f.name);return id as number}
export async function toggleRecurringJournal(id:number){must("accounting.post");await x("UPDATE recurring_journals SET active=1-active WHERE id=?",[id])}
/** Posts every due template, once per due date (the database refuses duplicates). A template that cannot post (e.g. closed books) is left due and reported. */
export async function generateRecurringJournals(){const res={posted:0,errors:[] as string[]};if(!me())return res;
 for(const r of await q("SELECT * FROM recurring_journals WHERE active=1 AND next_date<=?",[today()])){let d=r.next_date,guard=0;const ls=await q("SELECT * FROM recurring_journal_lines WHERE rj_id=?",[r.id]);
  try{while(d<=today()&&(!r.end_date||d<=r.end_date)&&guard++<24){
    if(!(await q("SELECT 1 FROM journal_entries WHERE source='recurring_journal' AND source_id=? AND reverses_id IS NULL",[`${r.id}:${d}`])).length)
     await post({date:d,memo:`${r.memo} (${d})`,ccy:r.ccy,source:"recurring_journal",source_id:`${r.id}:${d}`,lines:ls.map((l:any)=>({a:l.account_code,dr:l.debit_cents||undefined,cr:l.credit_cents||undefined,ccy:r.ccy}))}),res.posted++;
    d=nextDate(d,r.frequency)}}
  catch(e:any){res.errors.push(`${r.name} (${d}): ${e?.message||e}`)}
  await x("UPDATE recurring_journals SET next_date=?,last_generated=? WHERE id=?",[d,today(),r.id]);if(r.end_date&&d>r.end_date)await x("UPDATE recurring_journals SET active=0 WHERE id=?",[r.id])}
 return res}

/* ---------- budgets by month / season ---------- */
/** Splits a total across 12 months in proportion to weights; the result adds up to the total exactly (largest-remainder). */
export function spreadByWeights(totalCents:number,weights:number[]){
 if(weights.length!==12||weights.some(w=>!(w>=0)))throw new Error("Enter 12 weights of zero or more.");const sw=weights.reduce((a,b)=>a+b,0);if(!(sw>0))throw new Error("At least one month needs a weight above 0.");
 const raw=weights.map(w=>totalCents*w/sw),base=raw.map(Math.floor);let left=totalCents-base.reduce((a,b)=>a+b,0);
 raw.map((v,i)=>[v-Math.floor(v),i]).sort((a:any,b:any)=>b[0]-a[0]||a[1]-b[1]).forEach(([,i]:any)=>{if(left>0){base[i]++;left--}});return base}
export async function saveBudgetMonthly(year:number,code:string,monthsKes:any[]){must("accounting.manage");if(!(year>=2000&&year<=2100))throw new Error("Enter a valid year.");
 if(monthsKes.length!==12)throw new Error("Enter 12 monthly amounts.");const c=monthsKes.map(v=>toMinor(v));if(c.some(v=>v<0))throw new Error("Budgets cannot be negative.");
 if(!(await q("SELECT 1 FROM accounts WHERE code=? AND type IN ('Revenue','Cost of Sales','Expense')",[code])).length)throw new Error(`Account ${code} cannot be budgeted.`);
 const before=(await q("SELECT month,amount_cents a FROM budgets WHERE year=? AND account_code=? ORDER BY month",[year,code])).map((r:any)=>r.a);
 await x("DELETE FROM budgets WHERE year=? AND account_code=?",[year,code]);for(let m=1;m<=12;m++)if(c[m-1]>0)await x("INSERT INTO budgets(year,account_code,month,amount_cents) VALUES(?,?,?,?)",[year,code,m,c[m-1]]);
 await audit("budget","account",code,`${year} monthly`,before,c)}
export const budgetMonths=async(year:number)=>{const o:Record<string,number[]>={};for(const r of await q("SELECT account_code c,month m,amount_cents a FROM budgets WHERE year=?",[year])){(o[r.c]=o[r.c]||Array(12).fill(0))[r.m-1]=r.a}return o};
