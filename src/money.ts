/* One place for currency rules (V3.7). Two currencies only: KES (base) and USD.
   Ledger amounts are integer minor units (cents). Every number shown, exported or printed carries its currency. */
export type Ccy="KES"|"USD";
export const CCYS:Ccy[]=["KES","USD"];
export const isCcy=(c:any):c is Ccy=>c==="KES"||c==="USD";
export function assertCcy(c:any,what="currency"):Ccy{if(!isCcy(c))throw new Error(`Choose ${what}: KES or USD.`);return c}
export const toMinor=(v:any)=>Math.round((+v||0)*100);
export const fromMinor=(c:number)=>(c||0)/100;
/** "KES 1,234.50" or "$1,234.50". Never guesses: unknown currency is an error. */
export function fmt(cents:number,ccy:Ccy|string|null|undefined){
 if(!isCcy(ccy))throw new Error("Amount without a currency.");
 const s=((cents||0)/100).toLocaleString(ccy==="USD"?"en-US":"en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
 return ccy==="USD"?"$"+s:"KES "+s}
export const sym=(c:Ccy)=>c==="USD"?"USD":"KES";
/** Converts minor units between currencies at KES-per-USD. Same currency returns the amount unchanged. */
export function convert(cents:number,from:Ccy,to:Ccy,rate:number){
 if(from===to)return cents;if(!(rate>0))throw new Error("No exchange rate available.");
 return from==="USD"?Math.round(cents*rate):Math.round(cents/rate)}
/** Columns that are plain numbers but not money. */
const NOT_MONEY=/%|\bpages?\b|\bqty\b|count|payments|units|times|\bn\b|rate\b|percent|rank|no\.|days|year|months?\b/i;
/** Appends the currency to every money column header ("Amount" -> "Amount (KES)") so no figure is ever shown bare. */
export function labelled(rows:any[],ccy:Ccy|string){
 if(!rows.length)return rows;if(!isCcy(ccy))return rows;
 const keys=Object.keys(rows[0]),money=keys.filter(k=>rows.some(r=>typeof r[k]==="number")&&!/\((KES|USD)\)/.test(k)&&!NOT_MONEY.test(k));
 return rows.map(r=>{const o:any={};for(const k of keys)o[money.includes(k)?`${k} (${ccy})`:k]=r[k];return o})}
export const sameCcy=(a:any,b:any,msg:string)=>{if(a!==b)throw new Error(msg)};
