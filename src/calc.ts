export const r2=(n:number)=>Math.round((+n+Number.EPSILON)*100)/100;
export const usd=(n:any)=>"$"+(+n||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
export const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
export const addDays=(s:string,n:number)=>{const t=new Date(s+"T00:00:00Z");t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)};
export const lineTotal=(qty:number,rate:number,disc=0)=>r2(qty*rate*(1-disc/100));
/** Convert final billable words to fractional pages using the 275-word standard. */
export const pagesFromWordCount=(wordCount:number)=>Number((Math.max(0,Number(wordCount)||0)/275).toFixed(4));
export function totals(items:{qty:number;rate:number;disc:number}[],discount:number,taxRate:number){
  const sub=r2(items.reduce((s,i)=>s+lineTotal(+i.qty,+i.rate,+i.disc||0),0));
  const net=Math.max(0,r2(sub-(+discount||0)));const tax=r2(net*(+taxRate||0)/100);
  return {sub,net,tax,total:r2(net+tax)};}
export function invStatus(i:{status:string;total:number;paid:number;due_date:string;wo?:number},t=today()){
  if(i.status==="cancelled")return "Cancelled";if(i.status==="draft")return "Draft";
  const wo=+i.wo||0,bal=r2(i.total-i.paid-wo);
  if(i.paid>0&&r2(i.total-i.paid)<=0)return "Paid";
  if(wo>0&&bal<=0)return "Written Off";
  if(bal>0&&i.due_date<t)return "Overdue";
  return i.paid>0?"Partially Paid":"Sent";}
export const isOverpay=(total:number,paidAfter:number)=>r2(paidAfter-total)>0;
export const fmtNo=(prefix:string,year:number,n:number)=>`${prefix}-${year}-${String(n).padStart(4,"0")}`;
export const METHODS:[string,string][]=[["wise","Wise bank transfer (USD)"],["remitly","Remitly to M-Pesa (mobile money)"]];
export const methodKey=(label?:string)=>/remitly|m-?pesa/i.test(label||"")?"remitly":"wise";
export const payShow=(v?:string)=>({wise:!v||v==="both"||v==="wise",remitly:!v||v==="both"||v==="remitly"});
export const unitLabel=(qty:number,unit:string)=>unit==="fixed"?"fixed fee":(+qty===1?unit:unit+"s");
/* ---- orders & writer earnings (KES stored as integer cents) ---- */
export const toCents=(v:any)=>Math.round((+v||0)*100);
export const kes=(c:any)=>"KES "+((+c||0)/100).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
export const earnCents=(pages:number,rateCents:number,bonusCents=0)=>Math.round(+pages*+rateCents)+(+bonusCents||0);
export const FLOW:Record<string,string[]>={New:["Cancelled"],Assigned:["In progress","Cancelled"],"In progress":["Submitted","Cancelled"],Submitted:["Revision requested","Approved"],"Revision requested":["In progress","Submitted"],Approved:["Delivered"],Delivered:[],Cancelled:[]};
export const WRITER_MOVES=["In progress","Submitted"];
export const canMove=(from:string,to:string)=>(FLOW[from]||[]).includes(to);
export const isLate=(o:{deadline:string;status:string},t=today())=>o.deadline<t&&!["Approved","Delivered","Cancelled"].includes(o.status);
export const addMonths=(s:string,n:number)=>{const [y,m,d]=s.split("-").map(Number);const t=new Date(Date.UTC(y,m-1+n,1));const last=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate();t.setUTCDate(Math.min(d,last));return t.toISOString().slice(0,10)};
export const nextDate=(s:string,freq:string)=>freq==="Weekly"?addDays(s,7):addMonths(s,freq==="Quarterly"?3:freq==="Yearly"?12:1);
