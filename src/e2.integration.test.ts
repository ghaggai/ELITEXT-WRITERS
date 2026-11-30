import {vi,describe,it,expect,beforeAll} from "vitest";import fs from "node:fs";import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
const h=vi.hoisted(()=>({db:null as any,user:null as any}));
vi.mock("./lib",()=>{const run=(s:string,a:any[]=[])=>{const r=h.db.prepare(s).run(...a);return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}};
 const q=async(s:string,a:any[]=[])=>h.db.prepare(s).all(...a).map((r:any)=>({...r}));const xs=async(s:string,a:any[]=[])=>run(s,a);
 const nextNo=async(k:string,p:string)=>{const y=new Date().getFullYear(),key=k+"-"+y;run("INSERT INTO invoice_sequences(key,last) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET last=last+1",[key]);return `${p}-${y}-${String(h.db.prepare("SELECT last FROM invoice_sequences WHERE key=?").get(key).last).padStart(4,"0")}`};
 const releaseNo=async(k:string,no:string)=>{run("UPDATE invoice_sequences SET last=last-1 WHERE key=? AND last=?",[k+"-"+new Date().getFullYear(),parseInt(no.split("-").pop()!,10)])};
 return {q,x:xs,xs,audit:async()=>{},me:()=>h.user,allowed:(p:string)=>!!h.user&&(h.user.admin||h.user.perms.has(p)),nextNo,releaseNo,pickFile:async()=>null,saveBase64:async()=>null}});
import {MIGRATIONS} from "./migrations";
let AC:any,RC:any,TK:any,NT:any,EX:any;const R=(s:string,a:any[]=[])=>h.db.prepare(s).run(...a);const Q=(s:string,a:any[]=[])=>h.db.prepare(s).all(...a);
const as=(username:string,perms:string[],admin=false,id=1)=>{h.user={id,username,admin,perms:new Set(perms)}};
const O=(y:string)=>({from:y+"-01-01",to:y+"-03-31",ccy:"KES"});
beforeAll(async()=>{if(!DatabaseSync)return;h.db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter(x=>x.trim()))h.db.exec(s);for(const m of MIGRATIONS)for(const s of m.sql)h.db.exec(s);h.db.prepare("INSERT INTO suppliers(name,ccy) VALUES('AdCo','KES')").run();
 as("boss",[],true);AC=await import("./acct");RC=await import("./recon");TK=await import("./tasks");NT=await import("./notify");EX=await import("./exp");await AC.addRate("2026-01-01",130,"t");
 for(const [i,n] of [[1,"boss"],[2,"sec"],[3,"mgr"],[4,"wr"]] as any)R("INSERT INTO users(id,username,full_name,role_id,pw_hash,pw_salt,pw_iter) VALUES(?,?,?,1,'x','x',1)",[i,n,n])});
describe.skipIf(!DatabaseSync)("budgets, dashboards, payables",()=>{
 it("budgets spread exactly over 12 months and need permission",async()=>{as("sec",[]);await expect(AC.saveBudget(2026,{"6100":1000})).rejects.toThrow(/Permission/);as("boss",[],true);await AC.saveBudget(2026,{"4000":120000,"6100":24000.01,"6400":0});
  expect(Q("SELECT COUNT(*) n FROM budgets WHERE account_code='4000'")[0].n).toBe(12);expect(Q("SELECT SUM(amount_cents) s FROM budgets WHERE account_code='6100'")[0].s).toBe(2400001);expect(Q("SELECT COUNT(*) n FROM budgets WHERE account_code='6400'")[0].n).toBe(0);
  await expect(AC.saveBudget(2026,{"1020":5})).rejects.toThrow(/cannot be budgeted/);await AC.saveBudget(2026,{"6100":24000});expect(Q("SELECT SUM(amount_cents) s FROM budgets WHERE account_code='6100'")[0].s).toBe(2400000)});
 it("budget vs actual compares ledger figures with the budget for the period",async()=>{await AC.postManual({date:"2026-02-10",memo:"Sale",ccy:"USD",lines:[{a:"1100",dr:100,cr:0},{a:"4000",dr:0,cr:100}]});await AC.recordExpense({date:"2026-02-12",expense:"6100",amount:5000,ccy:"KES",paid_from:"1020",memo:"Hosting"});
  const r=await AC.report("Budget vs actual",O("2026")),row=(c:string)=>r.rows.find((x:any)=>x.Account.startsWith(c));
  expect(row("4000")).toMatchObject({Budget:30000,Actual:13000,Variance:-17000,"% of budget":43.3});expect(row("6100")).toMatchObject({Budget:6000,Actual:5000,Variance:1000});expect(r.rows.at(-1)).toMatchObject({Account:"NET PROFIT",Budget:24000,Actual:8000,Variance:-16000});
  await expect(AC.report("Budget vs actual",{from:"2025-12-01",to:"2026-03-31",ccy:"KES"})).rejects.toThrow(/one calendar year/)});
 it("dashboard series and expense mix come from the ledger",async()=>{const s=await AC.monthlySeries("KES",2026);expect(s[1]).toMatchObject({label:"Feb",a:13000,b:5000});expect(s[0]).toMatchObject({a:0,b:0});expect((await AC.expenseMix("KES","2026-01-01","2026-12-31"))[0]).toMatchObject({value:5000})});
 it("accounts payable lists approved unpaid expenses with overdue flags",async()=>{as("sec",["expenses.submit"],false,2);const id=await EX.createExpense({date:"2026-02-01",due_date:"2026-02-20",category:"6200",description:"Ads",supplier:"AdCo",amount:900,ccy:"KES"});R("INSERT INTO documents(entity,entity_id,name,size,data) VALUES('expense',?,'r',1,'Q')",[id]);await EX.submitExpense(id);as("mgr",["expenses.approve"],false,3);await EX.decideExpense(id,true,"");
  const r=await AC.report("Accounts payable",O("2026"));expect(r.rows[0]).toMatchObject({Supplier:"AdCo","Amount (KES)":900,"Amount (USD)":"",Status:"OVERDUE"})});
});
describe.skipIf(!DatabaseSync)("bank reconciliation",()=>{
 it("reconciles a statement line by line and carries the balance forward",async()=>{as("boss",[],true);await AC.postManual({date:"2026-02-01",memo:"Capital",ccy:"KES",lines:[{a:"1020",dr:20000,cr:0},{a:"3000",dr:0,cr:20000}]});await AC.syncPosting();
  const id=await RC.startRecon("1020","2026-02-28",15000);await expect(RC.startRecon("1020","2026-02-28",1)).rejects.toThrow(/open reconciliation/);let v=await RC.reconView(id);expect(v.lines.length).toBe(2);expect(v.diff).toBe(1500000);await expect(RC.finishRecon(id)).rejects.toThrow(/difference/);
  for(const l of v.lines)await RC.toggleLine(id,l.id,true);v=await RC.reconView(id);expect(v.diff).toBe(0);await RC.finishRecon(id);await expect(RC.startRecon("1020","2026-02-15",1)).rejects.toThrow(/already reconciled/);
  await AC.recordExpense({date:"2026-03-05",expense:"6100",amount:1000,ccy:"KES",paid_from:"1020",memo:"x"});const id2=await RC.startRecon("1020","2026-03-31",14000);const v2=await RC.reconView(id2);expect(v2.opening).toBe(1500000);expect(v2.lines.length).toBe(1);expect(v2.lines[0].mine).toBeFalsy();
  await expect(RC.toggleLine(id,v.lines[0].id,false)).rejects.toThrow(/finished/);await RC.deleteDraft(id2);expect(Q("SELECT COUNT(*) n FROM reconciliations WHERE status='Draft'")[0].n).toBe(0)});
 it("only authorised users can reconcile and only cash accounts",async()=>{as("sec",[],false,2);await expect(RC.startRecon("1020","2026-04-30",1)).rejects.toThrow(/Permission/);as("boss",[],true);await expect(RC.startRecon("6100","2026-04-30",1)).rejects.toThrow(/cash or bank/)});
});
describe.skipIf(!DatabaseSync)("tasks and notifications",()=>{
 it("people create tasks for themselves; managers assign to others; only involved people change them",async()=>{as("sec",[],false,2);const t=await TK.createTask({title:"Call client",due_date:"2026-01-01"});expect(Q("SELECT assignee FROM tasks WHERE id=?",[t])[0].assignee).toBe("sec");await expect(TK.createTask({title:"x",assignee:"wr"})).rejects.toThrow(/for yourself/);
  as("wr",[],false,4);await expect(TK.setTaskStatus(t,"Done")).rejects.toThrow(/cannot change/);await expect(TK.addTaskComment(t,"hi")).rejects.toThrow(/cannot comment/);
  as("mgr",["tasks.manage"],false,3);const t2=await TK.createTask({title:"Review essays",assignee:"wr",priority:"High",due_date:"2099-01-01"});await TK.addTaskComment(t2,"please start");as("wr",[],false,4);await TK.setTaskStatus(t2,"Done");expect(Q("SELECT done_at FROM tasks WHERE id=?",[t2])[0].done_at).toBeTruthy();
  as("mgr",["tasks.manage"],false,3);await TK.reassignTask(t,"wr");as("sec",[],false,2);await expect(TK.reassignTask(t,"sec")).rejects.toThrow(/Permission/);await expect(TK.createTask({title:"",})).rejects.toThrow(/title/)});
 it("notifications show each person only what they may act on",async()=>{R("INSERT INTO clients(name) VALUES('C')");R("INSERT INTO orders(number,client_id,title,pages,deadline,status) VALUES('O1',1,'T',5,'2026-01-01','New')");
  R("INSERT INTO writers(full_name,user_id) VALUES('W',4)");R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id) VALUES('O2',1,'T2',5,'2099-01-01','Assigned',1)");
  as("sec",["orders.view","orders.assign","orders.status","expenses.submit"],false,2);let k=(await NT.notifications()).map((n:any)=>n.key);expect(k).toContain("ord-unassigned");expect(k).toContain("ord-late");expect(k).not.toContain("exp-approve");expect(k).not.toContain("inv-late");expect(k).not.toContain("post");
  as("mgr",["expenses.approve"],false,3);as("sec2",["expenses.submit"],false,2);const e=await EX.createExpense({date:"2026-03-01",category:"6100",description:"x",amount:100,ccy:"KES"});R("INSERT INTO documents(entity,entity_id,name,size,data) VALUES('expense',?,'r',1,'Q')",[e]);await EX.submitExpense(e);
  as("mgr",["expenses.approve"],false,3);k=(await NT.notifications()).map((n:any)=>n.key);expect(k).toContain("exp-approve");expect(k).not.toContain("ord-unassigned");
  as("wr",["portal.writer"],false,4);k=(await NT.notifications()).map((n:any)=>n.key);expect(k).toContain("w-new");expect(k).not.toContain("exp-approve");expect(k).not.toContain("ord-unassigned");
  as("boss",[],true,1);k=(await NT.notifications()).map((n:any)=>n.key);for(const key of ["ord-unassigned","exp-approve","inv-late"])if(key!=="inv-late")expect(k).toContain(key);as("nobody",[],false,9);expect(await NT.notifications()).toEqual([])});
 it("order attachments: staff and the assigned writer only",async()=>{as("sec",["orders.edit"],false,2);expect(await EX.canAttach("order",1)).toBe(true);as("wr",["portal.writer"],false,4);expect(await EX.canAttach("order",2)).toBe(true);expect(await EX.canAttach("order",1)).toBe(false);as("nobody",[],false,9);expect(await EX.canAttach("order",1)).toBe(false);expect(await EX.canAttach("expense",1)).toBe(true)});
});
