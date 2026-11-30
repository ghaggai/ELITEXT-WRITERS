/* Kenyan withholding tax on payments to contractors/freelancers. Rates are DATA (tax_params table), effective-dated. VERIFY with KRA. */
export type WhtParams={prof:number;contract:number;nonres:number;threshold:number;dueDay:number;on:boolean};
/** As researched Nov 2026: resident management/professional fees 5%, resident contractual fees 3%, non-residents 20%; resident payments exempt while the payee's aggregate in a month is KES 24,000 or less. */
export const WHT_DEFAULT:WhtParams={prof:5,contract:3,nonres:20,threshold:2400000,dueDay:20,on:true};
export const WHT_CATS:[string,string][]=[["none","Not subject to withholding"],["prof","Resident: professional / management fees"],["contract","Resident: contractual fees"],["nonres","Non-resident"]];
export const defaultCat=(classification?:string)=>/contractor|freelance|other/i.test(classification||"")?"prof":"none";
export const whtRows=(p:WhtParams)=>Object.entries(p).map(([k,v])=>[k,JSON.stringify(v)] as [string,string]);
export const whtFromRows=(rows:{key:string;value:string}[]):WhtParams=>{const o:any={...WHT_DEFAULT};for(const r of rows)o[r.key]=JSON.parse(r.value);return o};
export const validateWht=(p:WhtParams)=>{for(const k of ["prof","contract","nonres"] as const)if(!(p[k]>=0&&p[k]<=100))return `${k} rate must be between 0 and 100.`;if(!(p.threshold>=0))return "Threshold cannot be negative.";if(!(p.dueDay>=1&&p.dueDay<=28))return "Due day must be between 1 and 28.";return ""};
/** gross = this payment, monthGross = payee's total gross in the month INCLUDING this payment, monthWithheld = tax already withheld that month. All KES cents. */
export function whtFor(cat:string,p:WhtParams,gross:number,monthGross:number,monthWithheld:number){
 if(!p.on||cat==="none"||!cat)return {wht:0,rate:0,why:p.on?"":"Withholding switched off in settings"};
 const rate=cat==="prof"?p.prof:cat==="contract"?p.contract:p.nonres;
 if(cat!=="nonres"&&monthGross<=p.threshold)return {wht:0,rate,why:"Payee's total for the month is within the exempt threshold"};
 return {wht:Math.max(0,Math.round(rate/100*monthGross)-monthWithheld),rate,why:""}}
