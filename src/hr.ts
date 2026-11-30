import {q,x,xs,audit,me,allowed,nextNo,releaseNo} from "./lib";
import {levelsFor} from "./policy";
import {requestLeaveCore,hrSetting} from "./leave";
import {holidaySet,workingDays} from "./holidays";
import {addHistory} from "./people";
import {compute,rowsToParams,paramsToRows,validateParams,Params,lastDay,weekdays,prorate} from "./payroll";
import {toCents,today} from "./calc";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
export const CATS=["Secretary / admin","Writer (employee)","Supervisor / manager","Other"];export const ETYPES=["Permanent","Contract","Temporary","Probation"];export const ESTAT=["Active","On leave","Suspended","Terminated"];
export const LEAVE=["Annual","Sick","Maternity","Paternity","Compassionate","Unpaid","Other"];
const BASE=["full_name","job_title","department","category","emp_type","start_date","end_date","status","user_id","annual_leave_days"];
const SENS=["id_number","kra_pin","nssf_no","shif_no","email","phone","bank_info","emergency_name","emergency_phone","notes"];
const PAYC=["resident","insurance_cents","other_ded_cents","paye_exempt","nssf_exempt","shif_exempt","ahl_exempt"];
export async function saveEmployee(f:any,id?:number){must("hr.edit");const name=(f.full_name||"").trim();if(!name)throw new Error("Full name is required.");if(!f.start_date)throw new Error("Start date is required.");
 const val=(c:string):any=>c==="insurance_cents"?toCents(f.insurance):c==="other_ded_cents"?toCents(f.other_ded):c==="resident"?(+f.resident?1:0):c==="full_name"?name:(String(f[c]??"").trim()||null);
 const cols=[...BASE,...(allowed("hr.sensitive")?SENS:[]),...(allowed("hr.salary")?PAYC:[])];let eid=id;
 if(f.status==="Terminated"&&!f.end_date)throw new Error("Enter the last working day (end date) when ending employment, so the final pay can be calculated.");
 if(f.end_date&&f.end_date<f.start_date)throw new Error("The end date is before the start date.");
 if(f.user_id&&(await q("SELECT 1 FROM employees WHERE user_id=? AND id<>?",[+f.user_id,id||0])).length)throw new Error("That sign-in account is already linked to another employee.");
 if(id){const b=(await q("SELECT * FROM employees WHERE id=?",[id]))[0],before:any={},after:any={};for(const c of cols)if(String(b[c]??"")!==String(val(c)??"")){before[c]=b[c];after[c]=val(c)}
  await x(`UPDATE employees SET ${cols.map(c=>c+"=?").join(",")} WHERE id=?`,[...cols.map(val),id]);await audit("update","employee",id,name,before,after);
  const today0=today(),eff=(after.end_date||f.end_date)||today0;
  if("job_title" in after)await addHistory(id,{kind:"Role change",effective_from:today0,job_title:after.job_title,department:val("department"),emp_type:val("emp_type"),note:`Job title: ${before.job_title||"none"} → ${after.job_title||"none"}`},true);
  if("department" in after)await addHistory(id,{kind:"Transfer",effective_from:today0,job_title:val("job_title"),department:after.department,note:`Department: ${before.department||"none"} → ${after.department||"none"}`},true);
  if("emp_type" in after)await addHistory(id,{kind:"Employment type change",effective_from:today0,emp_type:after.emp_type,note:`${before.emp_type} → ${after.emp_type}`},true);
  if("status" in after)await addHistory(id,{kind:after.status==="Terminated"?"Termination":before.status==="Terminated"?"Rehire":"Status change",effective_from:after.status==="Terminated"?eff:today0,note:`${before.status} → ${after.status}${after.status==="Terminated"&&f.end_date?`; last working day ${f.end_date}`:""}`},true);
  else if("end_date" in after)await addHistory(id,{kind:"Status change",effective_from:today0,note:`End date set to ${after.end_date||"none"}`},true)}
 else{const no=await nextNo("EMP","EMP");try{eid=(await x(`INSERT INTO employees(emp_no,${cols.join(",")}) VALUES(?,${cols.map(()=>"?").join(",")})`,[no,...cols.map(val)])).lastInsertId;await audit("create","employee",eid,`${no} ${name}`);await addHistory(eid!,{kind:"Hired",effective_from:f.start_date,job_title:val("job_title"),department:val("department"),emp_type:val("emp_type"),note:"Joined"},true)}catch(e){await releaseNo("EMP",no);throw e}}
 if(!id&&allowed("hr.salary")&&+f.basic>0)await setComp(eid!,{effective_from:f.start_date,basic:f.basic,allowances:f.allowances,note:"Initial salary"});
 if(f.writer_id!==undefined&&allowed("writers.edit"))await xs("UPDATE writers SET employee_id=CASE WHEN id=? THEN ? ELSE NULL END WHERE id=? OR employee_id=?",[+f.writer_id||0,eid,+f.writer_id||0,eid]);return eid as number}
export async function setComp(id:number,f:any){must("hr.salary");if(!f.effective_from)throw new Error("Enter the effective date.");const b=toCents(f.basic),a=toCents(f.allowances);if(!(b>0))throw new Error("Basic salary must be above 0.");
 const old=(await compAt(id,"9999-12-31")),r=await x("INSERT INTO employee_comp(employee_id,effective_from,basic_cents,allowances_cents,note,created_by) VALUES(?,?,?,?,?,?)",[id,f.effective_from,b,a,f.note||null,me().username]);
 await audit("salary change","employee",id,f.note||"",old?{basic:old.basic_cents,allowances:old.allowances_cents}:null,{basic:b,allowances:a,from:f.effective_from});return r.lastInsertId}
export const compAt=async(id:number,date:string)=>(await q("SELECT * FROM employee_comp WHERE employee_id=? AND effective_from<=? ORDER BY effective_from DESC,id DESC LIMIT 1",[id,date]))[0];
export async function markAttendance(date:string,emp:number,status:string){must("hr.edit");if(!status){await x("DELETE FROM attendance WHERE employee_id=? AND date=?",[emp,date]);return}await x("INSERT INTO attendance(employee_id,date,status) VALUES(?,?,?) ON CONFLICT(employee_id,date) DO UPDATE SET status=excluded.status",[emp,date,status])}
export {leaveBalance} from "./leave";
export async function requestLeave(f:any){must("hr.edit");return requestLeaveCore(f)}
export async function decideLeave(id:number,approve:boolean,note:string){must("hr.approve");const l=(await q("SELECT * FROM leave_requests WHERE id=?",[id]))[0];if(!l||l.status!=="Pending")throw new Error("Only pending requests can be decided.");if(!approve&&!(note||"").trim())throw new Error("Please give a reason for rejecting.");
 if(!me().admin&&(await q("SELECT 1 FROM employees WHERE id=? AND user_id=?",[l.employee_id,me().id])).length)throw new Error("You cannot decide your own leave request. Ask another approver.");
 await x("UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_note=? WHERE id=?",[approve?"Approved":"Rejected",me().username,new Date().toISOString(),note||null,id]);await audit(approve?"approve":"reject","leave",id,note||"")}
export async function addPerformance(f:any){must("hr.edit");if(!f.employee_id||!(f.note||"").trim())throw new Error("Choose the employee and write a note.");await x("INSERT INTO performance_reviews(employee_id,date,kind,rating,note,by_user) VALUES(?,?,?,?,?,?)",[+f.employee_id,f.date||today(),f.kind,f.rating?+f.rating:null,f.note.trim(),me().username])}
export async function addDoc(f:any){must("hr.edit");if(!(f.title||"").trim())throw new Error("Enter a title.");const r=await x("INSERT INTO employee_docs(employee_id,kind,title,issued,expires,reference,note,shared) VALUES(?,?,?,?,?,?,?,?)",[+f.employee_id,f.kind,f.title.trim(),f.issued||null,f.expires||null,f.reference||null,f.note||null,f.kind==="Warning"||f.shared===0?0:1]);await audit("add document","employee",f.employee_id,`${f.kind}: ${f.title}`);return r.lastInsertId as number}
/* ---------- payroll configuration ---------- */
export async function loadParams(period:string){const from=(await q("SELECT MAX(effective_from) f FROM payroll_params WHERE effective_from<=?",[period+"-01"]))[0].f;if(!from)throw new Error("No payroll rates are configured for this period. Add them under Payroll > Statutory settings.");
 return {p:rowsToParams(await q("SELECT key,value FROM payroll_params WHERE effective_from=?",[from])),from:from as string}}
export async function savePayrollParams(eff:string,p:Params,reason:string){must("payroll.config");if(!eff)throw new Error("Enter the effective date.");if(!(reason||"").trim())throw new Error("Give a reason for the change (kept in the audit trail).");const bad=validateParams(p);if(bad)throw new Error(bad);
 if((await q("SELECT 1 FROM payroll_runs WHERE params_from=? AND status IN ('Approved','Paid')",[eff])).length)throw new Error("These rates were used by an approved payroll. Choose a new effective date instead.");
 const old=(await q("SELECT key,value FROM payroll_params WHERE effective_from=?",[eff])).length?rowsToParams(await q("SELECT key,value FROM payroll_params WHERE effective_from=?",[eff])):null;
 await x("DELETE FROM payroll_params WHERE effective_from=?",[eff]);for(const [k,v] of paramsToRows(p))await x("INSERT INTO payroll_params(effective_from,key,value) VALUES(?,?,?)",[eff,k,v]);
 await audit("payroll settings","payroll",eff,reason,old,p)}
/* ---------- payroll runs ---------- */
const SL=["basic_cents","allowances_cents","piece_cents","bonus_cents","overtime_cents","gross_cents","nssf_cents","nssf_er_cents","shif_cents","ahl_cents","ahl_er_cents","nita_cents","taxable_cents","tax_cents","relief_cents","paye_cents","other_ded_cents","net_cents","employer_cost_cents","flags"];
const calc=(e:any,v:any,p:Params,extra:string[]=[])=>{const r=compute({basic:v.basic,allowances:v.allowances,piece:v.piece,bonus:v.bonus,overtime:v.overtime,otherDed:v.otherDed,insurance:e.insurance_cents,resident:!!e.resident,exempt:{paye:e.paye_exempt,nssf:e.nssf_exempt,shif:e.shif_exempt,ahl:e.ahl_exempt}},p);
 return [v.basic,v.allowances,v.piece,v.bonus,v.overtime,r.gross,r.nssf,r.nssfEr,r.shif,r.ahl,r.ahlEr,r.nita,r.taxable,r.tax,r.relief,r.paye,r.otherDed,r.net,r.employerCost,JSON.stringify([...extra,...r.flags])]};
async function undoRun(run:number){await xs("UPDATE writer_earnings SET payroll_slip_id=NULL WHERE payroll_slip_id IN (SELECT id FROM payslips WHERE run_id=?)",[run]);await x("DELETE FROM payslips WHERE run_id=?",[run]);await x("DELETE FROM payroll_runs WHERE id=?",[run])}
export async function prepareRun(period:string){must("payroll.prepare");if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw new Error("Use the format YYYY-MM.");
 if((await q("SELECT 1 FROM payroll_runs WHERE period=?",[period])).length)throw new Error("A payroll run already exists for "+period+".");
 const {p,from}=await loadParams(period),ps=period+"-01",end=lastDay(period),basis=(await hrSetting("proration_basis"))==="working"?"working":"calendar",ded=(await hrSetting("deduct_unpaid_leave"))==="1",hol=await holidaySet(ps,end);
 // leavers are paid up to their last day, so terminated staff with an end date in or after this month are included
 const emps=await q("SELECT * FROM employees WHERE archived=0 AND (status IN ('Active','On leave') OR (status='Terminated' AND end_date IS NOT NULL)) AND start_date<=? AND (end_date IS NULL OR end_date>=?)",[end,ps]);if(!emps.length)throw new Error("There are no active employees to pay for this period.");
 const run=(await x("INSERT INTO payroll_runs(period,status,params_from,prepared_by,prepared_at) VALUES(?,'Draft',?,?,?)",[period,from,me().username,new Date().toISOString()])).lastInsertId as number,skipped:string[]=[];
 try{for(const e of emps){const comps=(await q("SELECT effective_from `from`,basic_cents basic,allowances_cents allow FROM employee_comp WHERE employee_id=? AND effective_from<=? ORDER BY effective_from,id",[e.id,end])) as any[],
   w=(await q("SELECT id FROM writers WHERE employee_id=?",[e.id]))[0],earns=w?await q("SELECT id,gross_cents+bonus_cents v FROM writer_earnings WHERE writer_id=? AND status='Approved' AND payroll_slip_id IS NULL",[w.id]):[],piece=earns.reduce((s:number,r:any)=>s+r.v,0);
  const eFrom=e.start_date>ps?e.start_date:ps,eTo=e.end_date&&e.end_date<end?e.end_date:end;let unpaid=0;
  if(ded)for(const l of await q("SELECT l.from_date,l.to_date FROM leave_requests l JOIN leave_types t ON t.type=l.type WHERE l.employee_id=? AND l.status='Approved' AND t.paid=0 AND l.from_date<=? AND l.to_date>=?",[e.id,eTo,eFrom])){const a=l.from_date>eFrom?l.from_date:eFrom,b=l.to_date<eTo?l.to_date:eTo;unpaid+=workingDays(a,b,hol)}
  const pr=prorate({period,start:e.start_date,end:e.end_date,comps,basis,holidays:hol,unpaidDays:unpaid});
  if((pr.none||!comps.length)&&!piece){skipped.push(e.full_name);continue}
  const extra:string[]=[];if(pr.note&&comps.length&&!pr.none)extra.push(pr.note);
  const ce=(await q("SELECT end_date FROM employee_contracts WHERE employee_id=? AND status='Active' AND end_date IS NOT NULL AND end_date<? ORDER BY end_date DESC LIMIT 1",[e.id,end]))[0];if(ce)extra.push(`Contract ended ${ce.end_date} and has not been renewed or closed. Check before paying.`);
  const vals=calc(e,{basic:comps.length?pr.basic:0,allowances:comps.length?pr.allow:0,piece,bonus:0,overtime:0,otherDed:e.other_ded_cents},p,extra),
   slip=(await x(`INSERT INTO payslips(run_id,employee_id,${SL.join(",")}) VALUES(?,?,${SL.map(()=>"?").join(",")})`,[run,e.id,...vals])).lastInsertId;
  if(comps.length&&!pr.none)await x("UPDATE payslips SET days_paid=?,days_basis=?,unpaid_leave_days=?,proration_note=? WHERE id=?",[pr.paid,pr.den,pr.unpaidDays,pr.partial?pr.note:null,slip]);
  for(const r of earns)await xs("UPDATE writer_earnings SET payroll_slip_id=? WHERE id=?",[slip,r.id])}}
 catch(er){await undoRun(run);throw er}
 await audit("prepare","payroll run",run,period);return {id:run,skipped}}
export async function adjustSlip(id:number,a:{bonus:any;overtime:any;other:any}){must("payroll.prepare");const s=(await q("SELECT s.*,r.period,r.status rs FROM payslips s JOIN payroll_runs r ON r.id=s.run_id WHERE s.id=?",[id]))[0];if(!s||s.rs!=="Draft")throw new Error("Only draft payroll can be adjusted.");
 const e=(await q("SELECT * FROM employees WHERE id=?",[s.employee_id]))[0],{p}=await loadParams(s.period),v=calc(e,{basic:s.basic_cents,allowances:s.allowances_cents,piece:s.piece_cents,bonus:toCents(a.bonus),overtime:toCents(a.overtime),otherDed:toCents(a.other)},p);
 await x(`UPDATE payslips SET ${SL.map(c=>c+"=?").join(",")} WHERE id=?`,[...v,id]);await audit("adjust","payslip",id,e.full_name,{bonus:s.bonus_cents,overtime:s.overtime_cents,other:s.other_ded_cents},{bonus:toCents(a.bonus),overtime:toCents(a.overtime),other:toCents(a.other)})}
const getRun=async(id:number)=>{const r=(await q("SELECT * FROM payroll_runs WHERE id=?",[id]))[0];if(!r)throw new Error("Payroll run not found.");return r};
export async function reviewRun(id:number){must("payroll.prepare");const r=await getRun(id);if(r.status!=="Draft")throw new Error("Only draft payroll can be reviewed.");
 const net=(await q("SELECT COALESCE(SUM(net_cents),0) n FROM payslips WHERE run_id=?",[id]))[0].n,lv=await levelsFor("payroll",net);
 await x("UPDATE payroll_runs SET status=?,reviewed_by=?,reviewed_at=?,required_levels=?,current_level=0 WHERE id=?",[lv===0?"Approved":"Reviewed",me().username,new Date().toISOString(),Math.max(1,lv),id]);
 if(lv===0)await x("UPDATE payroll_runs SET approved_by='system',approved_at=? WHERE id=?",[new Date().toISOString(),id]);await audit("review","payroll run",id,r.period)}
/** Multi-level approval: with 2 levels the first needs payroll.approve_l1 (or payroll.approve) and the last needs payroll.approve. With 1 level payroll.approve approves alone. */
export async function approveRun(id:number){const r=await getRun(id);if(r.status!=="Reviewed")throw new Error("Payroll must be reviewed before it can be approved.");
 const level=r.current_level+1,req=Math.max(1,r.required_levels),u=me();
 if(!(level<req?allowed("payroll.approve")||allowed("payroll.approve_l1"):allowed("payroll.approve")))throw new Error(level>=req&&req>1?"This payroll needs final (administrator) approval.":"Permission denied (payroll.approve). Ask the administrator for access.");
  if(!u.admin&&(await q("SELECT 1 FROM approval_steps WHERE kind='payroll' AND ref_id=? AND by_user=? AND decision='Approved'",[id,u.username])).length)throw new Error("Each approval level needs a different approver.");
 await x("INSERT INTO approval_steps(kind,ref_id,level,decision,by_user) VALUES('payroll',?,?,'Approved',?)",[id,level,u.username]);
 if(level>=req)await x("UPDATE payroll_runs SET status='Approved',current_level=?,approved_by=?,approved_at=? WHERE id=?",[level,u.username,new Date().toISOString(),id]);else await x("UPDATE payroll_runs SET current_level=? WHERE id=?",[level,id]);
 await audit("approve","payroll run",id,`${r.period} level ${level} of ${req}`)}
export async function deleteDraftRun(id:number){must("payroll.prepare");const r=await getRun(id);if(r.status!=="Draft")throw new Error("Only draft payroll can be deleted.");await undoRun(id);await audit("delete draft","payroll run",id,r.period)}
async function payOne(s:any,ref:string,date:string){await x("UPDATE payslips SET status='Paid',paid_at=?,pay_ref=? WHERE id=?",[date,ref,s.id]);
 for(const e of await q("SELECT id FROM writer_earnings WHERE payroll_slip_id=?",[s.id]))await xs("UPDATE writer_earnings SET status='Paid',paid_at=?,pay_ref=? WHERE id=?",[date,`PAYROLL-${s.id}-${e.id}`,e.id]);
 if(!(await q("SELECT 1 FROM payslips WHERE run_id=? AND status='Unpaid'",[s.run_id])).length)await x("UPDATE payroll_runs SET status='Paid' WHERE id=?",[s.run_id]);await audit("pay","payslip",s.id,`${s.net_cents/100} ref ${ref}`)}
export async function paySlip(id:number,ref:string,date:string){must("payroll.pay");const s=(await q("SELECT s.*,r.status rs FROM payslips s JOIN payroll_runs r ON r.id=s.run_id WHERE s.id=?",[id]))[0];if(!s||!["Approved","Paid"].includes(s.rs))throw new Error("Payroll must be approved before salaries are paid.");if(s.status!=="Unpaid")throw new Error("Already paid.");if(!(ref||"").trim())throw new Error("Enter the payment reference.");if(!date)throw new Error("Enter the date.");
 try{await payOne(s,ref.trim(),date)}catch(e:any){throw new Error(String(e?.message||e).includes("UNIQUE")?"That reference was already used.":e)}}
export async function payAll(runId:number,prefix:string,date:string){must("payroll.pay");const r=await getRun(runId);if(r.status!=="Approved")throw new Error("Payroll must be approved first.");if(!(prefix||"").trim())throw new Error("Enter a reference prefix.");
 for(const s of await q("SELECT s.*,e.emp_no FROM payslips s JOIN employees e ON e.id=s.employee_id WHERE s.run_id=? AND s.status='Unpaid'",[runId]))await payOne(s,`${prefix.trim()}-${s.emp_no}`,date)}
export async function recordRemittance(runId:number,ref:string,date:string){must("payroll.pay");const r=await getRun(runId);if(!["Approved","Paid"].includes(r.status))throw new Error("Payroll must be approved first.");if(r.remitted_at)throw new Error("Statutory remittance already recorded.");if(!(ref||"").trim()||!date)throw new Error("Enter the reference and date.");
 await x("UPDATE payroll_runs SET remitted_at=?,remit_ref=? WHERE id=?",[date,ref.trim(),runId]);await audit("statutory remittance","payroll run",runId,ref.trim())}
/* ---------- reports ---------- */
export const PRREPORTS=["Payroll register","Statutory remittances","Unpaid salaries","Employer cost by month"];
export async function payrollReport(kind:string,period:string){const m=(c:number)=>c/100;let rows:any[]=[];
 if(kind==="Payroll register")for(const s of await q("SELECT s.*,e.emp_no,e.full_name FROM payslips s JOIN payroll_runs r ON r.id=s.run_id JOIN employees e ON e.id=s.employee_id WHERE r.period=? ORDER BY e.full_name",[period]))rows.push({"Emp no":s.emp_no,Employee:s.full_name,Gross:m(s.gross_cents),NSSF:m(s.nssf_cents),SHIF:m(s.shif_cents),"Housing levy":m(s.ahl_cents),PAYE:m(s.paye_cents),Other:m(s.other_ded_cents),Net:m(s.net_cents),"Employer cost":m(s.employer_cost_cents),Status:s.status});
 else if(kind==="Statutory remittances")for(const r of await q("SELECT r.period,r.remitted_at,r.remit_ref,SUM(paye_cents) p,SUM(nssf_cents+nssf_er_cents) n,SUM(shif_cents) sh,SUM(ahl_cents+ahl_er_cents) a,SUM(nita_cents) ni FROM payroll_runs r JOIN payslips s ON s.run_id=r.id WHERE r.status IN ('Approved','Paid') GROUP BY r.id ORDER BY r.period DESC")){const [y,mo]=r.period.split("-").map(Number),due=`${mo===12?y+1:y}-${String(mo===12?1:mo+1).padStart(2,"0")}-09`;
  rows.push({Period:r.period,PAYE:m(r.p),"NSSF (both)":m(r.n),SHIF:m(r.sh),"Housing levy (both)":m(r.a),NITA:m(r.ni),Total:m(r.p+r.n+r.sh+r.a+r.ni),Due:due,Remitted:r.remitted_at?`${r.remitted_at} ${r.remit_ref}`:(due<today()?"OVERDUE":"Pending")})}
 else if(kind==="Unpaid salaries")for(const s of await q("SELECT r.period,e.full_name,s.net_cents FROM payslips s JOIN payroll_runs r ON r.id=s.run_id JOIN employees e ON e.id=s.employee_id WHERE s.status='Unpaid' AND r.status='Approved' ORDER BY r.period,e.full_name"))rows.push({Period:s.period,Employee:s.full_name,"Net pay owed":m(s.net_cents)});
 else for(const r of await q("SELECT r.period,r.status,COUNT(*) n,SUM(gross_cents) g,SUM(employer_cost_cents) c,SUM(net_cents) net FROM payroll_runs r JOIN payslips s ON s.run_id=r.id GROUP BY r.id ORDER BY r.period DESC"))rows.push({Period:r.period,Status:r.status,Employees:r.n,Gross:m(r.g),"Net pay":m(r.net),"Total employer cost":m(r.c)});
 return rows}
