/* Kenyan contractor/freelancer withholding tax. Rates are effective-dated data. */
export type WhtParams={prof:number;contract:number;nonres:number;threshold:number;on:boolean};
/** KRA rates: resident professional/management fees 5%, resident contractual fees 3%, non-residents 20%; resident aggregate fees up to KES 24,000/month are exempt. */
export const WHT_DEFAULT:WhtParams={prof:5,contract:3,nonres:20,threshold:2400000,on:true};
export const WHT_CATS:[string,string][]=[["none","Not subject to withholding"],["prof","Resident: professional / management fees"],["contract","Resident: contractual fees"],["nonres","Non-resident"]];
export const defaultCat=(classification?:string)=>/contractor|freelance|other/i.test(classification||"")?"prof":"none";
const PARAM_KEYS=["prof","contract","nonres","threshold","on"] as const;
export const whtRows=(p:WhtParams)=>PARAM_KEYS.map(k=>[k,JSON.stringify(p[k])] as [string,string]);
export const whtFromRows=(rows:{key:string;value:string}[]):WhtParams=>{
 const o:any={...WHT_DEFAULT};
 for(const r of rows)if((PARAM_KEYS as readonly string[]).includes(r.key))o[r.key]=JSON.parse(r.value);
 return o as WhtParams;
};
export const validateWht=(p:WhtParams)=>{
 for(const k of ["prof","contract","nonres"] as const)if(!(p[k]>=0&&p[k]<=100))return `${k} rate must be between 0 and 100.`;
 if(!(p.threshold>=0))return "Threshold cannot be negative.";
 return "";
};
/** Strict ISO calendar-date validation (UTC-safe; rejects impossible dates such as 31 February). */
export function isValidIsoDate(value:string):boolean{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value||""))return false;
 const parsed=new Date(value+"T00:00:00Z");
 return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
/** Return the fifth working day after deduction, excluding Saturdays, Sundays and configured public holidays. */
export function fiveWorkingDaysAfter(deductionDate:string,holidays:Set<string>):string{
 if(!isValidIsoDate(deductionDate))throw new Error("A valid deduction date is required.");
 let cursor=deductionDate,remaining=5,guard=0;
 while(remaining>0&&guard++<21){
  const d=new Date(cursor+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+1);cursor=d.toISOString().slice(0,10);
  const weekday=new Date(cursor+"T00:00:00Z").getUTCDay();
  if(weekday!==0&&weekday!==6&&!holidays.has(cursor))remaining--;
 }
 if(remaining>0)throw new Error("Could not calculate the five-working-day withholding deadline.");
 return cursor;
}
/** gross=this payment; monthGross=payee's cumulative gross for the month including this payment; monthWithheld=tax already withheld that month. All KES cents. */
export function whtFor(cat:string,p:WhtParams,gross:number,monthGross:number,monthWithheld:number){
 if(!p.on||cat==="none"||!cat)return {wht:0,rate:0,why:p.on?"":"Withholding switched off in settings"};
 const rate=cat==="prof"?p.prof:cat==="contract"?p.contract:p.nonres;
 if(cat!=="nonres"&&monthGross<=p.threshold)return {wht:0,rate,why:"Payee's total for the month is within the exempt threshold"};
 return {wht:Math.max(0,Math.round(rate/100*monthGross)-monthWithheld),rate,why:""};
}
