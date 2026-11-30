/* Employment history, contracts and renewals, employee files, attendance and HR reports (V3.8). */
import {q,x,audit,me,allowed,saveBase64} from "./lib";
import {today} from "./calc";
import {holidaySet,workingDays} from "./holidays";
import {balancesReport} from "./leave";
import {lastDay} from "./payroll";
const must=(p:string)=>{if(!allowed(p))throw new Error(`Permission denied (${p}). Ask the administrator for access.`)};
const addD=(s:string,n:number)=>{const d=new Date(s+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const validDate=(d:any)=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!isNaN(Date.parse(d));

/* ----- employment history ----- */
export const HIST_KINDS=["Hired","Promotion","Transfer","Role change","Employment type change","Contract renewal","Status change","Resignation","Termination","Rehire","Note"];
export async function addHistory(emp:number,f:{kind:string;effective_from?:string;job_title?:string;department?:string;emp_type?:string;note?:string},system=false){if(!system)must("hr.edit");
 if(!HIST_KINDS.includes(f.kind))throw new Error("Choose what happened.");const d=f.effective_from||today();if(!validDate(d))throw new Error("Enter a valid date.");
 await x("INSERT INTO employment_history(employee_id,effective_from,kind,job_title,department,emp_type,note,by_user) VALUES(?,?,?,?,?,?,?,?)",[emp,d,f.kind,f.job_title||null,f.department||null,f.emp_type||null,f.note||null,me()?.username||"system"])}
export const historyFor=(emp:number)=>q("SELECT * FROM employment_history WHERE employee_id=? ORDER BY effective_from DESC,id DESC",[emp]);

/* ----- contracts and renewals ----- */
export const CONTRACT_KINDS=["Permanent","Fixed-term","Probation","Casual","Internship"];
export const contractsFor=(emp:number)=>q("SELECT * FROM employee_contracts WHERE employee_id=? ORDER BY start_date DESC,id DESC",[emp]);
export async function addContract(f:any){must("hr.edit");const emp=(await q("SELECT id,full_name FROM employees WHERE id=?",[+f.employee_id]))[0];if(!emp)throw new Error("Choose the employee.");
 if(!CONTRACT_KINDS.includes(f.kind))throw new Error("Choose the contract type.");if(!validDate(f.start_date))throw new Error("Enter the start date.");const end=f.end_date||null;
 if(f.kind!=="Permanent"&&!end)throw new Error("A fixed-term, probation, casual or internship contract needs an end date.");if(end&&(!validDate(end)||end<f.start_date))throw new Error("The end date is before the start date.");
 if((await q("SELECT 1 FROM employee_contracts WHERE employee_id=? AND status='Active' AND (end_date IS NULL OR end_date>=?)",[emp.id,f.start_date])).length)throw new Error("This employee already has a current contract. Renew or end it first.");
 const id=(await x("INSERT INTO employee_contracts(employee_id,kind,start_date,end_date,note,created_by) VALUES(?,?,?,?,?,?)",[emp.id,f.kind,f.start_date,end,f.note||null,me().username])).lastInsertId as number;
 await audit("contract","employee",emp.id,`${f.kind} from ${f.start_date}${end?" to "+end:""}`);return id}
/** Extends or replaces a contract: the old one becomes "Renewed" and a new one starts the next day (or on the date you choose). */
export async function renewContract(id:number,f:{end_date?:string;start_date?:string;kind?:string;note?:string}){must("hr.edit");const c=(await q("SELECT * FROM employee_contracts WHERE id=?",[id]))[0];if(!c||c.status!=="Active")throw new Error("Only a current contract can be renewed.");
 const kind=f.kind||c.kind;if(!CONTRACT_KINDS.includes(kind))throw new Error("Choose the contract type.");const start=f.start_date||(c.end_date?addD(c.end_date,1):today());const end=f.end_date||null;
 if(kind!=="Permanent"&&!end)throw new Error("Enter the new end date.");if(end&&(!validDate(end)||end<=start))throw new Error("The new end date must be after the new start date.");if(c.end_date&&start<=c.start_date)throw new Error("The new start date must be after the old contract started.");
 await x("UPDATE employee_contracts SET status='Renewed' WHERE id=?",[id]);
 const nid=(await x("INSERT INTO employee_contracts(employee_id,kind,start_date,end_date,renewal_of,note,created_by) VALUES(?,?,?,?,?,?,?)",[c.employee_id,kind,start,end,id,f.note||null,me().username])).lastInsertId as number;
 await addHistory(c.employee_id,{kind:"Contract renewal",effective_from:start,emp_type:kind,note:`${kind}${end?` to ${end}`:""}${f.note?`. ${f.note}`:""}`});await audit("renew contract","employee",c.employee_id,`${c.end_date||"open"} → ${end||"permanent"}`);return nid}
export async function endContract(id:number,date:string,note:string){must("hr.edit");const c=(await q("SELECT * FROM employee_contracts WHERE id=?",[id]))[0];if(!c||c.status!=="Active")throw new Error("Only a current contract can be ended.");if(!validDate(date)||date<c.start_date)throw new Error("Enter a valid end date.");
 await x("UPDATE employee_contracts SET status='Ended',end_date=?,note=COALESCE(note||' | ','')||? WHERE id=?",[date,note||"Ended",id]);await audit("end contract","employee",c.employee_id,note||"")}
/** Contracts that have ended or end within `days` days and have not been renewed. */
export const contractsDue=(days=60)=>q("SELECT c.*,e.full_name,e.emp_no,e.status estatus FROM employee_contracts c JOIN employees e ON e.id=c.employee_id WHERE c.status='Active' AND c.end_date IS NOT NULL AND c.end_date<=? AND e.archived=0 AND e.status<>'Terminated' ORDER BY c.end_date",[addD(today(),days)]);

/* ----- employee files (scanned documents) ----- */
const OK_EXT=["pdf","png","jpg","jpeg","gif","webp","tif","tiff","heic","doc","docx","xls","xlsx","txt","csv","odt"];
const ownEmployee=async()=>me()?(await q("SELECT id FROM employees WHERE user_id=?",[me().id]))[0]:undefined;
const canViewDoc=async(d:any)=>{if(allowed("hr.sensitive"))return true;if(!allowed("self.service")||!d.shared)return false;const o=await ownEmployee();return !!o&&o.id===d.employee_id};
export async function attachDocFiles(docId:number,files:{name:string;size:number;data:string}[]){must("hr.edit");const d=(await q("SELECT * FROM employee_docs WHERE id=?",[docId]))[0];if(!d)throw new Error("Record not found.");
 for(const f of files){const ext=f.name.split(".").pop()?.toLowerCase()||"";if(!OK_EXT.includes(ext))throw new Error(`${f.name}: this file type is not allowed. Use PDF, an image, or an Office document.`);if(f.size>20*1024*1024)throw new Error(`${f.name} is larger than 20 MB.`)}
 for(const f of files)await x("INSERT INTO documents(entity,entity_id,name,size,data,uploaded_by) VALUES('employee_doc',?,?,?,?,?)",[docId,f.name,f.size,f.data,me().username]);
 if(files.length)await audit("attach file","employee",d.employee_id,`${d.kind}: ${files.map(f=>f.name).join(", ")}`);return files.length}
export async function docFiles(docId:number){const d=(await q("SELECT * FROM employee_docs WHERE id=?",[docId]))[0];if(!d||!(await canViewDoc(d)))return [];return q("SELECT id,name,size,uploaded_by,created_at FROM documents WHERE entity='employee_doc' AND entity_id=? ORDER BY id",[docId])}
export async function saveEmpFile(id:number){const f=(await q("SELECT * FROM documents WHERE id=? AND entity='employee_doc'",[id]))[0];if(!f)return;const d=(await q("SELECT * FROM employee_docs WHERE id=?",[f.entity_id]))[0];if(!d||!(await canViewDoc(d)))throw new Error("You cannot open this file.");
 await audit("open file","employee",d.employee_id,`${d.kind}: ${f.name}`);return saveBase64(f.name,f.data)}
export async function deleteEmpFile(id:number){must("hr.edit");const f=(await q("SELECT * FROM documents WHERE id=? AND entity='employee_doc'",[id]))[0];if(!f)return;const d=(await q("SELECT * FROM employee_docs WHERE id=?",[f.entity_id]))[0];
 await x("DELETE FROM documents WHERE id=?",[id]);await audit("delete file","employee",d?.employee_id||0,f.name)}
export async function deleteDocRecord(id:number){must("hr.edit");const d=(await q("SELECT * FROM employee_docs WHERE id=?",[id]))[0];if(!d)return;await x("DELETE FROM documents WHERE entity='employee_doc' AND entity_id=?",[id]);await x("DELETE FROM employee_docs WHERE id=?",[id]);await audit("delete document","employee",d.employee_id,`${d.kind}: ${d.title}`)}
export const storageUsed=async()=>({files:+(await q("SELECT COUNT(*) n FROM documents WHERE entity='employee_doc'"))[0].n,bytes:+(await q("SELECT COALESCE(SUM(size),0) s FROM documents WHERE entity='employee_doc'"))[0].s});

/* ----- attendance ----- */
export const ATT=["Present","Late","Half day","Remote","Absent"];
/** Marks everyone who is employed, not on approved leave and not yet marked as Present for a working day. */
export async function markAllPresent(date:string){must("hr.edit");if(!validDate(date))throw new Error("Choose a date.");if(date>today())throw new Error("You cannot mark attendance for a future date.");
 if(!workingDays(date,date,await holidaySet(date,date)))throw new Error("That day is a weekend or a public holiday.");
 const rows=await q("SELECT e.id FROM employees e WHERE e.archived=0 AND e.status='Active' AND e.start_date<=? AND (e.end_date IS NULL OR e.end_date>=?) AND NOT EXISTS(SELECT 1 FROM attendance a WHERE a.employee_id=e.id AND a.date=?) AND NOT EXISTS(SELECT 1 FROM leave_requests l WHERE l.employee_id=e.id AND l.status='Approved' AND l.from_date<=? AND l.to_date>=?)",[date,date,date,date,date]);
 for(const r of rows)await x("INSERT INTO attendance(employee_id,date,status) VALUES(?,?,'Present')",[r.id,date]);await audit("attendance","hr",date,`${rows.length} marked present`);return rows.length}

/* ----- HR reports ----- */
export const HRREPORTS=["Attendance summary","Attendance by day","Lateness and absence","Leave taken","Leave balances","Headcount and turnover","Contracts and renewals","Employee documents","Employment history"];
const r1=(n:number)=>Math.round(n*10)/10;
export async function hrReport(kind:string,o:{from:string;to:string},internal=false):Promise<{rows:any[];note:string}>{
 if(!internal&&!allowed("hr.view"))throw new Error("Permission denied (hr.view). Ask the administrator for access.");const {from,to}=o;if(!validDate(from)||!validDate(to)||to<from)throw new Error("Choose a valid period.");
 const hol=await holidaySet(from,to),emps=await q("SELECT id,emp_no,full_name,start_date,end_date,status FROM employees WHERE archived=0 AND start_date<=? AND (end_date IS NULL OR end_date>=?) ORDER BY full_name",[to,from]);
 const span=(e:any)=>({a:e.start_date>from?e.start_date:from,b:e.end_date&&e.end_date<to?e.end_date:to});
 const leaveWd=async(id:number,a:string,b:string)=>{let n=0;for(const l of await q("SELECT from_date,to_date FROM leave_requests WHERE employee_id=? AND status='Approved' AND from_date<=? AND to_date>=?",[id,b,a])){n+=workingDays(l.from_date>a?l.from_date:a,l.to_date<b?l.to_date:b,hol)}return n};
 let rows:any[]=[],note="";
 if(kind==="Attendance summary"||kind==="Lateness and absence"){
  for(const e of emps){const {a,b}=span(e),wd=workingDays(a,b,hol),lv=await leaveWd(e.id,a,b),c:Record<string,number>={};
   for(const r of await q("SELECT date,status FROM attendance WHERE employee_id=? AND date BETWEEN ? AND ?",[e.id,a,b])){if(workingDays(r.date,r.date,hol))c[r.status]=(c[r.status]||0)+1}
   const marked=Object.values(c).reduce((s,v)=>s+v,0),expected=Math.max(0,wd-lv),attended=(c.Present||0)+(c.Late||0)+(c.Remote||0)+0.5*(c["Half day"]||0);
   rows.push({"Emp no":e.emp_no,Employee:e.full_name,"Working days":wd,"Leave days":lv,Present:c.Present||0,Late:c.Late||0,"Half day":c["Half day"]||0,Remote:c.Remote||0,Absent:c.Absent||0,"Not marked":Math.max(0,expected-marked),"Attendance %":expected?r1(attended/expected*100):""})}
  if(kind==="Lateness and absence"){rows=rows.map(r=>({"Emp no":r["Emp no"],Employee:r.Employee,Late:r.Late,Absent:r.Absent,"Half day":r["Half day"],"Incidents":r.Late+r.Absent+r["Half day"],Flag:r.Late+r.Absent>=3?"Review":""})).filter(r=>r.Incidents>0).sort((x2,y)=>y.Incidents-x2.Incidents);note="Employees with at least one late, half-day or absent record. Flagged when late plus absent days reach 3."}
  else note="Working days exclude weekends, public holidays and days outside the employment dates. Attendance % = (present + late + remote + half of half-days) ÷ (working days − approved leave). Days nobody marked are shown as Not marked, not assumed absent."}
 else if(kind==="Attendance by day"){const days:string[]=[];for(let d=from;d<=to&&days.length<400;d=addD(d,1))if(workingDays(d,d,hol))days.push(d);
  for(const d of days){const act=emps.filter(e=>e.start_date<=d&&(!e.end_date||e.end_date>=d)&&["Active","On leave"].includes(e.status)),c:Record<string,number>={};for(const r of await q("SELECT status FROM attendance WHERE date=?",[d]))c[r.status]=(c[r.status]||0)+1;
   let onLeave=0;for(const e of act)if((await q("SELECT 1 FROM leave_requests WHERE employee_id=? AND status='Approved' AND from_date<=? AND to_date>=?",[e.id,d,d])).length)onLeave++;
   const marked=Object.values(c).reduce((s,v)=>s+v,0);rows.push({Date:d,Employees:act.length,Present:c.Present||0,Late:c.Late||0,"Half day":c["Half day"]||0,Remote:c.Remote||0,Absent:c.Absent||0,"On leave":onLeave,"Not marked":Math.max(0,act.length-onLeave-marked)})}
  note="Working days only (weekends and public holidays are skipped)."}
 else if(kind==="Leave taken"){for(const l of await q("SELECT l.*,e.full_name,e.emp_no FROM leave_requests l JOIN employees e ON e.id=l.employee_id WHERE l.status IN ('Approved','Pending') AND l.from_date<=? AND l.to_date>=? ORDER BY l.from_date",[to,from]))rows.push({"Emp no":l.emp_no,Employee:l.full_name,Type:l.type,From:l.from_date,To:l.to_date,Days:l.days,Status:l.status});
  const tot:Record<string,number>={};rows.filter(r=>r.Status==="Approved").forEach(r=>tot[r.Type]=(tot[r.Type]||0)+r.Days);note=`Approved days by type: ${Object.entries(tot).map(([k,v])=>`${k} ${v}`).join(", ")||"none"}. Pending requests are listed too.`}
 else if(kind==="Leave balances"){rows=await balancesReport(+to.slice(0,4),to);note=`Annual leave position for ${to.slice(0,4)} as at ${to}, including carry-over under the leave policy.`}
 else if(kind==="Headcount and turnover"){let cur=from.slice(0,7);const end=to.slice(0,7);const all=await q("SELECT start_date,end_date FROM employees WHERE archived=0");
  while(cur<=end){const ms=cur+"-01",me2=lastDay(cur),open=all.filter((e:any)=>e.start_date<ms&&(!e.end_date||e.end_date>=ms)).length,hires=all.filter((e:any)=>e.start_date>=ms&&e.start_date<=me2).length,left=all.filter((e:any)=>e.end_date&&e.end_date>=ms&&e.end_date<=me2).length,close=open+hires-left,avg=(open+close)/2;
   rows.push({Month:cur,Opening:open,Hires:hires,Leavers:left,Closing:close,"Turnover %":avg?r1(left/avg*100):0});const [y,m]=cur.split("-").map(Number);cur=m===12?`${y+1}-01`:`${y}-${String(m+1).padStart(2,"0")}`}
  note="Counts employees by start and end date. Turnover % = leavers ÷ average headcount for the month."}
 else if(kind==="Contracts and renewals"){for(const c of await q("SELECT c.*,e.full_name,e.emp_no FROM employee_contracts c JOIN employees e ON e.id=c.employee_id ORDER BY c.end_date IS NULL,c.end_date,e.full_name"))rows.push({"Emp no":c.emp_no,Employee:c.full_name,Type:c.kind,Start:c.start_date,End:c.end_date||"Open-ended",Status:c.status,"Days left":c.status==="Active"&&c.end_date?Math.round((Date.parse(c.end_date)-Date.parse(today()))/86400000):"",Renewal:c.renewal_of?"Yes":""});note="Days left is negative when an active contract has already ended without being renewed."}
 else if(kind==="Employee documents"){for(const d of await q("SELECT d.*,e.full_name,(SELECT COUNT(*) FROM documents f WHERE f.entity='employee_doc' AND f.entity_id=d.id) files FROM employee_docs d JOIN employees e ON e.id=d.employee_id ORDER BY d.expires IS NULL,d.expires"))rows.push({Employee:d.full_name,Type:d.kind,Title:d.title,Issued:d.issued||"",Expires:d.expires||"",Files:d.files,Status:d.expires?(d.expires<today()?"EXPIRED":d.expires<=addD(today(),60)?"Expires soon":"Valid"):"No expiry"});note="Files = scanned copies stored in the system."}
 else if(kind==="Employment history"){for(const h of await q("SELECT h.*,e.full_name FROM employment_history h JOIN employees e ON e.id=h.employee_id WHERE h.effective_from BETWEEN ? AND ? ORDER BY h.effective_from DESC,h.id DESC",[from,to]))rows.push({Date:h.effective_from,Employee:h.full_name,Event:h.kind,"Job title":h.job_title||"",Department:h.department||"",Type:h.emp_type||"",Note:h.note||""})}
 else throw new Error("Unknown report.");
 return {rows,note}}
