/* Kenyan public holidays (V3.8). The standard list is generated for any year; add one-off or variable holidays
   (Eid ul-Fitr, days declared by the President) and switch off any listed day under HR & Payroll > Attendance & Leave > Holidays.
   VERIFY each year against the official gazette: dates can change by notice. Sunday rule: a holiday that falls on a Sunday is observed on the next Monday. */
import {q,x,audit,allowed} from "./lib";
const p2=(n:number)=>String(n).padStart(2,"0");
const iso=(y:number,m:number,d:number)=>`${y}-${p2(m)}-${p2(d)}`;
const addD=(s:string,n:number)=>{const d=new Date(s+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const dow=(s:string)=>new Date(s+"T00:00:00Z").getUTCDay();
/** Easter Sunday (Gregorian), anonymous algorithm. */
export function easter(y:number):string{const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mo=Math.floor((h+l-7*m+114)/31),da=((h+l-7*m+114)%31)+1;return iso(y,mo,da)}
export type Hol={date:string;name:string;observed?:string;source:"standard"|"added"};
/** The standard list for a year, with the Sunday rule applied. */
export function standardHolidays(y:number):Hol[]{
 const e=easter(y),base:[string,string][]=[[iso(y,1,1),"New Year's Day"],[addD(e,-2),"Good Friday"],[addD(e,1),"Easter Monday"],[iso(y,5,1),"Labour Day"],[iso(y,6,1),"Madaraka Day"],[iso(y,10,10),"Utamaduni Day"],[iso(y,10,20),"Mashujaa Day"],[iso(y,12,12),"Jamhuri Day"],[iso(y,12,25),"Christmas Day"],[iso(y,12,26),"Boxing Day"]];
 const taken=new Set(base.map(b=>b[0])),out:Hol[]=[];
 for(const [d,n] of base){if(dow(d)!==0){out.push({date:d,name:n,source:"standard"});continue}
  let o=addD(d,1);while(taken.has(o)||out.some(z=>z.date===o))o=addD(o,1);out.push({date:d,name:n,observed:o,source:"standard"});taken.add(o)}
 return out.sort((a,b)=>(a.observed||a.date).localeCompare(b.observed||b.date))}
/** Days off for a year: standard days (on their observed date) plus added days, minus removed days. */
export async function holidaysFor(y:number):Promise<{date:string;name:string;source:string;removed?:boolean;sunday?:string}[]>{
 const ov=await q("SELECT * FROM public_holidays WHERE substr(date,1,4)=?",[String(y)]),rem=new Set(ov.filter((o:any)=>o.action==="remove").map((o:any)=>o.date));
 const list=standardHolidays(y).map(h=>({date:h.observed||h.date,name:h.name+(h.observed?` (observed; ${h.date} is a Sunday)`:""),source:"standard",removed:rem.has(h.observed||h.date)}));
 for(const o of ov.filter((z:any)=>z.action==="add"))if(!list.some(l=>l.date===o.date))list.push({date:o.date,name:o.name,source:"added",removed:false});
 return list.sort((a,b)=>a.date.localeCompare(b.date))}
/** Set of holiday dates (excluding removed ones) between two dates. */
export async function holidaySet(from:string,to:string){const s=new Set<string>();for(let y=+from.slice(0,4);y<=+to.slice(0,4);y++)for(const h of await holidaysFor(y))if(!h.removed&&h.date>=from&&h.date<=to)s.add(h.date);return s}
/** Mon-Fri days between two dates (inclusive) that are not public holidays. */
export function workingDays(from:string,to:string,hol:Set<string>){let n=0;for(let d=from;d<=to;d=addD(d,1)){const w=dow(d);if(w!==0&&w!==6&&!hol.has(d))n++}return n}
export const calendarDays=(from:string,to:string)=>from>to?0:Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
const must=()=>{if(!allowed("hr.edit"))throw new Error("Permission denied (hr.edit). Ask the administrator for access.")};
export async function addHoliday(date:string,name:string){must();if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||isNaN(Date.parse(date)))throw new Error("Enter a valid date.");if(!(name||"").trim())throw new Error("Enter the holiday's name.");
 await x("INSERT INTO public_holidays(date,name,action) VALUES(?,?,'add') ON CONFLICT(date) DO UPDATE SET name=excluded.name,action='add'",[date,name.trim()]);await audit("holiday","hr",date,`added ${name.trim()}`)}
export async function removeHoliday(date:string,name:string){must();const isAdded=(await q("SELECT 1 FROM public_holidays WHERE date=? AND action='add'",[date])).length>0;
 if(isAdded)await x("DELETE FROM public_holidays WHERE date=?",[date]);else await x("INSERT INTO public_holidays(date,name,action) VALUES(?,?,'remove') ON CONFLICT(date) DO UPDATE SET action='remove'",[date,name]);await audit("holiday","hr",date,`removed ${name}`)}
export async function restoreHoliday(date:string){must();await x("DELETE FROM public_holidays WHERE date=? AND action='remove'",[date]);await audit("holiday","hr",date,"restored")}
