import React,{useEffect,useMemo,useState} from "react";
import {compute,lastDay,prorate,validateParams,approvedUnpaidLeaveDays,DEFAULT_PARAMS,type Params} from "../payroll";
import {webPayrollRows,webSeedPayrollParameters,webSavePayrollProfile,webSavePayrollCompensation,webSavePayrollParameters,webCreatePayrollRun,webReviewPayrollRun,webApprovePayrollRun,webMarkPayrollSlipPaid,webRecordPayrollRemittance,webPostPayrollLedger,webMyPermissions,webAdminRows,type WebSession} from "./cloud";

type Tab="runs"|"employees"|"settings";
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`};
const periodNow=()=>today().slice(0,7);
const kes=(n:any)=>new Intl.NumberFormat("en-KE",{style:"currency",currency:"KES"}).format((Number(n)||0)/100);
const cents=(v:string)=>{const n=Number(v);if(!Number.isFinite(n)||n<0)throw new Error("Enter a valid non-negative amount.");const c=Math.round(n*100);if(!Number.isSafeInteger(c))throw new Error("Amount is too large.");return c};
const money=(n:number)=>Math.round(n);
export default function PayrollWorkspace({session}:{session:WebSession}){
 const [tab,setTab]=useState<Tab>("runs"),[permissions,setPermissions]=useState<string[]>([]);
 const [employees,setEmployees]=useState<any[]>([]),[profiles,setProfiles]=useState<any[]>([]),[comp,setComp]=useState<any[]>([]),[paramsRows,setParamsRows]=useState<any[]>([]),[leaveRows,setLeaveRows]=useState<any[]>([]);
 const [runs,setRuns]=useState<any[]>([]),[slips,setSlips]=useState<any[]>([]),[approvals,setApprovals]=useState<any[]>([]),[remittances,setRemittances]=useState<any[]>([]),[ledgerJournals,setLedgerJournals]=useState<any[]>([]);
 const [period,setPeriod]=useState(periodNow()),[requiredApprovals,setRequiredApprovals]=useState("1"),[selectedRun,setSelectedRun]=useState("");
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [employeeId,setEmployeeId]=useState(""),[salary,setSalary]=useState({effective_from:today(),basic:"",allowances:"",note:""});
 const [profile,setProfile]=useState<any>({resident:true,insurance:"0",other:"0",id_number:"",kra_pin:"",nssf_number:"",shif_number:"",bank_name:"",bank_account:"",paye_exemption:"",nssf_exemption:"",shif_exemption:"",ahl_exemption:""});
 const [adjustments,setAdjustments]=useState<Record<string,{piece:string;bonus:string;overtime:string;other:string}>>({});
 const [settingDate,setSettingDate]=useState("2026-02-01"),[settingParams,setSettingParams]=useState<Params|null>(null),[settingNote,setSettingNote]=useState("Kenya statutory configuration. Verify against official notices before payroll.");
 const isAdmin=["owner","admin"].includes(session.role);
 const canPrepare=isAdmin||permissions.includes("payroll.prepare"),canPostLedger=isAdmin||permissions.includes("accounting.post"),canPay=isAdmin||permissions.includes("payroll.pay"),canConfig=isAdmin||permissions.includes("payroll.config");
 const load=async()=>{
  setLoading(true);setError("");
  try{
   const grants=await webMyPermissions(session);setPermissions(grants);
   if(isAdmin||grants.includes("payroll.config"))await webSeedPayrollParameters(session);
   const baseTables:Promise<any[]>[]=[
    webPayrollRows(session,"elitext_payroll_runs"),webPayrollRows(session,"elitext_payroll_slips"),
    webPayrollRows(session,"elitext_payroll_approvals"),webPayrollRows(session,"elitext_payroll_remittances")
   ];
   const showNames=isAdmin||grants.includes("payroll.view")||grants.includes("payroll.prepare")||grants.includes("payroll.approve")||grants.includes("payroll.approve_l1")||grants.includes("payroll.pay");
   const loadPrivate=isAdmin||grants.includes("payroll.prepare");
   const loadParams=loadPrivate||isAdmin||grants.includes("payroll.config");
   if(showNames)baseTables.push(webPayrollRows(session,"elitext_hr_employees"));
   if(loadPrivate)baseTables.push(webPayrollRows(session,"elitext_payroll_tax_profiles"),webPayrollRows(session,"elitext_payroll_compensation"));
   if(loadParams)baseTables.push(webPayrollRows(session,"elitext_payroll_parameters"));
   const data=await Promise.all(baseTables);
   setRuns(data[0]);setSlips(data[1]);setApprovals(data[2]);setRemittances(data[3]);
   let index=4;
   setEmployees(showNames?data[index++]:[]);
   setProfiles(loadPrivate?data[index++]:[]);
   setComp(loadPrivate?data[index++]:[]);
   setParamsRows(loadParams?data[index++]:[]);
   setLeaveRows(loadPrivate?await webAdminRows(session,"elitext_hr_leave_requests"):[]);
   if(isAdmin||grants.includes("accounting.view")||grants.includes("accounting.post"))setLedgerJournals(await webPayrollRows(session,"elitext_payroll_run_journals"));else setLedgerJournals([]);
  }catch(e){setError((e as Error).message)}finally{setLoading(false)}
 };
 useEffect(()=>{void load()},[session]);\n useEffect(()=>{if(saving)return;const timer=window.setInterval(()=>{void load()},15000);return()=>window.clearInterval(timer)},[session,saving]);
 useEffect(()=>{if(!employeeId)return;const p=profiles.find(x=>x.employee_id===employeeId)||{};setProfile({resident:p.resident??true,insurance:String((p.insurance_premiums_cents||0)/100),other:String((p.other_deductions_cents||0)/100),id_number:p.id_number||"",kra_pin:p.kra_pin||"",nssf_number:p.nssf_number||"",shif_number:p.shif_number||"",bank_name:p.bank_name||"",bank_account:p.bank_account||"",paye_exemption:p.paye_exemption||"",nssf_exemption:p.nssf_exemption||"",shif_exemption:p.shif_exemption||"",ahl_exemption:p.ahl_exemption||""});},[employeeId,profiles]);
 const activeRun=runs.find(r=>r.id===selectedRun)||runs[0]||null;
 const runSlips=activeRun?slips.filter(s=>s.run_id===activeRun.id):[];
 const employeeName=(id:string)=>employees.find(e=>e.id===id)?.full_name||"Employee";
 const selectedParams=useMemo(()=>paramsRows.filter(p=>p.effective_from<=period+"-01").sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]||null,[paramsRows,period]);
 const setAdjustment=(id:string,key:string,value:string)=>setAdjustments(old=>({...old,[id]:{piece:"",bonus:"",overtime:"",other:"",...old[id],[key]:value}}));
 const prepare=async()=>{
  setSaving(true);setError("");setNotice("");
  try{
   if(!selectedParams)throw new Error("No statutory parameter set is effective for this payroll period.");
   const p={...DEFAULT_PARAMS,...(selectedParams.parameters||{}),on:{...DEFAULT_PARAMS.on,...(selectedParams.parameters?.on||{})}} as Params;const invalid=validateParams(p);if(invalid)throw new Error(invalid);
   const monthEnd=lastDay(period);
   const slipsOut:any[]=[];
   for(const employee of employees.filter(e=>(["Active","On leave"].includes(e.status)||(e.status==="Terminated"&&!!e.end_date))&&e.start_date<=monthEnd&&(!e.end_date||e.end_date>=period+"-01"))){
    const history=comp.filter(c=>c.employee_id===employee.id&&c.effective_from<=monthEnd).sort((a,b)=>a.effective_from.localeCompare(b.effective_from));
    if(!history.length)continue;
    const employedFrom=employee.start_date>period+"-01"?employee.start_date:period+"-01",employedTo=employee.end_date&&employee.end_date<monthEnd?employee.end_date:monthEnd;
    const unpaidDays=p.deductUnpaidLeave===false?0:approvedUnpaidLeaveDays(employedFrom,employedTo,leaveRows.filter(l=>l.employee_id===employee.id).map(l=>({from_date:l.from_date,to_date:l.to_date,status:l.status,leave_type:l.leave_type})));
    const pr=prorate({period,start:employee.start_date,end:employee.end_date,comps:history.map(c=>({from:c.effective_from,basic:Number(c.basic_salary_cents),allow:Number(c.regular_allowances_cents)})),basis:p.prorationBasis||"calendar",unpaidDays});
    if(pr.none)continue;
    const prof=profiles.find(x=>x.employee_id===employee.id)||{};
    const adj=adjustments[employee.id]||{piece:"",bonus:"",overtime:"",other:""};
    const piece=cents(adj.piece||"0"),bonus=cents(adj.bonus||"0"),overtime=cents(adj.overtime||"0"),other=Number(prof.other_deductions_cents||0)+cents(adj.other||"0");
    const out=compute({basic:pr.basic,allowances:pr.allow,piece,bonus,overtime,otherDed:other,insurance:Number(prof.insurance_premiums_cents||0),resident:prof.resident??true,exempt:{paye:prof.paye_exemption||null,nssf:prof.nssf_exemption||null,shif:prof.shif_exemption||null,ahl:prof.ahl_exemption||null}},p);
    if(out.net<0)throw new Error(employee.full_name+" has negative net pay. Review deductions before preparing payroll.");
    slipsOut.push({employee_id:employee.id,basic_cents:pr.basic,allowances_cents:pr.allow,piece_cents:piece,bonus_cents:bonus,overtime_cents:overtime,gross_cents:out.gross,nssf_cents:out.nssf,nssf_employer_cents:out.nssfEr,shif_cents:out.shif,ahl_cents:out.ahl,ahl_employer_cents:out.ahlEr,nita_cents:out.nita,taxable_cents:out.taxable,tax_cents:out.tax,relief_cents:out.relief,paye_cents:out.paye,other_deductions_cents:out.otherDed,net_cents:out.net,employer_cost_cents:out.employerCost,flags:[...out.flags,...(pr.partial?[pr.note]:[])]});
   }
   if(!slipsOut.length)throw new Error("No eligible employees with effective compensation records were found.");
   const id=await webCreatePayrollRun(session,{period,parameters_id:selectedParams.id,required_approvals:Number(requiredApprovals),slips:slipsOut});
   setSelectedRun(String(id));setNotice("Payroll prepared. Review each payslip and complete the approval workflow.");await load();
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 const saveComp=async(e:React.FormEvent)=>{
  e.preventDefault();setSaving(true);setError("");setNotice("");
  try{
   if(!employeeId)throw new Error("Choose an employee.");
   await webSavePayrollCompensation(session,{employee_id:employeeId,effective_from:salary.effective_from,basic_salary_cents:cents(salary.basic),regular_allowances_cents:cents(salary.allowances||"0"),note:salary.note||null});
   await webSavePayrollProfile(session,{employee_id:employeeId,resident:!!profile.resident,insurance_premiums_cents:cents(profile.insurance||"0"),other_deductions_cents:cents(profile.other||"0"),id_number:profile.id_number||null,kra_pin:profile.kra_pin||null,nssf_number:profile.nssf_number||null,shif_number:profile.shif_number||null,bank_name:profile.bank_name||null,bank_account:profile.bank_account||null,paye_exemption:profile.paye_exemption||null,nssf_exemption:profile.nssf_exemption||null,shif_exemption:profile.shif_exemption||null,ahl_exemption:profile.ahl_exemption||null});
   setNotice("Compensation and payroll profile saved.");await load();
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 const saveParams=async(e:React.FormEvent)=>{
  e.preventDefault();setSaving(true);setError("");setNotice("");
  try{if(!settingParams)throw new Error("Payroll parameters are not loaded.");const invalid=validateParams(settingParams);if(invalid)throw new Error(invalid);
   await webSavePayrollParameters(session,{effective_from:settingDate,parameters:settingParams,source_note:settingNote});
   setNotice("Statutory parameters saved with the effective date.");await load();
  }catch(e){setError((e as Error).message)}finally{setSaving(false)}
 };
 const updateParam=(key:string,value:any)=>setSettingParams(old=>old?({...old,[key]:value}):old);
 const review=async()=>{if(!activeRun)return;setSaving(true);setError("");try{await webReviewPayrollRun(session,activeRun.id,Number(activeRun.version));setNotice("Payroll moved to Reviewed.");await load()}catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 const approve=async(decision:"Approved"|"Rejected")=>{if(!activeRun)return;setSaving(true);setError("");try{await webApprovePayrollRun(session,activeRun.id,Number(activeRun.version),decision,"");setNotice(decision==="Approved"?"Approval recorded.":"Payroll rejected.");await load()}catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 const postLedger=async()=>{if(!activeRun)return;setSaving(true);setError("");try{await webPostPayrollLedger(session,activeRun.id);setNotice("Payroll journal posted to the accounting ledger.");await load()}catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 const markPaid=async(slip:any)=>{const ref=window.prompt("Enter the bank or transfer reference for "+employeeName(slip.employee_id));if(!ref)return;setSaving(true);setError("");try{await webMarkPayrollSlipPaid(session,slip.id,ref);setNotice("Payslip payment recorded.");await load()}catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 const recordRemittance=async(type:string)=>{if(!activeRun)return;const amount=runSlips.reduce((sum,s)=>sum+(type==="PAYE"?Number(s.paye_cents):type==="NSSF"?Number(s.nssf_cents)+Number(s.nssf_employer_cents):type==="SHIF"?Number(s.shif_cents):type==="AHL"?Number(s.ahl_cents)+Number(s.ahl_employer_cents):Number(s.nita_cents)),0);const ref=window.prompt("Enter "+type+" remittance reference");if(!ref)return;setSaving(true);setError("");try{await webRecordPayrollRemittance(session,{run_id:activeRun.id,contribution_type:type,amount_cents:amount,paid_at:today(),reference:ref});setNotice(type+" remittance recorded.");await load()}catch(e){setError((e as Error).message)}finally{setSaving(false)}};
 const [settingsLoaded,setSettingsLoaded]=useState(false);
 useEffect(()=>{if(paramsRows.length&&!settingsLoaded){const p=paramsRows[0];setSettingDate(p.effective_from);setSettingParams({...DEFAULT_PARAMS,...(p.parameters||{}),on:{...DEFAULT_PARAMS.on,...(p.parameters?.on||{})}} as Params);setSettingNote(p.source_note||"");setSettingsLoaded(true)}},[paramsRows,settingsLoaded]);
 return <div className="workspace-stack">
  <section className="workspace-card">
   <div className="workspace-heading"><div><h2>Payroll</h2><p>Effective-dated Kenyan statutory rules, payroll preparation, two-person approval, payslips and remittance tracking. Salary and statutory identifiers are permission restricted.</p></div><button className="secondary-action" onClick={()=>void load()} disabled={loading}>{loading?"Loading…":"Refresh"}</button></div>
   <div className="admin-tabs">{([["runs","Payroll runs"],["employees","Compensation & profiles"],["settings","Statutory settings"]] as [Tab,string][]).map(([id,label])=><button key={id} className={tab===id?"selected":""} onClick={()=>{setTab(id);setError("");setNotice("")}}>{label}</button>)}</div>
   {tab==="runs"&&<><div className="workspace-form"><label>Payroll month<input type="month" value={period} onChange={e=>setPeriod(e.target.value)}/></label><label>Approval levels<select value={requiredApprovals} onChange={e=>setRequiredApprovals(e.target.value)}><option value="1">One approval</option><option value="2">Two different approvers</option></select></label>{canPrepare&&<button className="primary-action" disabled={saving||loading} onClick={()=>void prepare()}>{saving?"Preparing…":"Prepare payroll"}</button>}</div>
    {runs.length===0?<p className="empty">No payroll runs have been prepared yet.</p>:<div className="table-wrap"><table><thead><tr><th>Period</th><th>Status</th><th>Gross</th><th>Net pay</th><th>Employer cost</th><th>Prepared</th></tr></thead><tbody>{runs.map(r=><tr key={r.id} onClick={()=>setSelectedRun(r.id)} className={activeRun?.id===r.id?"selected-row":""}><td>{r.period}</td><td>{r.status}</td><td>{kes(r.gross_total_cents)}</td><td>{kes(r.net_total_cents)}</td><td>{kes(r.employer_cost_total_cents)}</td><td>{new Date(r.prepared_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>}
    {activeRun&&<><div className="workspace-heading"><div><h3>{activeRun.period} payslips</h3><p>{runSlips.length} employees · {activeRun.status}</p></div><div className="campaign-actions">{canPostLedger&&["Approved","Paid"].includes(activeRun.status)&&!ledgerJournals.some(x=>x.run_id===activeRun.id)&&<button className="secondary-action" disabled={saving} onClick={()=>void postLedger()}>Post to ledger</button>}{ledgerJournals.some(x=>x.run_id===activeRun.id)&&<span className="muted">Posted to ledger · {ledgerJournals.find(x=>x.run_id===activeRun.id)?.journal_id}</span>}{canPrepare&&activeRun.status==="Prepared"&&<button className="secondary-action" disabled={saving} onClick={()=>void review()}>Mark reviewed</button>}{(isAdmin||(activeRun.required_approvals===2&&approvals.filter(a=>a.run_id===activeRun.id).length===0?permissions.includes("payroll.approve_l1"):permissions.includes("payroll.approve")))&&activeRun.status==="Reviewed"&&<><button className="primary-action" disabled={saving} onClick={()=>void approve("Approved")}>Approve</button><button className="secondary-action" disabled={saving} onClick={()=>void approve("Rejected")}>Reject</button></>}</div></div>
     <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Gross</th><th>NSSF</th><th>SHIF</th><th>AHL</th><th>PAYE</th><th>Net</th><th>Payment</th></tr></thead><tbody>{runSlips.map(s=><tr key={s.id}><td>{employeeName(s.employee_id)}</td><td>{kes(s.gross_cents)}</td><td>{kes(s.nssf_cents)}</td><td>{kes(s.shif_cents)}</td><td>{kes(s.ahl_cents)}</td><td>{kes(s.paye_cents)}</td><td>{kes(s.net_cents)}</td><td>{s.payment_status==="Paid"?"Paid":canPay&&["Approved","Paid"].includes(activeRun.status)?<button className="secondary-action" disabled={saving} onClick={()=>void markPaid(s)}>Mark paid</button>:"Unpaid"}</td></tr>)}</tbody></table></div>
     <div className="campaign-actions">{canPay&&["Approved","Paid"].includes(activeRun.status)&&["PAYE","NSSF","SHIF","AHL","NITA"].map(type=><button key={type} className="secondary-action" disabled={saving||remittances.some(x=>x.run_id===activeRun.id&&x.contribution_type===type)} onClick={()=>void recordRemittance(type)}>Record {type} remittance</button>)}</div>
     <h3>Approval history</h3><ul>{approvals.filter(a=>a.run_id===activeRun.id).map(a=><li key={a.id}>Level {a.level}: {a.decision} · {new Date(a.decided_at).toLocaleString()} · {a.note||"No note"}</li>)}</ul>
     <h3>Remittances</h3><ul>{remittances.filter(a=>a.run_id===activeRun.id).map(a=><li key={a.id}>{a.contribution_type}: {kes(a.amount_cents)} · {a.reference} · {a.paid_at}</li>)}</ul>
    </>}
   </>}
   {tab==="employees"&&<>{!canPrepare?<p className="empty">You need payroll preparation permission to access compensation records.</p>:<><label>Employee<select value={employeeId} onChange={e=>setEmployeeId(e.target.value)}><option value="">Choose employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.full_name} · {e.employee_number}</option>)}</select></label>{employeeId&&<form className="workspace-form" onSubmit={saveComp}><h3>Compensation history</h3><label>Effective from<input type="date" value={salary.effective_from} onChange={e=>setSalary(x=>({...x,effective_from:e.target.value}))}/></label><label>Basic salary (KES)<input type="number" min="0" step="0.01" value={salary.basic} onChange={e=>setSalary(x=>({...x,basic:e.target.value}))} required/></label><label>Regular allowances (KES)<input type="number" min="0" step="0.01" value={salary.allowances} onChange={e=>setSalary(x=>({...x,allowances:e.target.value}))}/></label><label>Note<input value={salary.note} onChange={e=>setSalary(x=>({...x,note:e.target.value}))}/></label>
      <h3>Private statutory and payment profile</h3><label className="inline-check"><input type="checkbox" checked={!!profile.resident} onChange={e=>setProfile((x:any)=>({...x,resident:e.target.checked}))}/> Kenyan tax resident</label>
      {(["insurance","other","id_number","kra_pin","nssf_number","shif_number","bank_name","bank_account","paye_exemption","nssf_exemption","shif_exemption","ahl_exemption"] as string[]).map(k=><label key={k}>{k.replaceAll("_"," ")}<input type={k==="insurance"||k==="other"?"number":"text"} min={k==="insurance"||k==="other"?"0":undefined} step={k==="insurance"||k==="other"?"0.01":undefined} value={profile[k]} onChange={e=>setProfile((x:any)=>({...x,[k]:e.target.value}))}/></label>)}
      <button type="submit" disabled={saving}>{saving?"Saving…":"Save compensation and profile"}</button></form>}
      {employeeId&&<><h3>Existing compensation records</h3><div className="table-wrap"><table><thead><tr><th>Effective from</th><th>Basic salary</th><th>Regular allowances</th></tr></thead><tbody>{comp.filter(c=>c.employee_id===employeeId).map(c=><tr key={c.id}><td>{c.effective_from}</td><td>{kes(c.basic_salary_cents)}</td><td>{kes(c.regular_allowances_cents)}</td></tr>)}</tbody></table></div></>}
    </>}</>}
   {tab==="settings"&&<>{!canConfig?<p className="empty">You need payroll configuration permission to change statutory parameters.</p>:<form className="workspace-form" onSubmit={saveParams}><label>Effective from<input type="date" value={settingDate} onChange={e=>setSettingDate(e.target.value)}/></label><label>Source / verification note<input value={settingNote} onChange={e=>setSettingNote(e.target.value)}/></label>{settingParams&&<><h3>Kenyan payroll parameters</h3>{(["relief","nssfLel","nssfUel","shifMin","nita","insCap"] as (keyof Params)[]).map(k=><label key={k}>{String(k)} (KES)<input type="number" min="0" step="0.01" value={Number(settingParams[k])/100} onChange={e=>updateParam(k,Math.round(Number(e.target.value)*100))}/></label>)}{(["nssfRate","shifRate","ahlEmp","ahlEr","insRate"] as (keyof Params)[]).map(k=><label key={k}>{String(k)} (%)<input type="number" min="0" max="100" step="0.01" value={Number(settingParams[k])} onChange={e=>updateParam(k,Number(e.target.value))}/></label>)}<label>NSSF pensionable pay basis<select value={settingParams.nssfBase} onChange={e=>updateParam("nssfBase",e.target.value)}><option value="gross">Gross pay</option><option value="basic">Basic salary</option></select></label><h4>Pay proration and leave</h4><label>Salary proration basis<select value={settingParams.prorationBasis||"calendar"} onChange={e=>updateParam("prorationBasis",e.target.value)}><option value="calendar">Calendar days</option><option value="working">Working days</option></select></label><label className="inline-check"><input type="checkbox" checked={settingParams.deductUnpaidLeave!==false} onChange={e=>updateParam("deductUnpaidLeave",e.target.checked)}/> Deduct approved unpaid leave</label><p className="muted">Approved leave requests with leave type Unpaid are deducted using weekdays (Monday to Friday), consistently on desktop and web.</p><h4>Statutory calculations</h4>{(["paye","nssf","shif","ahl","nita"] as (keyof Params["on"])[]).map(k=><label className="inline-check" key={k}><input type="checkbox" checked={settingParams.on[k]} onChange={e=>updateParam("on",{...settingParams.on,[k]:e.target.checked})}/>{k.toUpperCase()} enabled</label>)}<h4>PAYE bands</h4>{settingParams.bands.map((band,i)=><div className="journal-line" key={i}><label>{i===settingParams.bands.length-1?"Upper limit (unlimited)":"Upper limit (KES)"}<input type="number" min="0" step="0.01" disabled={i===settingParams.bands.length-1} value={band[0]===null?"":band[0]/100} onChange={e=>updateParam("bands",settingParams.bands.map((b,j)=>j===i?[Math.round(Number(e.target.value)*100),b[1]]:b))}/></label><label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={band[1]} onChange={e=>updateParam("bands",settingParams.bands.map((b,j)=>j===i?[b[0],Number(e.target.value)]:b))}/></label></div>)}</>}<button type="submit" disabled={saving||!settingParams}>Save statutory settings</button></form>}</>}
   {error&&<div className="workspace-alert">{error}</div>}{notice&&<div className="workspace-notice">{notice}</div>}
  </section>
  <p className="workspace-footnote">This browser payroll tranche calculates PAYE, NSSF, SHIF, Affordable Housing Levy and NITA using the shared payroll engine and effective-dated parameters. Approved unpaid leave is loaded and independently revalidated by the server. It supports salary history, employee profiles, review, one- or two-person approval, payment references and remittance tracking. It does not yet generate statutory iTax/NSSF return files or synchronise payroll records to the offline desktop database.</p>
 </div>;
}
