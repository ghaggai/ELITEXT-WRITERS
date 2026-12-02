/* Pure Kenyan payroll engine. All money in KES cents. Rates are DATA (see DEFAULT_PARAMS / payroll_params table), never hard-coded in calculations. */
export type Params={bands:[number|null,number][];relief:number;nssfRate:number;nssfLel:number;nssfUel:number;nssfBase:"gross"|"basic";shifRate:number;shifMin:number;ahlEmp:number;ahlEr:number;nita:number;insRate:number;insCap:number;prorationBasis:"calendar"|"working";deductUnpaidLeave:boolean;on:{paye:boolean;nssf:boolean;shif:boolean;ahl:boolean;nita:boolean}};
/** Default statutory rates effective 1 Feb 2026: KRA PAYE bands and relief, NSSF Year 4 (LEL KES 9,000; UEL KES 108,000), SHIF 2.75% with KES 300 minimum, AHL 1.5% employee and employer, NITA KES 50. All parameters remain effective-dated and configurable; verify official notices before each payroll. */
export const DEFAULT_PARAMS:Params={bands:[[2400000,10],[3233300,25],[50000000,30],[80000000,32.5],[null,35]],relief:240000,nssfRate:6,nssfLel:900000,nssfUel:10800000,nssfBase:"gross",shifRate:2.75,shifMin:30000,ahlEmp:1.5,ahlEr:1.5,nita:5000,insRate:15,insCap:500000,prorationBasis:"calendar",deductUnpaidLeave:true,on:{paye:true,nssf:true,shif:true,ahl:true,nita:true}};
export const paramsToRows=(p:Params)=>Object.entries(p).map(([k,v])=>[k,JSON.stringify(v)] as [string,string]);
export const rowsToParams=(rows:{key:string;value:string}[]):Params=>{const o:any={...DEFAULT_PARAMS};for(const r of rows)o[r.key]=JSON.parse(r.value);return o};
export function validateParams(p:Params){
 if(!p.bands.length||p.bands[p.bands.length-1][0]!==null)return "The last PAYE band must have no upper limit.";
 let prev=0;for(const [u,r] of p.bands){if(r<0||r>100)return "PAYE rates must be between 0 and 100.";if(u!==null){if(u<=prev)return "PAYE band limits must increase.";prev=u}}
 for(const k of ["nssfRate","shifRate","ahlEmp","ahlEr","insRate"] as const)if(!(p[k]>=0&&p[k]<=100))return `${k} must be between 0 and 100.`;
 if(!(p.nssfUel>p.nssfLel&&p.nssfLel>=0))return "NSSF upper earnings limit must be above the lower limit.";
 if(!["calendar","working"].includes(p.prorationBasis))return "Proration basis must be calendar or working days.";
 if(typeof p.deductUnpaidLeave!=="boolean")return "Unpaid leave deduction must be enabled or disabled.";
 for(const k of ["relief","shifMin","nita","insCap"] as const)if(!(p[k]>=0))return `${k} cannot be negative.`;
 return ""}
export type Inp={basic:number;allowances:number;piece?:number;bonus:number;overtime:number;otherDed:number;insurance:number;resident:boolean;exempt:{paye?:string|null;nssf?:string|null;shif?:string|null;ahl?:string|null}};
export function compute(i:Inp,p:Params){
 const gross=i.basic+i.allowances+(i.piece||0)+i.bonus+i.overtime,flags:string[]=[];
 const stat=(k:keyof Params["on"],label:string)=>{if(!p.on[k]){flags.push(`${label} calculation is switched OFF in payroll settings. This does not exempt the business from the statutory obligation.`);return false}const ex=(i.exempt as any)[k];if(ex){flags.push(`${label} exemption applied to this employee: ${ex}. Keep the supporting documents.`);return false}return true};
 const pens=p.nssfBase==="basic"?i.basic:gross,nssfOn=stat("nssf","NSSF");
 const nssf=nssfOn?Math.round(p.nssfRate/100*Math.min(pens,p.nssfLel))+Math.round(p.nssfRate/100*Math.max(0,Math.min(pens,p.nssfUel)-p.nssfLel)):0;
 const shif=stat("shif","SHIF")?Math.max(Math.round(p.shifRate/100*gross),p.shifMin):0;
 const ahlOn=stat("ahl","Affordable Housing Levy"),ahl=ahlOn?Math.round(p.ahlEmp/100*gross):0,ahlEr=ahlOn?Math.round(p.ahlEr/100*gross):0;
 const taxable=Math.max(0,gross-nssf-shif-ahl);let tax=0,paye=0,relief=0;
 if(stat("paye","PAYE")){let lo=0,t=0;for(const [up,r] of p.bands){const hi=up===null?Infinity:up;if(taxable>lo)t+=(Math.min(taxable,hi)-lo)*r/100;lo=hi;if(taxable<=hi)break}
  tax=Math.round(t);relief=(i.resident?p.relief:0)+Math.min(Math.round(p.insRate/100*i.insurance),p.insCap);paye=Math.max(0,tax-relief)}
 const nita=stat("nita","NITA levy")?p.nita:0,net=gross-nssf-shif-ahl-paye-i.otherDed;
 if(net<0)flags.push("Net pay is negative: deductions exceed pay.");
 return {gross,nssf,nssfEr:nssf,shif,ahl,ahlEr,nita,taxable,tax,relief,paye,otherDed:i.otherDed,net,employerCost:gross+nssf+ahlEr+nita,flags}}
export const lastDay=(period:string)=>{const [y,m]=period.split("-").map(Number);return `${period}-${String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,"0")}`};
export const weekdays=(from:string,to:string)=>{let n=0;for(let d=new Date(from+"T00:00:00Z");d<=new Date(to+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+1)){const w=d.getUTCDay();if(w!==0&&w!==6)n++}return n};

/* ---------- part-month pay (V3.8) ---------- */
export type Comp={from:string;basic:number;allow:number};
export type ProrateIn={period:string;start:string;end:string|null;comps:Comp[];basis:"calendar"|"working";holidays?:Set<string>;unpaidDays?:number};
export type ProrateOut={basic:number;allow:number;paid:number;den:number;partial:boolean;employedWorking:number;unpaidDays:number;note:string;none:boolean};
const dayAdd=(s:string,n:number)=>{const d=new Date(s+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const calDays=(a:string,b:string)=>a>b?0:Math.round((Date.parse(b)-Date.parse(a))/86400000)+1;
const wd=(a:string,b:string,h?:Set<string>)=>{let n=0;for(let d=a;d<=b;d=dayAdd(d,1)){const w=new Date(d+"T00:00:00Z").getUTCDay();if(w!==0&&w!==6&&!(h&&h.has(d)))n++}return n};
/** Pays a month in proportion to the days actually employed, splitting the month wherever salary changed.
 *  Calendar basis: days employed / days in the month. Working basis: Mon-Fri employed / Mon-Fri in the month (public holidays are paid days).
 *  Unpaid leave removes the same share of employed weekdays on desktop and web; V14 uses a shared Monday-Friday calendar. */
export function prorate(i:ProrateIn):ProrateOut{
 const ps=`${i.period}-01`,pe=lastDay(i.period),from=i.start>ps?i.start:ps,to=i.end&&i.end<pe?i.end:pe;
 if(from>to)return {basic:0,allow:0,paid:0,den:0,partial:false,employedWorking:0,unpaidDays:0,note:"Not employed in this period.",none:true};
 const den=i.basis==="working"?wd(ps,pe):calDays(ps,pe),count=(a:string,b:string)=>i.basis==="working"?wd(a,b):calDays(a,b);
 const comps=[...i.comps].sort((a,b)=>a.from.localeCompare(b.from));let basic=0,allow=0,paid=0;const notes:string[]=[];
 if(!comps.length)return {basic:0,allow:0,paid:0,den,partial:false,employedWorking:wd(from,to),unpaidDays:0,note:"No salary on record.",none:false};
 if(comps[0].from>from)notes.push(`The first salary record starts ${comps[0].from}; earlier days are paid at that salary.`);
 for(let k=0;k<comps.length;k++){const c=comps[k],a=k===0?from:(c.from>from?c.from:from),nxt=comps[k+1]?dayAdd(comps[k+1].from,-1):to,b=nxt<to?nxt:to;if(a>b)continue;
  const d=count(a,b);paid+=d;basic+=c.basic*d/den;allow+=c.allow*d/den}
 const full=paid>=den-1e-9,ew=wd(from,to,i.holidays);let ud=Math.max(0,i.unpaidDays||0);
 if(ud>0){const f=ew>0?Math.min(1,ud/ew):0;basic*=1-f;allow*=1-f;ud=Math.min(ud,ew)}
 const partial=!full||ud>0;
 if(!full)notes.unshift(`Paid for ${paid} of ${den} ${i.basis==="working"?"working days":"days"}${i.start>ps?` (started ${i.start})`:""}${i.end&&i.end<pe?` (left ${i.end})`:""}.`);
 if(ud>0)notes.push(`${ud} unpaid leave day(s) deducted.`);
 if(!full)notes.push("Personal relief is applied in full for a part month; confirm this treatment with your accountant.");
 return {basic:Math.round(basic),allow:Math.round(allow),paid,den,partial,employedWorking:ew,unpaidDays:ud,note:notes.join(" "),none:false}}

/** Counts weekdays in an inclusive range. The cloud payroll contract uses the same weekend-only calendar on every platform. */
export function workingDaysBetween(from:string,to:string):number {
 if(!from||!to||from>to)return 0;let count=0;
 for(let d=new Date(from+"T00:00:00Z");d<=new Date(to+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+1)){const day=d.getUTCDay();if(day!==0&&day!==6)count++}
 return count;
}
/** Counts distinct approved unpaid-leave weekdays overlapping the employed part of a payroll month. */
export function approvedUnpaidLeaveDays(from:string,to:string,requests:{from_date:string;to_date:string;status?:string;leave_type?:string;is_paid?:boolean|number}[]):number {
 if(from>to)return 0;const days=new Set<string>();
 for(const request of requests){if(request.status&&request.status!=="Approved")continue;const unpaid=request.is_paid===false||request.is_paid===0||(request.is_paid===undefined&&request.leave_type==="Unpaid");if(!unpaid)continue;
  const a=request.from_date>from?request.from_date:from,b=request.to_date<to?request.to_date:to;if(a>b)continue;
  for(let d=new Date(a+"T00:00:00Z");d<=new Date(b+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+1)){const day=d.getUTCDay();if(day!==0&&day!==6)days.add(d.toISOString().slice(0,10))}
 }
 return days.size;
}
