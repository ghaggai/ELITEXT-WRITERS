// @vitest-environment jsdom
import {vi,describe,it,expect,beforeAll,afterAll} from "vitest";import {createRequire} from "node:module";
import {render,screen,fireEvent,waitFor,cleanup,within} from "@testing-library/react";
const req=createRequire(import.meta.url);let DatabaseSync:any=null;try{DatabaseSync=req("node:sqlite").DatabaseSync}catch{}
const h=vi.hoisted(()=>({db:null as any}));
const nz=(a:any[])=>a.map(v=>v===undefined?null:typeof v==="boolean"?+v:v);
vi.mock("@tauri-apps/plugin-sql",()=>({default:{load:async()=>({select:async(s:string,a:any[]=[])=>h.db.prepare(s.replace(/\$\d+/g,"?")).all(...nz(a)).map((r:any)=>({...r})),
 execute:async(s:string,a:any[]=[])=>{const r=h.db.prepare(s.replace(/\$\d+/g,"?")).run(...nz(a));return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}}})}}));
vi.mock("@tauri-apps/plugin-dialog",()=>({save:vi.fn(async()=>null),open:vi.fn(async()=>null),ask:vi.fn(async()=>true),message:vi.fn(async()=>{})}));
vi.mock("@tauri-apps/plugin-fs",()=>({writeFile:vi.fn(),writeTextFile:vi.fn(async()=>{}),readTextFile:vi.fn(),readFile:vi.fn(),mkdir:vi.fn(async()=>{}),BaseDirectory:{AppConfig:1}}));
vi.mock("@tauri-apps/plugin-opener",()=>({openPath:vi.fn(),openUrl:vi.fn()}));
const errors:string[]=[];
beforeAll(()=>{if(!DatabaseSync)return;h.db=new DatabaseSync(":memory:");if(!(globalThis as any).crypto?.subtle)Object.defineProperty(globalThis,"crypto",{value:req("node:crypto").webcrypto,configurable:true});
 vi.spyOn(console,"error").mockImplementation((...a:any[])=>{const m=a.map(x=>x?.stack||String(x)).join(" ");if(!/not wrapped in act|act\(/.test(m))errors.push(m)});
 window.addEventListener("unhandledrejection",e=>{errors.push("unhandled rejection: "+String((e as any).reason?.stack||(e as any).reason))})});
afterAll(()=>cleanup());
const click=(name:string|RegExp)=>fireEvent.click(screen.getByRole("button",{name}));
const nav=(name:string)=>fireEvent.click(within(document.querySelector("nav")!).getByRole("button",{name}));
const tabs=()=>document.querySelector(".pg .tabs") as HTMLElement;
const tab=(name:string)=>fireEvent.click(within(tabs()).getByRole("button",{name}));
const heading=(t:string)=>waitFor(()=>expect(document.querySelector("h1")?.textContent).toBe(t),{timeout:8000});
const noErrors=()=>{const e=errors.splice(0);expect(e).toEqual([])};
const PAGES:[string,string][]=["Dashboard","Tasks","My HR","Sales",["Client Journey","Client journey"],"Clients","Orders","Services & Pricing",["Production & Intelligence","Production & Business Intelligence"],"Invoices","Payments","Expenses","Suppliers","Accounting","Owner's Pay","Employees","Writers","Attendance & Leave","Writer Earnings","Payroll","Billing Reports","Analytics","Users & Roles","Settings"].map(n=>Array.isArray(n)?n:[n,n]) as [string,string][];
const TABS:Record<string,string[]>={Accounting:["Journal","Reconciliation","Chart of accounts","Exchange rates","Recurring","Assets","Budgets","Withholding tax","Year-end","Reports","Overview"],Employees:["Contracts","Documents","Performance","Reports","Employees"],"Attendance & Leave":["Leave","Holidays","Policies","Attendance"],Payroll:["Statutory settings","Reports","Tax returns","Runs"],Expenses:["Expense rules","Writer payment rules","Payroll rules","Recurring","Expenses"],Sales:["Leads","My clients","Team performance","Pipeline","Client relationships"],"My HR":["Leave","Attendance","Documents","Profile","Payslips"],"Users & Roles":["Roles & permissions","Sign-in history","Users"],"Production & Intelligence":["Editorial","Talent","Client relationships","Financial intelligence"],Settings:["Payment details","Order approvals","Appearance & data","Audit trail","Business"]};
async function visitAll(){for(const [btn,h1] of PAGES){nav(btn);await heading(h1);await new Promise(r=>setTimeout(r,60));for(const t of btn==="My HR"?[]:TABS[btn]||[]){tab(t);await new Promise(r=>setTimeout(r,60))}noErrors()}}
describe.skipIf(!DatabaseSync)("the real app, end to end",()=>{
 it("first launch: create administrator and open every page and tab (empty database)",async()=>{
  const {default:App}=await import("./App");render(<App/>);
  await screen.findByRole("button",{name:/create administrator/i},{timeout:20000});
  fireEvent.change(screen.getByPlaceholderText("Your full name"),{target:{value:"Haggai Owner"}});fireEvent.change(screen.getByPlaceholderText("Username"),{target:{value:"haggai"}});
  fireEvent.change(screen.getByPlaceholderText(/^Password/),{target:{value:"Secret1234"}});fireEvent.change(screen.getByPlaceholderText("Repeat password"),{target:{value:"Secret1234"}});
  click(/create administrator/i);await waitFor(()=>{if(!document.querySelector("nav"))throw new Error("waiting for the app to open")},{timeout:30000});await heading("Dashboard");noErrors();await visitAll();fireEvent.click(screen.getByRole("button",{name:"Notifications"}));await waitFor(()=>{if(!document.querySelector(".md"))throw new Error("no alerts panel")});noErrors();fireEvent.click(document.querySelector(".md .x")!)},120000);
});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const pages=()=>[...document.querySelectorAll("nav button.nav-i")].map(b=>b.textContent);
async function openRows(){const rows=[...document.querySelectorAll(".pg tr.c, .pg td.c")].slice(0,2);let n=0;for(const r of rows){fireEvent.click(r);await sleep(250);if(document.querySelector(".md")){n++;noErrors();const x=document.querySelector(".md .x");if(x)fireEvent.click(x);await sleep(50)}}return n}
async function visitWithRows(){let opened=0;for(const [btn,h1] of PAGES){if(btn==="Invoices")continue;nav(btn);await heading(h1);await sleep(80);for(const t of ["Journal","Employees","Runs","Expenses"]){const b=tabs()?within(tabs()).queryAllByRole("button",{name:t}):[];if(b.length&&(TABS[btn]||[]).includes(t)){fireEvent.click(b[0]);await sleep(60)}}opened+=await openRows();noErrors();for(const t of btn==="My HR"?[]:TABS[btn]||[]){tab(t);await sleep(60);opened+=await openRows();noErrors()}}return opened}
const signIn=async(u:string,p:string)=>{fireEvent.change(screen.getByPlaceholderText("Username"),{target:{value:u}});fireEvent.change(screen.getByPlaceholderText("Password"),{target:{value:p}});click("Sign in");await waitFor(()=>{if(!document.querySelector("nav")&&!document.body.textContent?.includes("Choose a new password"))throw new Error("not signed in")},{timeout:20000})};
const signOut=async()=>{click("Account menu");fireEvent.click(screen.getByRole("menuitem",{name:"Sign out"}));await screen.findByRole("button",{name:"Sign in"})};
describe.skipIf(!DatabaseSync)("realistic data, permissions and upgrades",()=>{
 it("with real business data every page, tab and detail view opens without errors",async()=>{
  const L=await import("./lib"),AC=await import("./acct"),O=await import("./ops"),H=await import("./hr"),EX=await import("./exp");
  await AC.addRate("2026-01-01",130,"test");await L.x("INSERT INTO clients(name,email,phone,type,status,onboarded) VALUES('Jane Client','jane@x.com','+1555','Individual','Active','2026-01-01')");await L.x("INSERT INTO client_billing_details(client_id,billing_name,address,company) VALUES(1,'Jane','1 Road','Uni')");
  await L.x("UPDATE services SET rate=10 WHERE id=1");await L.x("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES('ELX-2026-0001',1,'2026-01-10','2026-01-24',200,200,'sent',?)",[JSON.stringify({name:"Jane"})]);
  await L.x("INSERT INTO invoice_items(invoice_id,service_name,qty,unit,rate,total) VALUES(1,'Academic Writing',20,'page',10,200)");await L.x("INSERT INTO payments(client_id,invoice_id,amount,date,reference,method) VALUES(1,1,120,'2026-01-20','W1','Wise bank transfer (USD)')");await L.x("INSERT INTO receipts(number,payment_id) VALUES('RCT-2026-0001',1)");
  await L.x("INSERT INTO write_offs(number,invoice_id,client_id,amount,date,reason) VALUES('WO-2026-0001',1,1,80,'2026-02-01','test')");
  await O.saveWriter({full_name:"Wanjiku",classification:"Freelance writer",status:"Active",kra_pin:"A00",wht_category:""});await O.setWriterRate(1,0,300);
  for(const [t,p] of [["Essay A",10],["Thesis B",100]] as any){const id=await O.createOrder({client_id:1,title:t,service_id:1,pages:p,deadline:"2026-12-01",priority:"Normal",instructions:"x"});await O.assignOrder(id,1,"");await O.moveOrder(id,"In progress",{});await L.x("INSERT INTO documents(entity,entity_id,name,size,data,uploaded_by,kind) VALUES('order',?,'final.docx',1,'Q','wr','deliverable')",[id]);await O.moveOrder(id,"Submitted",{pages:p});await expect(O.moveOrder(id,"Approved",{pages:p})).rejects.toThrow("Final editorial approval");await L.x("UPDATE editorial_workflows SET current_stage='Delivered',status='Approved' WHERE order_id=?",[id]);await O.moveOrder(id,"Approved",{pages:p});await O.approveEarning(id);await O.payEarning(id,"MP"+id,"2026-03-20")}
  await O.createOrder({client_id:1,title:"Open order",service_id:1,pages:5,deadline:"2026-12-05",priority:"High",instructions:"y"});
  const E=(n:string,b:number)=>({full_name:n,start_date:"2026-01-01",category:"Secretary / admin",emp_type:"Permanent",status:"Active",resident:1,basic:b,allowances:0,job_title:"Assistant"});await H.saveEmployee(E("Alice",100000));await H.saveEmployee(E("Bob",50000));
  const r=await H.prepareRun("2026-03");await H.reviewRun(r.id);await H.approveRun(r.id);await H.payAll(r.id,"MARCH","2026-03-31");await H.recordRemittance(r.id,"KRA1","2026-04-08");await H.prepareRun("2026-04");
  await H.requestLeave({employee_id:1,type:"Annual",from_date:"2026-05-04",to_date:"2026-05-06"});await H.markAttendance("2026-03-02",1,"Present");await H.addPerformance({employee_id:1,kind:"Review",rating:4,note:"Good",date:"2026-03-01"});await H.addDoc({employee_id:1,kind:"Contract",title:"Contract",expires:"2026-12-31"});
  const ex=async(d:string,a:number)=>{const id=await EX.createExpense({date:"2026-03-10",category:"6100",description:d,supplier:"Acme",amount:a,ccy:"KES"});await L.x("INSERT INTO documents(entity,entity_id,name,size,data) VALUES('expense',?,'r.png',1,'QQ==')",[id]);await EX.submitExpense(id);return id};
  const e1=await ex("Hosting",3000);await EX.decideExpense(e1,true,"");await EX.payExpense(e1,{paid_from:"1020",ref:"EXP1",date:"2026-03-12"});await ex("Laptop",80000);
  await EX.addRecurring({description:"Rent",category:"6400",amount:20000,ccy:"KES",frequency:"Monthly",next_date:"2027-01-01"});const s=await AC.syncPosting();expect(s.errors).toEqual([]);
  const TK=await import("./tasks"),RC=await import("./recon"),SAL=await import("./sales");await L.saveUser({full_name:"Temp Person",username:"tempperson",role_id:(await L.q("SELECT id FROM roles WHERE name='Secretary'"))[0].id,password:"Temp12345",active:1});await SAL.createLead({name:"Prospect P",company:"P Ltd",email:"p@x.com",value:900,source:"Referral",next_follow_up:"2026-01-02"});await AC.saveBudget(2026,{"4000":240000,"6100":36000,"6400":120000});await TK.createTask({title:"Chase invoice ELX-2026-0001",priority:"High",due_date:"2026-01-05",link_type:"Invoice",link_ref:"ELX-2026-0001"});await TK.createTask({title:"Plan April payroll",due_date:"2099-01-01"});
  await AC.postManual({date:"2026-02-01",memo:"Owner capital",ccy:"KES",lines:[{a:"1020",dr:50000,cr:0},{a:"3000",dr:0,cr:50000}]});await RC.startRecon("1020","2026-03-31",1000);
  signOut&&await signOut();await signIn("haggai","Secret1234");await heading("Dashboard");await sleep(300);expect(document.body.textContent).toMatch(/Business performance/);expect(document.body.textContent).toMatch(/Revenue vs costs by month/);noErrors();const opened=await visitWithRows();expect(opened).toBeGreaterThan(9);noErrors();
  nav("Accounting");await heading("Accounting");tab("Reconciliation");await sleep(200);click("Continue");await sleep(300);expect(document.body.textContent).toMatch(/difference/);expect(document.body.textContent).toMatch(/Owner capital/);noErrors();click("Back");tab("Budgets");await sleep(200);expect((document.querySelector(".pg input[type=number]:not([disabled])") as HTMLInputElement|null)?.value).toBeDefined();noErrors();
  tab("Reports");await sleep(200);const sel=document.querySelector(".pg select") as HTMLSelectElement;for(const k of ["Budget vs actual","Accounts payable","Balance sheet","Cash flow"]){fireEvent.change(sel,{target:{value:k}});await sleep(250);noErrors()}
  nav("Users & Roles");await heading("Users & Roles");await sleep(200);fireEvent.click(screen.getAllByRole("button",{name:"Delete"})[0]);await sleep(200);expect(document.querySelector(".md")?.textContent).toMatch(/Delete permanently/);expect(document.querySelector(".md")?.textContent).toMatch(/cannot be undone/);noErrors();fireEvent.click(document.querySelector(".md .x")!);
  nav("Tasks");await heading("Tasks");await sleep(200);expect(document.body.textContent).toMatch(/Chase invoice/);fireEvent.click(document.querySelector(".pg tr.c")!);await sleep(250);expect(document.querySelector(".md")?.textContent).toMatch(/Comments/);noErrors();fireEvent.click(document.querySelector(".md .x")!);
  fireEvent.click(screen.getByRole("button",{name:"Notifications"}));await sleep(500);expect(document.querySelector(".md")?.textContent).toMatch(/task/i);noErrors();fireEvent.click(document.querySelector(".md .x")!)},180000);
 it("the secretary sees operations but never contacts, money, pay rates or HR",async()=>{
  const L=await import("./lib");const role=(await L.q("SELECT id FROM roles WHERE name='Secretary'"))[0].id;await L.saveUser({full_name:"Sec Retary",username:"sec",role_id:role,password:"Temp12345",active:1});
  await signOut();await signIn("sec","Temp12345");expect(document.body.textContent).toMatch(/Choose a new password/);
  fireEvent.change(screen.getByPlaceholderText("Current password"),{target:{value:"Temp12345"}});fireEvent.change(screen.getByPlaceholderText("New password"),{target:{value:"Mine12345"}});fireEvent.change(screen.getByPlaceholderText("Repeat new password"),{target:{value:"Mine12345"}});click("Save password");
  await waitFor(()=>{if(!document.querySelector("nav"))throw new Error("no nav")},{timeout:20000});await heading("Operations");
  const p=pages();for(const no of ["Accounting","Payments","Invoices","Employees","Attendance & Leave","Payroll","Writer Earnings","Billing Reports","Settings","Users & Roles"])expect(p).not.toContain(no);for(const yes of ["Orders","Writers","Expenses","Services & Pricing"])expect(p).toContain(yes);expect(p).not.toContain("Clients");expect(p).not.toContain("Sales");nav("Services & Pricing");await heading("Services & Pricing");await sleep(150);expect(document.body.textContent).not.toMatch(/\$\d|\bEdit\b|Add service|Deactivate/);
  
  nav("Writers");await heading("Writers");await sleep(150);expect(document.body.textContent).not.toMatch(/Default rate|Owed|KES 300/);
  nav("Orders");await heading("Orders");await sleep(150);expect(document.body.textContent).toMatch(/Open order/);expect(document.body.textContent).toMatch(/CL-0001/);expect(document.body.textContent).not.toMatch(/Jane Client|jane@x/);await openRows();noErrors();expect(document.body.textContent).not.toMatch(/Jane Client|jane@x/);expect(document.body.textContent).not.toMatch(/KES 300|rate/i);
  nav("Expenses");await heading("Expenses");await sleep(100);noErrors()},120000);
 it("a writer sees only their own work and earnings",async()=>{
  const L=await import("./lib"),O=await import("./ops");await signOut();await signIn("haggai","Secret1234");const role=(await L.q("SELECT id FROM roles WHERE name='Writer'"))[0].id;const uid=await L.saveUser({full_name:"Wanjiku W",username:"wanjiku",role_id:role,password:"Temp12345",active:1});await O.saveWriter({full_name:"Wanjiku",classification:"Freelance writer",status:"Active",user_id:uid,kra_pin:"A00",wht_category:""},1);await O.saveWriter({full_name:"Other Writer",classification:"Freelance writer",status:"Active"});
  await signOut();await signIn("wanjiku","Temp12345");fireEvent.change(screen.getByPlaceholderText("Current password"),{target:{value:"Temp12345"}});fireEvent.change(screen.getByPlaceholderText("New password"),{target:{value:"Mine12345"}});fireEvent.change(screen.getByPlaceholderText("Repeat new password"),{target:{value:"Mine12345"}});click("Save password");
  await waitFor(()=>{if(!document.querySelector("nav"))throw new Error("no nav")},{timeout:20000});expect(pages()).toEqual(expect.arrayContaining(["Dashboard","Orders","Writer Earnings"]));expect(pages()).not.toContain("Clients");expect(pages()).not.toContain("Accounting");
  await heading("My work");await sleep(200);expect(document.body.textContent).toMatch(/Essay A/);expect(document.body.textContent).not.toMatch(/Open order/);expect(document.body.textContent).not.toMatch(/Jane Client/);expect(document.body.textContent).toMatch(/CL-0001/);noErrors();
  nav("Writer Earnings");await heading("Writer Earnings");await sleep(200);expect(document.body.textContent).toMatch(/Essay A|ORD-/);noErrors()},120000);
});
describe.skipIf(!DatabaseSync)("sales people see only their own section",()=>{
 it("a salesperson sees only Sales and Tasks, only their own leads, and can convert a lead and request an order",async()=>{
  const L=await import("./lib"),SAL=await import("./sales");await signOut();await signIn("haggai","Secret1234");const role=(await L.q("SELECT id FROM roles WHERE name='Sales Representative'"))[0].id;
  for(const u of ["rep1","rep2"])await L.saveUser({full_name:u,username:u,role_id:role,password:"Temp12345",active:1});await SAL.createLead({name:"Alpha Prospect",email:"alpha@x.com",value:500,owner:"rep1"});await SAL.createLead({name:"Beta Prospect",email:"beta@x.com",value:700,owner:"rep2"});
  await signOut();await signIn("rep1","Temp12345");fireEvent.change(screen.getByPlaceholderText("Current password"),{target:{value:"Temp12345"}});fireEvent.change(screen.getByPlaceholderText("New password"),{target:{value:"Mine12345"}});fireEvent.change(screen.getByPlaceholderText("Repeat new password"),{target:{value:"Mine12345"}});click("Save password");
  await waitFor(()=>{if(!document.querySelector("nav"))throw new Error("no nav")},{timeout:20000});expect(pages()).toEqual(["Dashboard","Tasks","Sales","Client Journey"]);await heading("My sales");noErrors();
  nav("Sales");await heading("Sales");await sleep(200);expect(document.body.textContent).toMatch(/Alpha Prospect/);expect(document.body.textContent).not.toMatch(/Beta Prospect/);expect(document.body.textContent).not.toMatch(/Prospect P/);expect(screen.queryByRole("button",{name:"Team performance"})).toBeNull();
  tab("Leads");await sleep(150);fireEvent.click(document.querySelector(".pg tr.c")!);await sleep(250);expect(document.querySelector(".md")?.textContent).toMatch(/Convert to client/);expect(document.querySelector(".md")?.textContent).not.toMatch(/Delete permanently/);noErrors();
  click("Convert to client");await sleep(500);noErrors();fireEvent.click(document.querySelector(".md .x")!);tab("My clients");await sleep(300);expect(document.body.textContent).toMatch(/Alpha Prospect/);expect(document.body.textContent).toMatch(/CL-\d{4}/);
  fireEvent.click(document.querySelector(".pg tr.c")!);await sleep(300);expect(document.querySelector(".md")?.textContent).toMatch(/Request a new order/);noErrors();fireEvent.click(document.querySelector(".md .x")!);
  const g=h.db.prepare("SELECT COUNT(*) n FROM clients WHERE owner='rep1'").get().n;expect(g).toBe(1)},180000);
});
import fs from "node:fs";import {MIGRATIONS} from "./migrations";
const freshDb=()=>{const db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter((x:string)=>x.trim()))db.exec(s);
 db.exec("INSERT INTO clients(name,email) VALUES('Jane Old','j@x.com'),('Bob Old','b@x.com')");db.exec("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES('ELX-2026-0001',1,'2026-01-01','2026-01-15',100,100,'sent','{}')");
 db.exec("INSERT INTO payments(client_id,invoice_id,amount,date,reference) VALUES(1,1,60,'2026-01-05','W1')");return db};
const apply=(db:any,upTo:number)=>{for(const m of MIGRATIONS)if(m.version<=upTo)for(const s of m.sql)try{db.exec(s)}catch(e:any){if(!/duplicate column/.test(String(e.message)))throw e}};
async function launchAndSetup(){cleanup();const {default:App}=await import("./App");render(<App/>);
 await waitFor(()=>{if(!screen.queryByRole("button",{name:/create administrator/i}))throw new Error(document.body.textContent?.includes("Could not open")?"FAILED TO OPEN: "+document.body.textContent:"waiting")},{timeout:30000});
 fireEvent.change(screen.getByPlaceholderText("Your full name"),{target:{value:"Owner"}});fireEvent.change(screen.getByPlaceholderText("Username"),{target:{value:"owner"}});fireEvent.change(screen.getByPlaceholderText(/^Password/),{target:{value:"Secret1234"}});fireEvent.change(screen.getByPlaceholderText("Repeat password"),{target:{value:"Secret1234"}});
 click(/create administrator/i);await waitFor(()=>{if(!document.querySelector("nav"))throw new Error("no nav")},{timeout:30000})}
describe.skipIf(!DatabaseSync)("upgrading real databases through the app",()=>{
 it("a v2.1 database with data opens, keeps every record and shows it",async()=>{(await import("./lib")).setActor(null);h.db=freshDb();await launchAndSetup();await heading("Dashboard");
  nav("Clients");await heading("Clients");await sleep(200);expect(document.body.textContent).toMatch(/Jane Old/);expect(document.body.textContent).toMatch(/Bob Old/);
  nav("Invoices");await heading("Invoices");await sleep(200);expect(document.body.textContent).toMatch(/ELX-2026-0001/);
  expect(h.db.prepare("SELECT COUNT(*) n FROM clients").get().n).toBe(2);expect(h.db.prepare("SELECT COUNT(*) n FROM payments").get().n).toBe(1);expect(h.db.prepare("SELECT COUNT(*) n FROM schema_migrations").get().n).toBe(MIGRATIONS.length);noErrors()},120000);
 it("THE REPORTED FAILURE STATE (upgrade applied but not recorded, accounts 33 -> 34) now opens",async()=>{(await import("./lib")).setActor(null);const db=freshDb();db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT DEFAULT CURRENT_TIMESTAMP,backup_file TEXT,checks TEXT)");
  apply(db,3004);for(const v of [3001,3002,3003,3004])db.exec(`INSERT INTO schema_migrations(version,name) VALUES(${v},'x')`);apply(db,3005);h.db=db;await launchAndSetup();await heading("Dashboard");
  expect(db.prepare("SELECT COUNT(*) n FROM schema_migrations").get().n).toBe(MIGRATIONS.length);expect(db.prepare("SELECT COUNT(*) n FROM clients").get().n).toBe(2);nav("Accounting");await heading("Accounting");noErrors()},120000);
});

describe.skipIf(!DatabaseSync)("employee self-service through the app",()=>{
 it("an employee signs in and sees only My HR with their own approved payslips",async()=>{
  (await import("./lib")).setActor(null);h.db=freshDb();await launchAndSetup();await heading("Dashboard");
  const L=await import("./lib");const role=(await L.q("SELECT id FROM roles WHERE name='Employee'"))[0].id;await L.saveUser({full_name:"Emp Loyee",username:"emp",role_id:role,password:"Temp12345",active:1});
  const uid=(await L.q("SELECT id FROM users WHERE username='emp'"))[0].id;
  h.db.prepare("INSERT INTO employees(emp_no,full_name,start_date,category,user_id) VALUES('E1','Emp Loyee','2025-01-01','Secretary / admin',?)").run(uid);
  h.db.prepare("INSERT INTO payroll_runs(period,status) VALUES('2026-03','Approved')").run();h.db.prepare("INSERT INTO payroll_runs(period,status) VALUES('2026-04','Draft')").run();
  h.db.prepare("INSERT INTO payslips(run_id,employee_id,gross_cents,net_cents) VALUES(1,1,15000000,12345600),(2,1,15000000,11111100)").run();
  await signOut();await signIn("emp","Temp12345");
  fireEvent.change(screen.getByPlaceholderText("Current password"),{target:{value:"Temp12345"}});fireEvent.change(screen.getByPlaceholderText("New password"),{target:{value:"Mine12345"}});fireEvent.change(screen.getByPlaceholderText("Repeat new password"),{target:{value:"Mine12345"}});click("Save password");
  await waitFor(()=>{if(!document.querySelector("nav"))throw new Error("no nav")},{timeout:20000});
  const p=pages();expect(p).toContain("My HR");for(const no of ["Employees","Attendance & Leave","Payroll","Accounting","Suppliers","Orders","Clients","Users & Roles","Analytics"])expect(p).not.toContain(no);
  nav("My HR");await heading("My HR");await sleep(300);expect(document.body.textContent).toMatch(/123,456\.00/);expect(document.body.textContent).not.toMatch(/111,111/);noErrors();
  tab("Leave");await sleep(300);expect(document.body.textContent).toMatch(/Annual leave left/);expect(document.body.textContent).toMatch(/Request leave/);noErrors();
  tab("Attendance");await sleep(150);tab("Documents");await sleep(150);tab("Profile");await sleep(150);expect(document.body.textContent).toMatch(/E1/);noErrors()},180000);
});

describe("owner identity",()=>{
 it("links the current super user to one employee and one employee-writer profile",async()=>{
  (await import("./lib")).setActor(null);h.db=freshDb();await launchAndSetup();nav("Owner's Pay");await heading("Owner's Pay");
  fireEvent.change(screen.getByLabelText("Full legal name"),{target:{value:"Owner Test"}});
  fireEvent.change(screen.getByLabelText("Actual employment start date"),{target:{value:"2024-12-01"}});
  fireEvent.change(screen.getByLabelText("Default writer rate (KES per page)"),{target:{value:"500"}});
  click(/Create my owner, employee and writer profile/);
  await waitFor(()=>expect(h.db.prepare("SELECT COUNT(*) n FROM owner_profiles").get().n).toBe(1),{timeout:15000});
  const link=h.db.prepare("SELECT p.user_id,p.employee_id,p.writer_id,e.user_id employee_user,w.user_id writer_user,w.employee_id writer_employee FROM owner_profiles p JOIN employees e ON e.id=p.employee_id JOIN writers w ON w.id=p.writer_id").get();
  expect(link.employee_user).toBe(link.user_id);expect(link.writer_user).toBe(link.user_id);expect(link.writer_employee).toBe(link.employee_id);
  expect(h.db.prepare("SELECT classification FROM writers WHERE id=?").get(link.writer_id).classification).toBe("Employee paid per page");
  expect(h.db.prepare("SELECT rate_cents FROM writer_rates WHERE writer_id=? AND service_id=0").get(link.writer_id).rate_cents).toBe(50000);
  noErrors();
 },120000);
});
