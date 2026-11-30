import {vi,describe,it,expect,beforeAll} from "vitest";import fs from "node:fs";import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
const h=vi.hoisted(()=>({db:null as any,user:null as any}));
vi.mock("./lib",()=>{const run=(s:string,a:any[]=[])=>{const r=h.db.prepare(s).run(...a);return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}};
 const q=async(s:string,a:any[]=[])=>h.db.prepare(s).all(...a).map((r:any)=>({...r}));const xs=async(s:string,a:any[]=[])=>run(s,a);
 const nextNo=async(k:string,p:string)=>{const y=new Date().getFullYear(),key=k+"-"+y;run("INSERT INTO invoice_sequences(key,last) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET last=last+1",[key]);return `${p}-${y}-${String(h.db.prepare("SELECT last FROM invoice_sequences WHERE key=?").get(key).last).padStart(4,"0")}`};
 const releaseNo=async(k:string,no:string)=>{run("UPDATE invoice_sequences SET last=last-1 WHERE key=? AND last=?",[k+"-"+new Date().getFullYear(),parseInt(no.split("-").pop()!,10)])};
 return {q,x:xs,xs,audit:async()=>{},me:()=>h.user,allowed:(p:string)=>!!h.user&&(h.user.admin||h.user.perms.has(p)),nextNo,releaseNo,pickFiles:async()=>[],saveBase64:async(n:string)=>n}});
import {MIGRATIONS} from "./migrations";
let AC:any,HR:any,LV:any,HO:any,PE:any,TX:any,SS:any,AN:any,OP:any;
const R=(s:string,a:any[]=[])=>h.db.prepare(s).run(...a);const Q=(s:string,a:any[]=[])=>h.db.prepare(s).all(...a);
const as=(username:string,perms:string[]=[],admin=false,id=1)=>{h.user={id,username,admin,perms:new Set(perms)}};
const emp=(n:string,basic:number,o:any={})=>({full_name:n,start_date:"2025-01-01",category:"Secretary / admin",emp_type:"Permanent",status:"Active",resident:1,insurance:0,other_ded:0,basic,allowances:0,...o});
const slip=(id:number,period="2026-03")=>Q("SELECT s.* FROM payslips s JOIN payroll_runs r ON r.id=s.run_id WHERE s.employee_id=? AND r.period=?",[id,period])[0];
let A=0,B=0,C=0,D=0;
beforeAll(async()=>{if(!DatabaseSync)return;h.db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter(x=>x.trim()))h.db.exec(s);for(const m of MIGRATIONS)for(const s of m.sql)h.db.exec(s);
 as("boss",[],true);AC=await import("./acct");HR=await import("./hr");LV=await import("./leave");HO=await import("./holidays");PE=await import("./people");TX=await import("./tax");SS=await import("./selfservice");AN=await import("./analytics");OP=await import("./ops");
 await AC.addRate("2025-01-01",130,"t");
 R("INSERT INTO users(id,username,full_name,role_id,pw_hash,pw_salt,pw_iter) VALUES(20,'alice','Alice',1,'x','x',1),(21,'nolink','No Link',1,'x','x',1)");
 A=await HR.saveEmployee(emp("Alice",100000,{kra_pin:"a123456789b",user_id:20}));B=await HR.saveEmployee(emp("Bob",62000,{start_date:"2026-03-16"}));C=await HR.saveEmployee(emp("Cara",31000,{kra_pin:"BAD"}));D=await HR.saveEmployee(emp("Dan",50000,{start_date:"2024-01-01"}))});
describe.skipIf(!DatabaseSync)("V3.8 part-month pay",()=>{
 it("a leaver needs a last working day",async()=>{await expect(HR.saveEmployee(emp("Cara",31000,{status:"Terminated"}),C)).rejects.toThrow(/last working day/);await HR.saveEmployee(emp("Cara",31000,{status:"Terminated",end_date:"2026-03-10",kra_pin:"BAD"}),C)});
 it("starters and leavers are paid for the days they worked; unpaid leave is deducted",async()=>{
  R("INSERT INTO leave_requests(employee_id,type,from_date,to_date,days,status) VALUES(?,'Unpaid','2026-03-09','2026-03-10',2,'Approved')",[A]);
  const r=await HR.prepareRun("2026-03");const a=slip(A),b=slip(B),c=slip(C);
  expect(Q("SELECT COUNT(*) n FROM payslips WHERE run_id=?",[r.id])[0].n).toBe(4);
  expect(b.basic_cents).toBe(3200000);expect(b.days_paid).toBe(16);expect(b.days_basis).toBe(31);expect(b.proration_note).toMatch(/16 of 31/);expect(c.basic_cents).toBe(1000000);expect(c.days_paid).toBe(10);expect(c.proration_note).toMatch(/left 2026-03-10/);
  expect(a.basic_cents).toBe(Math.round(10000000*(1-2/22)));expect(a.unpaid_leave_days).toBe(2);expect(a.proration_note).toMatch(/unpaid leave/);expect(slip(D).days_paid).toBe(31);expect(slip(D).proration_note).toBeNull();expect(slip(D).basic_cents).toBe(5000000);
  expect(c.paye_cents).toBe(0);await HR.deleteDraftRun(r.id)});
 it("working-day basis, and an expired contract is flagged on the payslip",async()=>{
  await LV.setHrSetting("proration_basis","working");await PE.addContract({employee_id:A,kind:"Fixed-term",start_date:"2025-01-01",end_date:"2026-02-28"});
  const r=await HR.prepareRun("2026-03");const b=slip(B);expect(b.days_paid).toBe(12);expect(b.days_basis).toBe(22);expect(b.basic_cents).toBe(Math.round(6200000*12/22));expect(slip(A).flags).toMatch(/Contract ended 2026-02-28/);await HR.deleteDraftRun(r.id);
  await LV.setHrSetting("proration_basis","calendar");await LV.setHrSetting("deduct_unpaid_leave","0");const r2=await HR.prepareRun("2026-03");expect(slip(A).basic_cents).toBe(10000000);await HR.deleteDraftRun(r2.id);await LV.setHrSetting("deduct_unpaid_leave","1");
  await expect(LV.setHrSetting("proration_basis","weekly")).rejects.toThrow()});
 it("a terminated employee is not paid in later months",async()=>{const r=await HR.prepareRun("2026-04");expect(Q("SELECT employee_id FROM payslips WHERE run_id=?",[r.id]).map((x:any)=>x.employee_id).sort()).toEqual([A,B,D].sort());await HR.deleteDraftRun(r.id)});
});
describe.skipIf(!DatabaseSync)("V3.8 holidays and leave rules",()=>{
 beforeAll(()=>as("boss",[],true));
 it("public holidays are not counted as leave days; added and removed holidays take effect",async()=>{
  const id=await HR.requestLeave({employee_id:D,type:"Annual",from_date:"2026-04-30",to_date:"2026-05-04"});expect(Q("SELECT days FROM leave_requests WHERE id=?",[id])[0].days).toBe(2);R("UPDATE leave_requests SET status='Cancelled' WHERE id=?",[id]);
  await HO.addHoliday("2026-03-20","Eid ul-Fitr (test)");expect((await HO.holidaysFor(2026)).some(h=>h.date==="2026-03-20")).toBe(true);expect(await LV.leaveDays("Annual","2026-03-19","2026-03-23")).toBe(2);
  await HO.removeHoliday("2026-03-20","Eid ul-Fitr (test)");expect(await LV.leaveDays("Annual","2026-03-19","2026-03-23")).toBe(3);
  await HO.removeHoliday("2026-05-01","Labour Day");expect(await LV.leaveDays("Annual","2026-04-30","2026-05-04")).toBe(3);await HO.restoreHoliday("2026-05-01");expect(await LV.leaveDays("Annual","2026-04-30","2026-05-04")).toBe(2);
  await expect(LV.checkLeave({employee_id:D,type:"Annual",from_date:"2026-05-01",to_date:"2026-05-01"})).rejects.toThrow(/no working days/)});
 it("maternity is counted in calendar days and capped; other types honour their yearly cap",async()=>{
  expect(await LV.leaveDays("Maternity","2026-09-01","2026-09-30")).toBe(30);await LV.saveLeaveType("Sick",5,1,0);
  await expect(HR.requestLeave({employee_id:D,type:"Sick",from_date:"2026-06-02",to_date:"2026-06-09"})).rejects.toThrow(/limited to 5/);const ok=await HR.requestLeave({employee_id:D,type:"Sick",from_date:"2026-06-02",to_date:"2026-06-04"});R("UPDATE leave_requests SET status='Cancelled' WHERE id=?",[ok]);await LV.saveLeaveType("Sick","",1,0)});
 it("carry-over: unused days carry up to the cap, are used first, and lapse after the expiry month",async()=>{
  R("INSERT INTO leave_requests(employee_id,type,from_date,to_date,days,status) VALUES(?,'Annual','2026-02-02','2026-02-24',16,'Approved')",[D]);
  const none=await LV.leaveYear(D,2027,"2027-02-01");expect(none.carryIn).toBe(0);expect(none.balance).toBe(21);
  await LV.setHrSetting("leave_carry_max","5");await LV.setHrSetting("leave_carry_expiry_months","3");
  const y26=await LV.leaveYear(D,2026,"2026-12-31");expect(y26.carryIn).toBe(5);expect(y26.used).toBe(16);expect(y26.lapsed).toBe(0);expect(y26.balance).toBe(21+5-16);
  const y27=await LV.leaveYear(D,2027,"2027-02-01");expect(y27.carryIn).toBe(5);expect(y27.balance).toBe(26);expect(y27.expiry).toBe("2027-03-31");
  const late=await LV.leaveYear(D,2027,"2027-04-15");expect(late.lapsed).toBe(5);expect(late.balance).toBe(21);
  expect((await LV.leaveBalance(D,2027)).entitled).toBeGreaterThanOrEqual(21);
  await expect(LV.checkLeave({employee_id:D,type:"Annual",from_date:"2027-05-03",to_date:"2027-06-11"})).rejects.toThrow(/balance is 21/);
  await expect(LV.setHrSetting("leave_carry_max","-1")).rejects.toThrow()});
 it("first-year entitlement can be prorated for new starters",async()=>{await LV.setHrSetting("leave_prorate_first_year","1");const e=await HR.saveEmployee(emp("Eve",40000,{start_date:"2026-07-01"}));expect((await LV.leaveYear(e,2026,"2026-12-01")).entitled).toBe(10.5);await LV.setHrSetting("leave_prorate_first_year","0");expect((await LV.leaveYear(e,2026,"2026-12-01")).entitled).toBe(21)});
 it("a person cannot approve their own leave",async()=>{as("alice",["hr.approve","self.service"],false,20);const id=await SS.requestMyLeave({type:"Annual",from_date:"2026-08-03",to_date:"2026-08-04"});await expect(HR.decideLeave(id,true,"")).rejects.toThrow(/own leave/);as("hrx",["hr.approve"],false,30);await HR.decideLeave(id,true,"ok");expect(Q("SELECT status FROM leave_requests WHERE id=?",[id])[0].status).toBe("Approved");as("boss",[],true)});
});
describe.skipIf(!DatabaseSync)("V3.8 employment history, contracts, files, attendance",()=>{
 beforeAll(()=>as("boss",[],true));
 it("history is recorded automatically for hiring, role, department, type and status changes",async()=>{
  await HR.saveEmployee(emp("Dan",50000,{start_date:"2024-01-01",job_title:"Senior editor",department:"Editing"}),D);
  const h2=await PE.historyFor(D);const kinds=h2.map((x:any)=>x.kind);expect(kinds).toEqual(expect.arrayContaining(["Hired","Role change","Transfer"]));expect(h2.find((x:any)=>x.kind==="Role change").note).toMatch(/Senior editor/);
  await PE.addHistory(D,{kind:"Promotion",effective_from:"2026-06-01",job_title:"Head of editing"});expect((await PE.historyFor(D)).some((x:any)=>x.kind==="Promotion"&&x.job_title==="Head of editing")).toBe(true);await expect(PE.addHistory(D,{kind:"Nonsense"})).rejects.toThrow()});
 it("contracts: no overlap, renewal chain, ending, and the due list",async()=>{
  Q("SELECT 1");R("UPDATE employee_contracts SET status='Ended' WHERE employee_id=?",[A]);
  const c1=await PE.addContract({employee_id:D,kind:"Fixed-term",start_date:"2026-01-01",end_date:"2026-06-30"});
  await expect(PE.addContract({employee_id:D,kind:"Fixed-term",start_date:"2026-03-01",end_date:"2026-12-31"})).rejects.toThrow(/current contract/);await expect(PE.addContract({employee_id:B,kind:"Casual",start_date:"2026-03-16"})).rejects.toThrow(/end date/);
  const c2=await PE.renewContract(c1,{end_date:"2026-12-31",note:"good performance"});const all=await PE.contractsFor(D);expect(all.find((x:any)=>x.id===c1).status).toBe("Renewed");expect(all.find((x:any)=>x.id===c2)).toMatchObject({start_date:"2026-07-01",end_date:"2026-12-31",status:"Active",renewal_of:c1});
  expect((await PE.historyFor(D)).some((x:any)=>x.kind==="Contract renewal")).toBe(true);await expect(PE.renewContract(c1,{end_date:"2027-01-01"})).rejects.toThrow(/current contract/);await expect(PE.renewContract(c2,{end_date:"2026-06-01"})).rejects.toThrow(/after the new start/);
  const soon=new Date(Date.now()+10*864e5).toISOString().slice(0,10);R("UPDATE employee_contracts SET end_date=? WHERE id=?",[soon,c2]);expect((await PE.contractsDue(30)).some((x:any)=>x.id===c2)).toBe(true);await PE.endContract(c2,soon,"Contract completed");expect((await PE.contractsDue(30)).some((x:any)=>x.id===c2)).toBe(false)});
 it("scanned files: type and size limits, permission to open, shared with the employee, removed with the record",async()=>{
  const d1=await HR.addDoc({employee_id:A,kind:"ID copy",title:"National ID"}),d2=await HR.addDoc({employee_id:A,kind:"Warning",title:"Warning letter"});
  await expect(PE.attachDocFiles(d1,[{name:"run.exe",size:10,data:"QQ=="}])).rejects.toThrow(/not allowed/);await expect(PE.attachDocFiles(d1,[{name:"big.pdf",size:21*1024*1024,data:"QQ=="}])).rejects.toThrow(/20 MB/);
  expect(await PE.attachDocFiles(d1,[{name:"id-front.jpg",size:100,data:"QQ=="},{name:"id-back.jpg",size:100,data:"QQ=="}])).toBe(2);await PE.attachDocFiles(d2,[{name:"warning.pdf",size:50,data:"QQ=="}]);
  expect((await PE.docFiles(d1)).length).toBe(2);expect((await PE.storageUsed())).toMatchObject({files:3,bytes:250});
  as("clerk",["hr.view"],false,31);expect(await PE.docFiles(d1)).toEqual([]);await expect(PE.saveEmpFile(Q("SELECT id FROM documents WHERE entity='employee_doc' LIMIT 1")[0].id)).rejects.toThrow(/cannot open/);await expect(PE.attachDocFiles(d1,[])).rejects.toThrow(/Permission/);
  as("alice",["self.service"],false,20);const mine=await SS.myDocs();expect(mine.map((d:any)=>d.title)).toEqual(["National ID"]);expect(mine[0].files.length).toBe(2);const fid=mine[0].files[0].id;expect(await PE.saveEmpFile(fid)).toBe("id-front.jpg");
  as("boss",[],true);await PE.deleteEmpFile(fid);expect((await PE.docFiles(d1)).length).toBe(1);await PE.deleteDocRecord(d1);expect(Q("SELECT COUNT(*) n FROM documents WHERE entity='employee_doc' AND entity_id=?",[d1])[0].n).toBe(0)});
 it("attendance: bulk mark skips non-working days and people on leave; reports use working days",async()=>{
  await expect(PE.markAllPresent("2026-03-01")).rejects.toThrow(/weekend or a public holiday/);await expect(PE.markAllPresent("2026-05-01")).rejects.toThrow(/weekend or a public holiday/);await expect(PE.markAllPresent("2099-01-05")).rejects.toThrow(/future/);
  const n=await PE.markAllPresent("2026-03-02");expect(n).toBeGreaterThanOrEqual(1);expect(await PE.markAllPresent("2026-03-02")).toBe(0);
  R("INSERT OR REPLACE INTO attendance(employee_id,date,status) VALUES(?,'2026-03-03','Late'),(?,'2026-03-04','Absent'),(?,'2026-03-05','Late')",[A,A,A]);
  const sum=await PE.hrReport("Attendance summary",{from:"2026-03-01",to:"2026-03-31"});const a=sum.rows.find((r:any)=>r.Employee==="Alice");expect(a["Working days"]).toBe(22);expect(a["Leave days"]).toBe(2);expect(a.Late).toBe(2);expect(a.Absent).toBe(1);expect(a.Present).toBe(1);expect(a["Attendance %"]).toBe(15);expect(a["Not marked"]).toBe(16);
  const bob=sum.rows.find((r:any)=>r.Employee==="Bob");expect(bob["Working days"]).toBe(12);const late=await PE.hrReport("Lateness and absence",{from:"2026-03-01",to:"2026-03-31"});expect(late.rows[0]).toMatchObject({Employee:"Alice",Incidents:3,Flag:"Review"});
  const day=await PE.hrReport("Attendance by day",{from:"2026-03-02",to:"2026-03-06"});expect(day.rows).toHaveLength(5);expect(day.rows[0].Present).toBeGreaterThanOrEqual(1);
  const hc=await PE.hrReport("Headcount and turnover",{from:"2026-03-01",to:"2026-03-31"});expect(hc.rows[0]).toMatchObject({Hires:1,Leavers:1});expect(hc.rows[0].Closing).toBe(hc.rows[0].Opening);
  for(const k of PE.HRREPORTS)expect((await PE.hrReport(k,{from:"2026-01-01",to:"2026-12-31"})).rows).toBeInstanceOf(Array);as("nobody",[],false,40);await expect(PE.hrReport("Leave taken",{from:"2026-01-01",to:"2026-12-31"})).rejects.toThrow(/Permission/);as("boss",[],true)});
});
describe.skipIf(!DatabaseSync)("V3.8 P9, P10 and iTax files",()=>{
 beforeAll(async()=>{as("boss",[],true);const r=await HR.prepareRun("2026-03");await HR.reviewRun(r.id);await HR.approveRun(r.id)});
 it("P9 has a row per month, totals equal the payslips, and relief never exceeds the tax charged",async()=>{
  const d=await TX.p9Data(A,2026);expect(d.rows).toHaveLength(12);const s=slip(A);const mar=d.rows[2];expect(mar).toMatchObject({month:"March",gross:s.gross_cents,nssf:s.nssf_cents,shif:s.shif_cents,ahl:s.ahl_cents,chargeable:s.taxable_cents,tax:s.tax_cents,paye:s.paye_cents});
  expect(mar.tax-mar.personal-mar.insurance).toBe(mar.paye);expect(d.rows[0].gross).toBe(0);expect(d.total.paye).toBe(s.paye_cents);expect(d.total.gross).toBe(s.gross_cents)});
 it("P10 rows carry valid PINs and amounts in KES that add up to payroll; problems are listed first",async()=>{
  const p=await TX.p10Data(2026);const total=Q("SELECT SUM(paye_cents) n FROM payslips")[0].n/100;expect(p.rows.reduce((t:number,r:any)=>t+r["PAYE Tax (J-K)"],0)).toBeCloseTo(total,2);
  const al=p.rows.find((r:any)=>r["Name of Employee"]==="Alice");expect(al["PIN of Employee"]).toBe("A123456789B");expect(al["Residential Status"]).toBe("Resident");expect(Object.keys(al)).toEqual(TX.ITAX_COLUMNS);expect(al["Total Cash Pay"]).toBe(al["Total Gross Pay"]);
  const t=p.checks.map((c:any)=>c.text).join("|");expect(t).toMatch(/Bob has no KRA PIN/);expect(t).toMatch(/Cara: the KRA PIN "BAD"/);expect(TX.validPin("A123456789B")).toBe(true);expect(TX.validPin("123456789")).toBe(false);expect(p.support[0]).toHaveProperty("Housing levy")});
 it("monthly PAYE return uses the same layout; tax files need the permission",async()=>{
  const m=await TX.payeMonthData("2026-03");expect(m.rows).toHaveLength(4);as("clerk",["payroll.view"],false,31);await expect(TX.p10Data(2026)).rejects.toThrow(/payroll.tax/);await expect(TX.p9Data(A,2026)).rejects.toThrow(/cannot view/);as("boss",[],true)});
});
describe.skipIf(!DatabaseSync)("V3.8 employee self-service",()=>{
 it("an employee sees only their own approved payslips, leave and tax card",async()=>{
  as("boss",[],true);const r=await HR.prepareRun("2026-04");void r;as("alice",["self.service"],false,20);
  const slips=await SS.mySlips();expect(slips).toHaveLength(1);expect(slips[0].employee_id).toBe(A);expect(slips[0].period).toBe("2026-03");
  const prof=await SS.myProfile();expect(prof.full_name).toBe("Alice");expect(prof).not.toHaveProperty("basic_cents");const lv=await SS.myLeave(2026);expect(lv.year.entitled).toBeGreaterThan(0);expect(lv.requests.every((x:any)=>x.employee_id===A)).toBe(true);
  const id=await SS.requestMyLeave({type:"Annual",from_date:"2026-09-07",to_date:"2026-09-08"});expect(Q("SELECT employee_id,status FROM leave_requests WHERE id=?",[id])[0]).toMatchObject({employee_id:A,status:"Pending"});await SS.withdrawMyLeave(id);expect(Q("SELECT status FROM leave_requests WHERE id=?",[id])[0].status).toBe("Cancelled");
  const p9=await SS.myP9(2026);expect(p9.employee.id).toBe(A);await expect(TX.p9Data(D,2026)).rejects.toThrow(/cannot view/);const att=await SS.myAttendance("2026-03");expect(att.rows.every((x:any)=>x.date.startsWith("2026-03"))).toBe(true);expect(att.counts.Late).toBe(2)});
 it("someone not linked to an employee, or without the permission, gets a clear message",async()=>{as("nolink",["self.service"],false,21);await expect(SS.mySlips()).rejects.toThrow(/not linked/);as("rando",[],false,22);await expect(SS.mySlips()).rejects.toThrow(/not available/);await expect(HR.saveEmployee(emp("Dup",1,{user_id:20}))).rejects.toThrow();
  as("boss",[],true);await expect(HR.saveEmployee(emp("Dup",1,{user_id:20}))).rejects.toThrow(/already linked/);expect(Q("SELECT perm FROM role_permissions WHERE role_id=(SELECT id FROM roles WHERE name='Employee')").map((r:any)=>r.perm)).toEqual(["self.service"])});
});
describe.skipIf(!DatabaseSync)("V3.8 productivity analytics",()=>{
 beforeAll(()=>{as("boss",[],true);R("INSERT INTO clients(name) VALUES('Jane')");R("INSERT INTO writers(full_name,classification,employee_id) VALUES('Wanda','Freelance writer',?)",[A]);
  const o=(n:string,dl:string,st:string,ev:[string,string,string][])=>{R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents,created_at,pages_submitted) VALUES(?,1,'T',10,?,?,1,30000,'2026-04-30 08:00:00',10)",[n,dl,st]);const id=Q("SELECT id FROM orders WHERE number=?",[n])[0].id;for(const [k,d,a] of ev)R("INSERT INTO order_events(order_id,username,kind,detail,at) VALUES(?,?,?,?,?)",[id,"alice",k,d,a])};
  o("W-1","2026-05-05","Approved",[["assigned","Assigned to Wanda","2026-05-01 10:00:00"],["status","In progress → Submitted","2026-05-03 10:00:00"],["status","Submitted → Approved (10 pages)","2026-05-04 09:00:00"]]);
  o("W-2","2026-05-05","Approved",[["assigned","Assigned to Wanda","2026-05-01 10:00:00"],["status","In progress → Submitted","2026-05-07 10:00:00"],["status","Submitted → Revision requested: fix","2026-05-08 10:00:00"],["status","Revision requested → Submitted","2026-05-09 10:00:00"],["status","Submitted → Approved (10 pages)","2026-05-10 10:00:00"]]);
  o("W-3","2026-05-10","Approved",[["assigned","Assigned to Wanda","2026-05-02 10:00:00"],["status","In progress → Submitted","2026-05-04 10:00:00"],["status","Submitted → Approved (10 pages)","2026-05-05 10:00:00"]]);
  o("W-4","2026-05-06","Submitted",[["assigned","Assigned to Wanda","2026-05-02 10:00:00"],["status","In progress → Submitted","2026-05-06 10:00:00"]]);
  o("W-5","2026-05-06","In progress",[["assigned","Assigned to Wanda","2026-05-02 10:00:00"]])});
 it("turnaround, on-time, revision and first-time approval come from the order history",async()=>{
  const ids=(n:string)=>Q("SELECT id FROM orders WHERE number=?",[n])[0].id;await AN.rateOrder(ids("W-1"),5,"great");await AN.rateOrder(ids("W-3"),4);await AN.rateOrder(ids("W-1"),5,"still great");await expect(AN.rateOrder(ids("W-5"),3)).rejects.toThrow(/after it has been submitted/);await expect(AN.rateOrder(ids("W-1"),6)).rejects.toThrow(/1 to 5/);
  const r=await AN.writerAnalytics("2026-05-01","2026-05-31");const w=r.rows.find((x:any)=>x.Writer==="Wanda");
  expect(w).toMatchObject({Orders:4,Pages:40,"On-time %":75,"Avg turnaround (days)":3.5,"Revision rate %":25,"Revisions per order":0.25,"Approved first time %":66.7,"Avg rating (1-5)":4.5,"Orders rated":2,"Quality score":76.6,"Overdue now":1});
  expect(r.rows.at(-1).Writer).toBe("TEAM");expect(r.note).toMatch(/35%/);expect((await AN.writerAnalytics("2026-06-01","2026-06-30")).rows).toEqual([]);
  const t=await AN.writerTrend(1,"2026-01-01","2026-12-31");expect(t[0]).toMatchObject({Month:"2026-05",Orders:4});as("nobody",[],false,40);await expect(AN.writerAnalytics("2026-05-01","2026-05-31")).rejects.toThrow(/Permission/);as("boss",[],true)});
 it("writers with fewer than 3 orders are not scored",async()=>{R("INSERT INTO writers(full_name,classification) VALUES('Newbie','Freelance writer')");R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents,pages_submitted) VALUES('N-1',1,'T',5,'2026-05-20','Submitted',2,30000,5)");const id=Q("SELECT id FROM orders WHERE number='N-1'")[0].id;R("INSERT INTO order_events(order_id,username,kind,detail,at) VALUES(?,'x','status','In progress → Submitted','2026-05-19 10:00:00')",[id]);
  const w=(await AN.writerAnalytics("2026-05-01","2026-05-31")).rows.find((x:any)=>x.Writer==="Newbie");expect(w["Quality score"]).toBe("");expect(w["On-time %"]).toBe(100)});
 it("employee productivity combines attendance, tasks and order activity",async()=>{
  R("INSERT INTO tasks(title,assignee,created_by,status,due_date,created_at,done_at) VALUES('t1','alice','boss','Done','2026-05-10','2026-05-02 08:00:00','2026-05-09 10:00:00'),('t2','alice','boss','Done','2026-05-10','2026-05-02 08:00:00','2026-05-12 10:00:00'),('t3','alice','boss','Open','2026-05-15','2026-05-03 08:00:00',NULL)");
  R("INSERT INTO performance_reviews(employee_id,date,kind,rating) VALUES(?,'2026-05-20','Quarterly',4)",[A]);
  const r=await AN.employeeProductivity("2026-05-01","2026-05-31");const a=r.rows.find((x:any)=>x.Employee==="Alice");
  expect(a).toMatchObject({"Tasks assigned":3,"Tasks done":2,"Done on time %":50,"Orders assigned":5,"Work reviewed":4,"Pages written":0,"Avg review rating (1-5)":4});expect(a["Tasks overdue now"]).toBeGreaterThanOrEqual(1);const d=r.rows.find((x:any)=>x.Employee==="Dan");expect(d["Tasks assigned"]).toBe("");
  as("hr",["analytics.staff","hr.view"],false,50);expect((await AN.employeeProductivity("2026-05-01","2026-05-31")).rows.length).toBeGreaterThan(2);as("nobody",[],false,40);await expect(AN.employeeProductivity("2026-05-01","2026-05-31")).rejects.toThrow(/Permission/);as("boss",[],true)});
});
describe.skipIf(!DatabaseSync)("V3.8 upgrade from V3.7",()=>{
 it("keeps data: existing contracts become contract records, every employee gets a Hired entry, payslips are untouched",()=>{
  const db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter((x:string)=>x.trim()))db.exec(s);for(const m of MIGRATIONS.filter(m=>m.version<=3008))for(const s of m.sql)db.exec(s);
  db.prepare("INSERT INTO employees(emp_no,full_name,start_date,category,job_title) VALUES('E1','Old Timer','2024-02-01','Secretary / admin','Clerk')").run();db.prepare("INSERT INTO employee_docs(employee_id,kind,title,issued,expires) VALUES(1,'Contract','Employment contract','2025-01-01','2026-12-31'),(1,'Warning','W','2025-02-01',NULL)").run();
  db.prepare("INSERT INTO payroll_runs(period,status) VALUES('2026-01','Paid')").run();db.prepare("INSERT INTO payslips(run_id,employee_id,gross_cents,net_cents) VALUES(1,1,500000,400000)").run();
  for(const s of MIGRATIONS.find(m=>m.version===3009)!.sql)db.exec(s);
  expect(db.prepare("SELECT kind,start_date,end_date,status FROM employee_contracts").all().map((r:any)=>({...r}))).toEqual([{kind:"Fixed-term",start_date:"2025-01-01",end_date:"2026-12-31",status:"Active"}]);expect(db.prepare("SELECT kind,effective_from,job_title FROM employment_history").all().map((r:any)=>({...r}))).toEqual([{kind:"Hired",effective_from:"2024-02-01",job_title:"Clerk"}]);
  expect(db.prepare("SELECT shared FROM employee_docs ORDER BY id").all().map((r:any)=>r.shared)).toEqual([1,0]);const s=db.prepare("SELECT gross_cents,net_cents,days_paid,unpaid_leave_days FROM payslips").get() as any;expect({...s}).toEqual({gross_cents:500000,net_cents:400000,days_paid:null,unpaid_leave_days:0});
  expect(db.prepare("SELECT COUNT(*) n FROM leave_types").get()).toMatchObject({n:7});expect(db.prepare("SELECT value FROM hr_settings WHERE key='proration_basis'").get()).toMatchObject({value:"calendar"})});
});
