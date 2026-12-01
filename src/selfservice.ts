/* Employee self-service (V3.8): an employee signs in and sees only their own payslips, leave, attendance, tax card and shared documents. */
import {q,x,audit,me,allowed} from "./lib";
import {today} from "./calc";
import {leaveYear,requestLeaveCore,leaveTypes} from "./leave";
import {p9Data} from "./tax";
import {docFiles} from "./people";
export async function myEmployee(){if(!me()||!allowed("self.service"))throw new Error("Employee self-service is not available for your account.");
 const e=(await q("SELECT * FROM employees WHERE user_id=? AND archived=0",[me().id]))[0];if(!e)throw new Error("Your sign-in is not linked to an employee record yet. Ask HR to link it (HR & Payroll > Employees > Edit > Sign-in account).");return e}
export async function myProfile(){const e=await myEmployee();return {id:e.id,emp_no:e.emp_no,full_name:e.full_name,job_title:e.job_title,department:e.department,category:e.category,emp_type:e.emp_type,start_date:e.start_date,end_date:e.end_date,status:e.status,email:e.email,phone:e.phone,id_number:e.id_number,kra_pin:e.kra_pin,nssf_no:e.nssf_no,shif_no:e.shif_no,bank_info:e.bank_info,emergency_name:e.emergency_name,emergency_phone:e.emergency_phone}}
/** Only approved or paid payroll is shown, never drafts. */
export async function mySlips(){const e=await myEmployee();return q("SELECT s.*,r.period FROM payslips s JOIN payroll_runs r ON r.id=s.run_id WHERE s.employee_id=? AND r.status IN ('Approved','Paid') ORDER BY r.period DESC",[e.id])}
export async function myLeave(year=new Date().getFullYear()){const e=await myEmployee();const requests=await q("SELECT * FROM leave_requests WHERE employee_id=? ORDER BY from_date DESC,id DESC",[e.id]);
 const types=await leaveTypes(),taken:Record<string,number>={};for(const r of requests.filter((z:any)=>z.status==="Approved"&&z.from_date.startsWith(String(year))))taken[r.type]=(taken[r.type]||0)+r.days;
 return {year:await leaveYear(e.id,year),requests,types,taken}}
export async function requestMyLeave(f:any){const e=await myEmployee();return requestLeaveCore({...f,employee_id:e.id},me().username)}
export async function withdrawMyLeave(id:number){const e=await myEmployee(),l=(await q("SELECT * FROM leave_requests WHERE id=? AND employee_id=?",[id,e.id]))[0];if(!l)throw new Error("Request not found.");if(!["Pending","Approved"].includes(l.status))throw new Error("This request cannot be withdrawn.");
 if(l.status==="Approved"&&l.from_date<=today())throw new Error("Leave that has already started cannot be withdrawn here. Ask HR.");await x("UPDATE leave_requests SET status='Cancelled',decision_note=COALESCE(decision_note||' | ','')||'Withdrawn by employee' WHERE id=?",[id]);await audit("withdraw","leave",id,l.type)}
export async function myAttendance(month=today().slice(0,7)){const e=await myEmployee();const rows=await q("SELECT date,status,note FROM attendance WHERE employee_id=? AND substr(date,1,7)=? ORDER BY date",[e.id,month]);const c:Record<string,number>={};rows.forEach((r:any)=>c[r.status]=(c[r.status]||0)+1);return {rows,counts:c}}
export async function myDocs(){const e=await myEmployee();const docs=await q("SELECT * FROM employee_docs WHERE employee_id=? AND shared=1 ORDER BY id DESC",[e.id]);for(const d of docs as any[])d.files=await docFiles(d.id);return docs}
export async function myP9(year:number){const e=await myEmployee();return p9Data(e.id,year)}
