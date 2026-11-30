/* Bank / M-Pesa statement import and auto-matching (V3.7). Pure functions: no database, easy to test.
   Amounts are signed integer minor units from the account owner's point of view: money IN is positive, money OUT is negative. */
export type StmtLine={date:string;desc:string;ref:string;amount:number;balance:number|null;ccy:string|null};
export type Ledger={id:number;date:string;amount:number;memo:string;number:string};

/** Splits CSV/TSV text into rows. Handles quotes, doubled quotes, commas, semicolons and tabs. */
export function parseCsv(text:string):string[][]{
 text=text.replace(/^\uFEFF/,"");const first=text.split(/\r?\n/).find(l=>l.trim())||"";
 const cnt=(c:string)=>(first.match(new RegExp(c==="\t"?"\\t":"\\"+c,"g"))||[]).length;
 const delim=[",",";","\t"].sort((a,b)=>cnt(b)-cnt(a))[0];
 const rows:string[][]=[];let row:string[]=[],cur="",q=false;
 for(let i=0;i<text.length;i++){const ch=text[i];
  if(q){if(ch==='"'){if(text[i+1]==='"'){cur+='"';i++}else q=false}else cur+=ch}
  else if(ch==='"')q=true;else if(ch===delim){row.push(cur);cur=""}
  else if(ch==="\n"||ch==="\r"){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cur);cur="";if(row.some(c=>c.trim()))rows.push(row);row=[]}
  else cur+=ch}
 row.push(cur);if(row.some(c=>c.trim()))rows.push(row);return rows}

const MON:Record<string,number>={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
const p2=(n:number)=>String(n).padStart(2,"0");
/** Understands 2026-01-12, 12/01/2026, 12-01-26, 12 Jan 2026, and timestamps. Day-first unless the numbers force month-first. */
export function parseDate(s:string):string|null{
 s=(s||"").trim();if(!s)return null;let m:RegExpExecArray|null;
 if((m=/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s)))return ok(+m[1],+m[2],+m[3]);
 if((m=/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]+(\d{2,4})/.exec(s))){const mo=MON[m[2].slice(0,3).toLowerCase()];if(mo)return ok(y4(+m[3]),mo,+m[1])}
 if((m=/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s))){let a=+m[1],b=+m[2];if(b>12&&a<=12)[a,b]=[b,a];return ok(y4(+m[3]),b,a)}
 return null}
const y4=(y:number)=>y<100?2000+y:y;
function ok(y:number,mo:number,d:number){if(mo<1||mo>12||d<1||d>31)return null;const t=new Date(Date.UTC(y,mo-1,d));return t.getUTCMonth()===mo-1?`${y}-${p2(mo)}-${p2(d)}`:null}

/** "1,234.50", "KES 1 234.50", "(500.00)", "500.00 DR", "-500" -> cents. Empty -> null. */
export function parseAmount(s:string):number|null{
 let t=(s??"").toString().trim();if(!t)return null;let neg=false;
 if(/^\(.*\)$/.test(t)){neg=true;t=t.slice(1,-1)}if(/\bDR\b|\bD$/i.test(t)){neg=true}t=t.replace(/\b(CR|DR)\b/gi,"");
 t=t.replace(/[A-Za-z$]|\s/g,"");if(t.startsWith("-")){neg=!neg;t=t.slice(1)}if(t.startsWith("+"))t=t.slice(1);
 if(/,\d{1,2}$/.test(t)&&!/\./.test(t))t=t.replace(/\./g,"").replace(",",".");else t=t.replace(/,/g,"");
 if(!/^\d*\.?\d*$/.test(t)||t==="")return null;const v=Math.round(parseFloat(t)*100);return neg?-v:v}

const H={date:/^(date|completion time|transaction date|trans(action)? date|posting date|value date|time)$/i,
 desc:/^(details|description|narrative|narration|particulars|transaction details|remarks|memo)$/i,
 ref:/^(ref(erence)?( no\.?)?|receipt( no\.?)?|transaction (id|ref(erence)?)|cheque no\.?|txn id)$/i,
 inn:/^(paid in|money in|credit|credits|deposit|deposits|cr|amount in|received)$/i,
 out:/^(withdrawn|withdrawal|withdrawals|money out|debit|debits|dr|paid out|amount out|payment)$/i,
 amt:/^(amount|value|transaction amount)$/i,bal:/^(balance|running balance|closing balance)$/i,ccy:/^(currency|ccy)$/i};

export function parseStatement(text:string):{lines:StmtLine[];errors:string[];columns:string}{
 const rows=parseCsv(text),errors:string[]=[];
 let hi=rows.findIndex(r=>r.some(c=>H.date.test(c.trim()))&&r.some(c=>H.inn.test(c.trim())||H.out.test(c.trim())||H.amt.test(c.trim())));
 if(hi<0)throw new Error("Could not find the column headings. The file needs a Date column and either Amount or Paid in / Withdrawn (or Credit / Debit) columns.");
 const hd=rows[hi].map(c=>c.trim()),ix=(re:RegExp)=>hd.findIndex(c=>re.test(c));
 const c={date:ix(H.date),desc:ix(H.desc),ref:ix(H.ref),inn:ix(H.inn),out:ix(H.out),amt:ix(H.amt),bal:ix(H.bal),ccy:ix(H.ccy)};
 const lines:StmtLine[]=[];
 for(let i=hi+1;i<rows.length;i++){const r=rows[i],get=(k:number)=>k>=0?(r[k]??""):"";
  if(!r.some(x=>x.trim()))continue;const d=parseDate(get(c.date));if(!d){if(r.join("").trim())errors.push(`Row ${i+1}: unreadable date "${get(c.date)}", skipped.`);continue}
  let a:number|null=null;
  if(c.amt>=0)a=parseAmount(get(c.amt));
  if(a==null&&(c.inn>=0||c.out>=0)){const pi=parseAmount(get(c.inn)),po=parseAmount(get(c.out));a=(pi?Math.abs(pi):0)-(po?Math.abs(po):0);if(pi==null&&po==null)a=null}
  if(a==null||a===0){if(a==null)errors.push(`Row ${i+1}: no amount, skipped.`);continue}
  const ccy=get(c.ccy).trim().toUpperCase();
  lines.push({date:d,desc:get(c.desc).trim(),ref:get(c.ref).trim(),amount:a,balance:c.bal>=0?parseAmount(get(c.bal)):null,ccy:ccy==="KES"||ccy==="USD"?ccy:null})}
 return {lines,errors,columns:hd.join(" | ")}}

const dayDiff=(a:string,b:string)=>Math.abs(Math.round((Date.parse(a)-Date.parse(b))/86400000));
export type Pair={stmt:number;ledger:number;score:number};
/** Matches statement lines to ledger lines by exact amount, nearness in date (default 5 days) and reference text.
 *  Each ledger line is used once. A statement line with two equally good candidates is left for a person to decide. */
export function autoMatch(stmt:{id:number;date:string;amount:number;ref:string;desc:string}[],ledger:Ledger[],days=5){
 const cands=new Map<number,{l:Ledger;score:number}[]>();
 for(const s of stmt){const list:{l:Ledger;score:number}[]=[];
  for(const l of ledger){if(l.amount!==s.amount)continue;const dd=dayDiff(s.date,l.date);if(dd>days)continue;
   const hay=(l.memo+" "+l.number).toLowerCase(),ref=s.ref.toLowerCase();let score=100-10*dd;if(ref&&ref.length>=4&&hay.includes(ref))score+=40;list.push({l,score})}
  list.sort((a,b)=>b.score-a.score);cands.set(s.id,list)}
 const ambiguous:number[]=[],pairs:Pair[]=[],all:Pair[]=[];
 for(const s of stmt){const l=cands.get(s.id)!;if(!l.length)continue;
  const tied=l.filter(z=>z.score===l[0].score).length,rivals=stmt.filter(z=>z.amount===s.amount&&dayDiff(z.date,s.date)<=days).length;
  if(tied>1&&rivals<tied){ambiguous.push(s.id);continue} // more equally good ledger lines than statement lines: a person must choose
  for(const c of l)all.push({stmt:s.id,ledger:c.l.id,score:c.score})}
 all.sort((a,b)=>b.score-a.score||a.stmt-b.stmt||a.ledger-b.ledger);const us=new Set<number>(),ul=new Set<number>();
 for(const p of all){if(us.has(p.stmt)||ul.has(p.ledger))continue;pairs.push(p);us.add(p.stmt);ul.add(p.ledger)}
 return {pairs,unmatched:stmt.filter(s=>!us.has(s.id)).map(s=>s.id),ambiguous}}
