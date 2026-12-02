/* Leave policy, carry-over and balances (V3.8). */
import {q,x,audit,me,allowed} from "./lib";
import {today} from "./calc";
import {lastDay} from "./payroll";
import {holidaySet,workingDays,calendarDays} from "./holidays";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
export const HR_DEFAULTS:Record<string,string>={leave_annual_days:"21",leave_carry_max:"0",leave_carry_expiry_months:"0",leave_prorate_first_year:"0",proration_basis:"calendar",deduct_unpaid_leave:"1"};
export async function hrSetting(key:string,def?:string){const r=(await q("SELECT value FROM hr_settings WHERE key=?",[key]))[0];return r?r.value as string:(def??HR_DEFAULTS[key]??"")}
export async function setHrSetting(key:string,value:string){if(!allowed("hr.approve")&&!allowed("payroll.config"))throw new Error("Permission denied (hr.approve). Ask the administrator for access.");
 if(!(key in HR_DEFAULTS))throw new Error("Unknown setting.");const v=String(value).trim();
 if(["leave_carry_max","leave_carry_expiry_months"].includes(key)&&!(+v>=0&&+v<=(key==="leave_carry_max"?365:12)))throw new Error(key==="leave_carry_max"?"Carry-over days must be between 0 and 365.":"Expiry must be 0 (never) to 12 months.");
 if(key==="leave_annual_days"&&!(+v>=1&&+v<=60))throw new Error("Annual leave must be between 1 and 60 days.");
 if(key==="proration_basis"&&!["calendar","working"].includes(v))throw new Error("Choose calendar or working days.");if(["leave_prorate_first_year","deduct_unpaid_leave"].includes(key)&&!["0","1"].includes(v))throw new Error("Choose on or off.");
 const old=await hrSetting(key);await x("INSERT INTO hr_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[key,v]);if(key==="proration_basis"||key==="deduct_unpaid_leave"){const effective=(await q("SELECT COALESCE(MAX(effective_from),'2026-02-01') effective_from FROM payroll_params"))[0].effective_from;const payrollKey=key==="proration_basis"?"prorationBasis":"deductUnpaidLeave";const payrollValue=JSON.stringify(key==="proration_basis"?v:v==="1");await x("INSERT OR REPLACE INTO payroll_params(effective_from,key,value) VALUES(?,?,?)",[effective,payrollKey,payrollValue]);}await audit("hr setting","hr",key,"",old,v)}
export type LType={type:string;days_per_year:number|null;paid:number;calendar:number};
export const leaveTypes=()=>q("SELECT * FROM leave_types ORDER BY CASE type WHEN 'Annual' THEN 0 ELSE 1 END,type") as Promise<LType[]>;
export async function saveLeaveType(type:string,days:any,paid:number,calendar:number){must("hr.approve");const d=String(days??"").trim()===""?null:+days;if(d!==null&&!(d>=0&&d<=366))throw new Error("Days per year must be between 0 and 366, or blank for no limit.");
 if(type==="Annual"&&d!==null)throw new Error("Annual leave days are set below (or per employee).");if(type!=="Unpaid"&&!paid)throw new Error("V14 shared payroll treats only the Unpaid leave type as unpaid. Keep other leave types paid.");const o=(await q("SELECT * FROM leave_types WHERE type=?",[type]))[0];if(!o)throw new Error("Unknown leave type.");
 await x("UPDATE leave_types SET days_per_year=?,paid=?,calendar=? WHERE type=?",[d,paid?1:0,calendar?1:0,type]);await audit("leave type","hr",type,"",o,{days:d,paid,calendar})}
const baseEntitlement=async(emp:any)=>{if(emp.annual_leave_days!=null)return +emp.annual_leave_days;const h=(await q("SELECT value FROM hr_settings WHERE key='leave_annual_days'"))[0]||(await q("SELECT value FROM business_settings WHERE key='leave_annual_days'"))[0];return h?+h.value||21:21};
/** Days of leave of one type taken in a year (approved), counted by the year the leave starts. */
const usedIn=async(emp:number,type:string,y:number,upTo?:string)=>+(await q("SELECT COALESCE(SUM(days),0) d FROM leave_requests WHERE employee_id=? AND type=? AND status='Approved' AND substr(from_date,1,4)=? AND (? IS NULL OR from_date<=?)",[emp,type,String(y),upTo??null,upTo??null]))[0].d;
export type LeaveYear={year:number;entitled:number;carryIn:number;lapsed:number;used:number;pending:number;balance:number;expiry:string|null;maxCarry:number};
/** Annual-leave position for a year as at a date. Carried-over days come from last year's unused balance, capped by the carry limit,
 *  are used first, and lapse if not used by the expiry month. */
export async function leaveYear(empId:number,year:number,asOf=today()):Promise<LeaveYear>{
 const emp=(await q("SELECT id,start_date,end_date,annual_leave_days FROM employees WHERE id=?",[empId]))[0];if(!emp)throw new Error("Employee not found.");
 const maxCarry=+(await hrSetting("leave_carry_max")),expM=Math.min(12,+(await hrSetting("leave_carry_expiry_months"))),pro=(await hrSetting("leave_prorate_first_year"))==="1",base=await baseEntitlement(emp),sy=+emp.start_date.slice(0,4);
 const entitledFor=(y:number)=>{if(!pro||y!==sy)return base;const sm=+emp.start_date.slice(5,7),sd=+emp.start_date.slice(8,10),months=12-sm+1-(sd>15?1:0);return Math.round(base*Math.max(0,months)/12*2)/2};
 const expiryOf=(y:number)=>expM>0?lastDay(`${y}-${String(expM).padStart(2,"0")}`):null;
 const compute=async(y:number,at:string,carryIn:number)=>{const used=await usedIn(empId,"Annual",y),ex=expiryOf(y),before=ex?await usedIn(empId,"Annual",y,ex):used,carryUsed=Math.min(carryIn,before),lapsed=ex&&at>ex?carryIn-carryUsed:0;return {used,ex,lapsed}};
 let carry=0;const first=Math.max(sy,year-30);
 for(let y=first;y<year;y++){const c=await compute(y,`${y}-12-31`,carry),close=entitledFor(y)+carry-c.lapsed-c.used;carry=maxCarry>0?Math.min(maxCarry,Math.max(0,close)):0}
 const c=await compute(year,asOf,carry),ent=entitledFor(year);
 const pending=+(await q("SELECT COALESCE(SUM(days),0) d FROM leave_requests WHERE employee_id=? AND type='Annual' AND status='Pending' AND substr(from_date,1,4)=?",[empId,String(year)]))[0].d;
 return {year,entitled:ent,carryIn:carry,lapsed:c.lapsed,used:c.used,pending,balance:ent+carry-c.lapsed-c.used,expiry:c.ex,maxCarry}}
/** Compatible with V3.7: `entitled` includes usable carried-over days, so entitled - used is the days left. */
export async function leaveBalance(emp:number,year=new Date().getFullYear()){const y=await leaveYear(emp,year);return {entitled:y.entitled+y.carryIn-y.lapsed,used:y.used,carried:y.carryIn-y.lapsed,detail:y}}
/** Days a leave request uses: calendar days for types counted that way (maternity, paternity), otherwise working days without weekends and public holidays. */
export async function leaveDays(type:string,from:string,to:string){const t=(await q("SELECT * FROM leave_types WHERE type=?",[type]))[0];return t&&t.calendar?calendarDays(from,to):workingDays(from,to,await holidaySet(from,to))}
export async function checkLeave(f:{employee_id:any;type:string;from_date:string;to_date:string},ignoreId?:number){
 if(!f.employee_id||!f.from_date||!f.to_date)throw new Error("Choose the employee and dates.");if(f.to_date<f.from_date)throw new Error("The end date is before the start date.");
 const emp=(await q("SELECT id,start_date,end_date FROM employees WHERE id=?",[+f.employee_id]))[0];if(!emp)throw new Error("Employee not found.");
 if(f.from_date<emp.start_date)throw new Error("Leave cannot start before the employee's start date.");
 const t=(await q("SELECT * FROM leave_types WHERE type=?",[f.type]))[0];if(!t)throw new Error("Choose a leave type.");
 const days=await leaveDays(f.type,f.from_date,f.to_date);if(!days)throw new Error("The selected dates contain no working days (weekends and public holidays are not counted).");
 if((await q("SELECT 1 FROM leave_requests WHERE employee_id=? AND status IN ('Pending','Approved') AND from_date<=? AND to_date>=? AND id<>?",[+f.employee_id,f.to_date,f.from_date,ignoreId||0])).length)throw new Error("This overlaps an existing leave request.");
 const y=+f.from_date.slice(0,4);
 if(f.type==="Annual"){const b=await leaveYear(+f.employee_id,y,f.from_date);if(days>b.balance-b.pending+0.0001)throw new Error(`Annual leave balance is ${Math.max(0,b.balance-b.pending)} day(s)${b.carryIn?` (including ${b.carryIn-b.lapsed} carried over)`:""}; you requested ${days}.`)}
 else if(t.days_per_year!=null){const used=await usedIn(+f.employee_id,f.type,y),pend=+(await q("SELECT COALESCE(SUM(days),0) d FROM leave_requests WHERE employee_id=? AND type=? AND status='Pending' AND substr(from_date,1,4)=?",[+f.employee_id,f.type,String(y)]))[0].d;
  if(used+pend+days>t.days_per_year+0.0001)throw new Error(`${f.type} leave is limited to ${t.days_per_year} day(s) a year; ${used+pend} already taken or requested, and you asked for ${days}.`)}
 return days}
export async function requestLeaveCore(f:any,by?:string){const days=await checkLeave(f);
 const r=await x("INSERT INTO leave_requests(employee_id,type,from_date,to_date,days,reason,requested_by) VALUES(?,?,?,?,?,?,?)",[+f.employee_id,f.type,f.from_date,f.to_date,days,f.reason||null,me().username]);await audit("request","leave",r.lastInsertId,`${days} days ${f.type}${by?` (by ${by})`:""}`);return r.lastInsertId as number}
/** Leave balances for everyone (report). */
export async function balancesReport(year:number,asOf=today()){const rows:any[]=[];for(const e of await q("SELECT id,emp_no,full_name FROM employees WHERE archived=0 AND status IN ('Active','On leave','Suspended') ORDER BY full_name")){const b=await leaveYear(e.id,year,asOf);
 rows.push({"Emp no":e.emp_no,Employee:e.full_name,"Entitled (days)":b.entitled,"Carried in (days)":b.carryIn,"Lapsed (days)":b.lapsed,"Taken (days)":b.used,"Pending (days)":b.pending,"Balance (days)":b.balance})}return rows}
