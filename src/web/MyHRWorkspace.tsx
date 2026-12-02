import React,{useEffect,useState} from "react";
import {webAdminCreate,webAdminRows,webPayrollRows,webMyPermissions,type WebSession} from "./cloud";

const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
const money=(cents:number)=>new Intl.NumberFormat("en-KE",{style:"currency",currency:"KES",maximumFractionDigits:2}).format((Number(cents)||0)/100);

export default function MyHRWorkspace({session}:{session:WebSession}){
 const [employee,setEmployee]=useState<any>(null),[leave,setLeave]=useState<any[]>([]),[slips,setSlips]=useState<any[]>([]);
 const [leaveType,setLeaveType]=useState("Annual"),[fromDate,setFromDate]=useState(today()),[toDate,setToDate]=useState(today()),[reason,setReason]=useState("");
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const load=async()=>{setLoading(true);setError("");try{
  const grants=await webMyPermissions(session);
  if(!["owner","admin"].includes(session.role)&&!grants.includes("self.service"))throw new Error("My HR access has not been granted to this account.");
  const [employees,leaveRows,payslips]=await Promise.all([
   webAdminRows(session,"elitext_hr_employees"),webAdminRows(session,"elitext_hr_leave_requests"),webPayrollRows(session,"elitext_payroll_slips")
  ]);
  const own=employees.find((e:any)=>e.user_id===session.user.id)||null;
  setEmployee(own);
  setLeave(own?leaveRows.filter((x:any)=>x.employee_id===own.id):[]);
  setSlips((own?payslips.filter((x:any)=>x.employee_id===own.id):[]).sort((a:any,b:any)=>String(b.period||"").localeCompare(String(a.period||""))));
 }catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session]);
 const submit=async(e:React.FormEvent)=>{e.preventDefault();if(!employee){setError("Your account is not linked to an employee profile. Ask HR to link it before requesting leave.");return;}setSaving(true);setError("");setNotice("");try{
  if(toDate<fromDate)throw new Error("The leave end date must be on or after the start date.");
  await webAdminCreate(session,"elitext_hr_leave_requests",{employee_id:employee.id,leave_type:leaveType,from_date:fromDate,to_date:toDate,reason:reason.trim(),status:"Pending"});
  setReason("");setNotice("Leave request submitted for approval.");await load();
 }catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>My HR</h2><p>Your employee record, leave requests and approved payslips. Only records linked to your signed-in account are displayed.</p></div><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div>
   {employee?<div className="admin-summary"><div><small>Employee</small><b>{employee.full_name}</b><span>{employee.job_title||"Team member"} · {employee.department||"—"}</span></div><div><small>Employee number</small><b>{employee.employee_number||"—"}</b><span>{employee.employment_type||"—"}</span></div><div><small>Employment status</small><b>{employee.status}</b><span>Started {employee.start_date||"—"}</span></div></div>:<p className="empty">No employee profile is linked to this account yet.</p>}
  </section>
  {employee&&<section className="workspace-card"><div className="workspace-heading"><div><h3>Request leave</h3><p>Requests are sent to HR for approval. Unpaid leave deductions follow the organisation's payroll settings.</p></div></div>
   <form className="workspace-form" onSubmit={submit}><label>Leave type<select value={leaveType} onChange={e=>setLeaveType(e.target.value)}><option>Annual</option><option>Sick</option><option>Compassionate</option><option>Maternity</option><option>Paternity</option><option>Unpaid</option><option>Other</option></select></label><label>From<input type="date" value={fromDate} onChange={e=>setFromDate(e.target.value)} required/></label><label>To<input type="date" min={fromDate} value={toDate} onChange={e=>setToDate(e.target.value)} required/></label><label className="wide-field">Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={2000}/></label><div className="wide-field"><button className="primary-action" disabled={saving||loading}>{saving?"Submitting…":"Submit leave request"}</button></div></form>
  </section>}
  <section className="workspace-card"><div className="workspace-heading"><div><h3>My leave requests</h3><p>{leave.length} request(s)</p></div></div>{!leave.length?<p className="empty">No leave requests recorded.</p>:<div className="table-wrap"><table><thead><tr><th>Type</th><th>Period</th><th>Reason</th><th>Status</th><th>Decision note</th></tr></thead><tbody>{leave.map(x=><tr key={x.id}><td>{x.leave_type}</td><td>{x.from_date} – {x.to_date}</td><td>{x.reason}</td><td>{x.status}</td><td>{x.decision_note||"—"}</td></tr>)}</tbody></table></div>}</section>
  <section className="workspace-card"><div className="workspace-heading"><div><h3>My payslips</h3><p>Approved payroll records linked to your employee profile.</p></div></div>{!slips.length?<p className="empty">No payslips are available yet.</p>:<div className="table-wrap"><table><thead><tr><th>Period</th><th>Gross</th><th>PAYE</th><th>NSSF</th><th>SHIF</th><th>AHL</th><th>Net</th><th>Payment</th></tr></thead><tbody>{slips.map(x=><tr key={x.id}><td>{x.period}</td><td>{money(x.gross_cents)}</td><td>{money(x.paye_cents)}</td><td>{money(x.nssf_cents)}</td><td>{money(x.shif_cents)}</td><td>{money(x.ahl_cents)}</td><td><b>{money(x.net_cents)}</b></td><td>{x.payment_status||"Unpaid"}</td></tr>)}</tbody></table></div>}</section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
 </div>;
}
