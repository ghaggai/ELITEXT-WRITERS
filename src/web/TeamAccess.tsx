import React,{useEffect,useState} from "react";
import {webTeamMembers,webMemberPermissions,webSetMemberPermission,webSetMemberDisplayName,type TeamPermission,type WebSession} from "./cloud";
const permissionOptions:{id:TeamPermission;label:string;description:string}[]=[
 {id:"orders.view_all",label:"View all orders",description:"See every order header, not only assigned orders"},
 {id:"orders.assign",label:"Assign orders",description:"Reassign orders currently assigned to you; owners and administrators can assign any order to an active member"},
 {id:"orders.update_stage",label:"Update production stages",description:"Move assigned orders through the production workflow"},
 {id:"finance.view",label:"View finance",description:"Read invoices, payments, suppliers and expenses"},
 {id:"finance.manage",label:"Manage finance",description:"Create invoices, record payments and manage expenses"},
 {id:"hr.view",label:"View HR",description:"Read the employee directory and leave requests"},
 {id:"hr.manage",label:"Manage HR",description:"Manage employee records and approve leave requests"},
 {id:"accounting.view",label:"View accounting",description:"Read the general ledger and financial statements"},
 {id:"accounting.post",label:"Post journals",description:"Create balanced, immutable accounting journal entries"},
 {id:"accounting.manage",label:"Manage accounting",description:"Manage the chart of accounts, exchange rates and accounting periods"},
 {id:"payroll.view",label:"View payroll",description:"View approved payroll runs and payslips"},
 {id:"payroll.prepare",label:"Prepare payroll",description:"Prepare and review payroll runs"},
 {id:"payroll.approve",label:"Approve payroll",description:"Approve payroll runs"},
 {id:"payroll.approve_l1",label:"First-level payroll approval",description:"Complete first-level approval where two approvals are required"},
 {id:"payroll.pay",label:"Record payroll payments",description:"Record salary payments and statutory remittances"},
 {id:"payroll.config",label:"Configure payroll",description:"Manage statutory parameters and effective dates"}
];
export default function TeamAccess({session}:{session:WebSession}){
 const [members,setMembers]=useState<any[]>([]),[permissions,setPermissions]=useState<any[]>([]);
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [names,setNames]=useState<Record<string,string>>({});
 const load=async()=>{setLoading(true);setError("");try{const [m,p]=await Promise.all([webTeamMembers(session),webMemberPermissions(session)]);setMembers(m);setNames(Object.fromEntries(m.map((member:any)=>[member.user_id,member.display_name||""])));setPermissions(p)}catch(e){setError((e as Error).message)}finally{setLoading(false)}};
 useEffect(()=>{void load()},[session]);
 const enabled=(userId:string,permission:TeamPermission)=>permissions.some(p=>p.user_id===userId&&p.permission===permission&&p.allowed);
 const saveName=async(userId:string)=>{setSaving(userId);setError("");setNotice("");try{await webSetMemberDisplayName(session,userId,names[userId]||"");await load();setNotice("Team display name saved.")}catch(e){setError((e as Error).message)}finally{setSaving("")}};
 const toggle=async(userId:string,permission:TeamPermission)=>{const key=userId+permission;setSaving(key);setError("");setNotice("");try{await webSetMemberPermission(session,userId,permission,!enabled(userId,permission));await load();setNotice("Team permissions updated.")}catch(e){setError((e as Error).message)}finally{setSaving("")}};
 const staff=members.filter(m=>m.role==="staff"&&m.active);
 return <div className="workspace-stack">
  <section className="workspace-card"><div className="workspace-heading"><div><h2>Team access</h2><p>Grant operational capabilities to individual staff accounts. Owners and administrators retain full management access.</p></div><button className="secondary-action" onClick={load} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div>
   {loading?<p className="empty">Loading organisation members…</p>:!staff.length?<p className="empty">No active staff members found in this organisation.</p>:<div className="table-wrap"><table><thead><tr><th>Staff account</th><th>Save name</th><th>View all orders</th><th>Assign orders</th><th>Update production</th><th>View finance</th><th>Manage finance</th><th>View HR</th><th>Manage HR</th><th>View accounting</th><th>Post journals</th><th>Manage accounting</th><th>View payroll</th><th>Prepare payroll</th><th>Approve payroll</th><th>First-level payroll approval</th><th>Record payroll payments</th><th>Configure payroll</th></tr></thead><tbody>{staff.map(member=><tr key={member.user_id}><td><input className="team-name-input" aria-label={"Display name for "+member.user_id} value={names[member.user_id]||""} placeholder={member.user_id.slice(0,8)+"…"} onChange={e=>setNames(old=>({...old,[member.user_id]:e.target.value}))}/><div className="muted">Staff · Active</div></td><td><button className="secondary-action" disabled={!!saving||!(names[member.user_id]||"").trim()} onClick={()=>void saveName(member.user_id)}>{saving===member.user_id?"Saving…":"Save"}</button></td>{permissionOptions.map(option=><td key={option.id}><label className="permission-toggle"><input type="checkbox" checked={enabled(member.user_id,option.id)} disabled={!!saving} onChange={()=>void toggle(member.user_id,option.id)}/><span>{enabled(member.user_id,option.id)?"Enabled":"Disabled"}</span></label></td>)}</tr>)}</tbody></table></div>}
  </section>
  {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  <section className="workspace-card"><h2>Permission definitions</h2><ul>{permissionOptions.map(p=><li key={p.id}><b>{p.label}</b> <span className="muted">({p.id})</span><div className="muted">{p.description}</div></li>)}</ul><p className="workspace-footnote">Permissions are enforced by Supabase row level security and database functions. Hiding a control in the browser is not the security boundary. Revoking a permission takes effect on the next cloud request.</p></section>
 </div>;
}
