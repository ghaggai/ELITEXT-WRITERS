import {vi,describe,it,expect,beforeAll} from "vitest";import fs from "node:fs";import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
const h=vi.hoisted(()=>({db:null as any,user:null as any}));
vi.mock("./lib",()=>{const run=(s:string,a:any[]=[])=>{const r=h.db.prepare(s).run(...a);return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}};
 const q=async(s:string,a:any[]=[])=>h.db.prepare(s).all(...a).map((r:any)=>({...r}));const xs=async(s:string,a:any[]=[])=>run(s,a);
 const nextNo=async(k:string,p:string)=>{const y=new Date().getFullYear(),key=k+"-"+y;run("INSERT INTO invoice_sequences(key,last) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET last=last+1",[key]);return `${p}-${y}-${String(h.db.prepare("SELECT last FROM invoice_sequences WHERE key=?").get(key).last).padStart(4,"0")}`};
 const releaseNo=async(k:string,no:string)=>{run("UPDATE invoice_sequences SET last=last-1 WHERE key=? AND last=?",[k+"-"+new Date().getFullYear(),parseInt(no.split("-").pop()!,10)])};
 return {q,x:xs,xs,audit:async()=>{},me:()=>h.user,allowed:(p:string)=>!!h.user&&(h.user.admin||h.user.perms.has(p)),nextNo,releaseNo,pickFiles:async()=>[],saveBase64:async()=>null}});
import {MIGRATIONS} from "./migrations";
let AC:any,SP:any,AS:any,YE:any,OP:any,HR:any,PO:any,ST:any,RC:any,EX:any;
const R=(s:string,a:any[]=[])=>h.db.prepare(s).run(...a);const Q=(s:string,a:any[]=[])=>h.db.prepare(s).all(...a);
const as=(username:string,perms:string[]=[],admin=false,id=1)=>{h.user={id,username,admin,perms:new Set(perms)}};
const opts=(c:string,to="2026-12-31",from="2026-01-01")=>({from,to,ccy:c});
beforeAll(async()=>{if(!DatabaseSync)return;h.db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter(x=>x.trim()))h.db.exec(s);for(const m of MIGRATIONS)for(const s of m.sql)h.db.exec(s);
 as("boss",[],true);AC=await import("./acct");SP=await import("./suppliers");AS=await import("./assets");YE=await import("./yearend");OP=await import("./ops");HR=await import("./hr");PO=await import("./policy");ST=await import("./statements");RC=await import("./recon");EX=await import("./exp");
 await AC.addRate("2025-01-01",130,"t");await AC.addRate("2026-01-15",128,"t");
 R("INSERT INTO clients(name) VALUES('Jane')");
 R("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES('ELX-1',1,'2026-01-10','2026-01-24',100,100,'sent','{}')");
 R("INSERT INTO payments(client_id,invoice_id,amount,date,reference,method) VALUES(1,1,100,'2026-01-20','W1','Wise bank transfer (USD)')")});
const bal=(c:string,ccy="KES")=>AC.balanceOf(c,ccy);
describe.skipIf(!DatabaseSync)("V3.7 currencies",()=>{
 it("a USD invoice paid at a different rate leaves a KES residue until USD balances are revalued",async()=>{
  expect((await AC.syncPosting()).errors).toEqual([]);expect(await bal("1100","USD")).toBe(0);expect(await bal("1100","KES")).toBe(20000);
  const g=await AC.fxGap("2026-01-31");expect(g.total).toBe(20000);expect(g.rate).toBe(128)});
 it("revaluation clears the residue, books the exchange difference, leaves USD figures alone and is repeatable",async()=>{
  const r=await AC.fxRevalue("2026-01-31");expect(r.posted).toBe(true);expect(await bal("1100","KES")).toBe(0);expect(await bal("7000","KES")).toBe(20000);
  expect((await AC.fxRevalue("2026-01-31")).posted).toBe(false);
  expect(await AC.netProfit("KES")).toBe(1300000-20000);expect(await AC.netProfit("USD")).toBe(10000);
  for(const c of["KES","USD"]){const t=await AC.report("Trial balance",opts(c));const tot=t.rows.at(-1);expect(Math.abs(tot.Debit-tot.Credit)).toBeLessThan(0.02);expect(t.ccy).toBe(c)}
  const b=await AC.report("Balance sheet",opts("USD"));expect(b.note).toMatch(/equal/);expect(b.note).toMatch(/128/)});
 it("revaluing to an earlier date than the last revaluation is refused",async()=>{await expect(AC.fxRevalue("2026-01-20")).rejects.toThrow(/already revalued/)});
 it("a manual transfer between a USD and a KES account balances at the entry rate; a wrong one is refused",async()=>{
  await AC.addRate("2026-02-01",130,"t");
  await AC.postManual({date:"2026-02-02",memo:"Convert",ccy:"KES",lines:[{a:"1020",dr:13000,cr:0},{a:"1010",dr:0,cr:100}]});
  expect(await bal("1010","USD")).toBe(0);expect(await bal("1020","KES")).toBe(1300000);
  await expect(AC.postManual({date:"2026-02-03",memo:"Bad",ccy:"KES",lines:[{a:"1020",dr:13000,cr:0},{a:"1010",dr:0,cr:90}]})).rejects.toThrow(/does not balance/)});
});
describe.skipIf(!DatabaseSync)("V3.7 suppliers and payables",()=>{
 beforeAll(()=>as("boss",[],true));
 const rcpt=(id:number)=>R("INSERT INTO documents(entity,entity_id,name,size,data) VALUES('expense',?,'r',1,'Q')",[id]);
 it("supplier list: one billing currency; bills must match; due date comes from the terms",async()=>{
  const k=await SP.saveSupplier({name:"Safaricom",ccy:"KES",terms_days:14});const u=await SP.saveSupplier({name:"Hostco",ccy:"USD",terms_days:30});
  await expect(SP.saveSupplier({name:"safaricom",ccy:"KES"})).rejects.toThrow(/already exists/);
  as("emp",["expenses.submit"],false,2);
  await expect(EX.createExpense({date:"2026-03-01",category:"6400",description:"x",supplier_id:k,amount:10,ccy:"USD"})).rejects.toThrow(/billed in KES/);
  const id=await EX.createExpense({date:"2026-03-01",category:"6400",description:"Airtime",supplier_id:k,bill_ref:"INV-9",amount:1000,ccy:"KES"});const e=Q("SELECT * FROM expenses WHERE id=?",[id])[0];expect(e.due_date).toBe("2026-03-15");expect(e.supplier).toBe("Safaricom");expect(e.bill_ref).toBe("INV-9");
  expect(()=>{}).not.toThrow();rcpt(id);await EX.submitExpense(id);as("mgr",["expenses.approve"],false,3);await EX.decideExpense(id,true,"");
  as("emp",["expenses.submit"],false,2);const id2=await EX.createExpense({date:"2026-03-02",category:"6100",description:"Hosting",supplier_id:u,amount:50,ccy:"USD",due_date:"2026-03-10"});rcpt(id2);await EX.submitExpense(id2);as("mgr",["expenses.approve"],false,3);await EX.decideExpense(id2,true,"");as("boss",[],true);
  await expect(SP.saveSupplier({id:u,name:"Hostco",ccy:"KES"},u)).rejects.toThrow(/cannot change/);as("boss",[],true)});
 it("accounts payable and aging keep KES and USD apart",async()=>{
  const ap=await AC.report("Accounts payable",opts("KES","2026-04-30"));const kes=ap.rows.find((r:any)=>r.Supplier==="Safaricom"),usd=ap.rows.find((r:any)=>r.Supplier==="Hostco");
  expect(kes["Amount (KES)"]).toBe(1000);expect(kes["Amount (USD)"]).toBe("");expect(usd["Amount (USD)"]).toBe(50);expect(usd["Amount (KES)"]).toBe("");expect(ap.rows.map((r:any)=>r.Supplier)).toEqual(expect.arrayContaining(["TOTAL KES","TOTAL USD"]));
  const ag=await AC.report("Supplier aging",opts("KES","2026-04-30"));const s=ag.rows.find((r:any)=>r.Supplier==="Safaricom");expect(s["31-60 days (KES)"]).toBe(1000);expect(s["Total (KES)"]).toBe(1000);expect(ag.rows.find((r:any)=>r.Supplier==="Hostco")["31-60 days (USD)"]).toBe(50);
  expect(SP.bucketOf("2026-03-15","2026-03-15")).toBe(0);expect(SP.bucketOf("2026-03-14","2026-03-15")).toBe(1);expect(SP.bucketOf("2025-12-01","2026-03-15")).toBe(4)});
 it("legacy free-text suppliers were turned into list entries by the upgrade",()=>{expect(Q("SELECT COUNT(*) n FROM suppliers")[0].n).toBeGreaterThanOrEqual(2)});
});
describe.skipIf(!DatabaseSync)("V3.7 assets",()=>{
 beforeAll(()=>as("boss",[],true));
 it("depreciation maths: straight-line exact to the cent and never below salvage; reducing balance",()=>{
  const a={cost_cents:100000,salvage_cents:10000,life_months:7,method:"Straight-line",rate_pct:null};const s=AS.schedule({...a,acquired:"2026-01-10"},"2030-01");expect(s.length).toBe(7);expect(s.reduce((t:number,z:any)=>t+z.amount,0)).toBe(90000);expect(s[0].period).toBe("2026-01");expect(s[6].period).toBe("2026-07");
  const r=AS.schedule({cost_cents:120000,salvage_cents:0,life_months:24,method:"Reducing balance",rate_pct:40,acquired:"2026-01-01"},"2030-01");expect(r.reduce((t:number,z:any)=>t+z.amount,0)).toBe(120000);expect(r[0].amount).toBe(4000)});
 it("register, post depreciation once per month, balance, report",async()=>{
  const id=await AS.addAsset({name:"Laptop",category:"Computers and phones",acquired:"2026-01-10",cost:120000,salvage:0,life_months:12,method:"Straight-line",paid_from:"1020"});
  expect(await bal("1500","KES")).toBe(12000000);const p=await AS.postDepreciation("2026-03");expect(p).toEqual(["2026-01","2026-02","2026-03"]);expect(await bal("1510","KES")).toBe(-3000000);expect(await bal("6600","KES")).toBe(3000000);
  expect(await AS.postDepreciation("2026-03")).toEqual([]);await expect(AS.postDepreciation("2099-01")).rejects.toThrow(/future/);
  const reg=await AC.report("Asset register",opts("KES"));expect(reg.rows[0]["Net book value (KES)"]).toBe(90000);const sc=await AC.report("Depreciation schedule",opts("KES"));expect(sc.rows[0]["Jan (KES)"]).toBe(10000);expect(sc.rows.at(-1)["Year 2026 (KES)"]).toBe(120000);
  await expect(AS.addAsset({name:"X",acquired:"2026-01-01",cost:100,salvage:100,life_months:12,method:"Straight-line"})).rejects.toThrow(/Salvage/);
  expect(id).toBeGreaterThan(0)});
 it("disposal books the gain or loss and removes the asset",async()=>{
  await AS.disposeAsset(1,{date:"2026-04-15",proceeds:100000,deposit_to:"1020"});const a=Q("SELECT * FROM assets WHERE id=1")[0];expect(a.status).toBe("Disposed");
  expect(await bal("1500","KES")).toBe(0);expect(await bal("1510","KES")).toBe(0);expect(await bal("4900","KES")).toBe(Math.round(1000*100*100)-Math.round((120000*100-4*1000000)));
  await expect(AS.disposeAsset(1,{date:"2026-04-16",proceeds:0})).rejects.toThrow(/already/)});
});
describe.skipIf(!DatabaseSync)("V3.7 year-end, comparatives, recurring journals, budgets",()=>{
 beforeAll(()=>as("boss",[],true));
 it("2025 books: revenue and costs, then year-end close moves profit to retained earnings",async()=>{
  await AC.postManual({date:"2025-06-01",memo:"Capital",ccy:"KES",lines:[{a:"1030",dr:500000,cr:0},{a:"3000",dr:0,cr:500000}]});
  R("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES('ELX-0',1,'2025-05-01','2025-05-15',200,200,'sent','{}')");R("INSERT INTO payments(client_id,invoice_id,amount,date,reference,method) VALUES(1,2,200,'2025-05-10','W0','Wise bank transfer (USD)')");
  await AC.syncPosting();await AC.recordExpense({date:"2025-07-01",expense:"6100",amount:3000,ccy:"KES",paid_from:"1030",memo:"Software"});
  const pre=await YE.yearEndPreview(2025);expect(pre.blockers).toEqual([]);expect(pre.net).toBe(200*100*130-300000);
  const before=(await AC.report("Profit & Loss",{...opts("KES","2025-12-31","2025-01-01")})).rows.at(-1).Amount;
  const r=await YE.closeYear(2025);expect(r.net).toBe(pre.net);
  const tb=await AC.report("Trial balance",opts("KES","2025-12-31","2025-01-01"));for(const c of ["4000","6100"]){const r=tb.rows.find((x:any)=>x.Code===c);expect(r.Debit+r.Credit).toBe(0)}expect(tb.rows.find((x:any)=>x.Code==="3200").Credit).toBe(pre.net/100);
  const after=(await AC.report("Profit & Loss",opts("KES","2025-12-31","2025-01-01"))).rows.at(-1).Amount;expect(after).toBe(before);
  for(const c of ["KES","USD"]){const b=await AC.report("Balance sheet",opts(c,"2025-12-31","2025-01-01"));expect(b.note).toMatch(/equal/);expect(b.rows.find((x:any)=>x.Account.startsWith("3200"))).toBeTruthy()}
  await expect(AC.postManual({date:"2025-12-30",memo:"late",ccy:"KES",lines:[{a:"6100",dr:1,cr:0},{a:"1030",dr:0,cr:1}]})).rejects.toThrow(/closed/);await expect(YE.closeYear(2025)).rejects.toThrow(/already closed/)});
 it("a year cannot be closed before the previous one, or before it has ended",async()=>{const p=await YE.yearEndPreview(2026);expect(p.blockers.join(" ")).toMatch(/not finished|Close 2026/)});
 it("comparative statements run for quarters and years in both currencies",async()=>{
  for(const k of ["Comparative P&L - quarterly","Comparative P&L - annual","Comparative balance sheet - quarterly","Comparative balance sheet - annual"])for(const c of ["KES","USD"]){const r=await AC.report(k,{...opts(c),year:2026});expect(r.rows.length).toBeGreaterThan(0);expect(r.ccy).toBe(c)}
  const pl=await AC.report("Comparative P&L - annual",{...opts("KES"),year:2026});const np=pl.rows.find((x:any)=>x.Account==="NET PROFIT");expect(np["Year 2025"]).toBe(200*130-3000)});
 it("recurring journals post once per due date, refuse when books are closed, and stop at the end date",async()=>{
  const id=await YE.addRecurringJournal({name:"Rent accrual",memo:"Office rent",ccy:"KES",frequency:"Monthly",next_date:"2026-06-01",end_date:"2026-08-01",lines:[{a:"6400",dr:5000,cr:0},{a:"2000",dr:0,cr:5000}]});
  const r=await YE.generateRecurringJournals();expect(r.errors).toEqual([]);expect(r.posted).toBe(3);expect((await YE.generateRecurringJournals()).posted).toBe(0);expect(Q("SELECT active FROM recurring_journals WHERE id=?",[id])[0].active).toBe(0);
  await expect(YE.addRecurringJournal({name:"x",memo:"x",ccy:"KES",frequency:"Monthly",next_date:"2026-06-01",lines:[{a:"6400",dr:5,cr:0},{a:"2000",dr:0,cr:4}]})).rejects.toThrow(/equal/)});
 it("seasonal budgets add up exactly and feed budget vs actual by month",async()=>{
  const w=[1,1,1,1,1,1,1,1,3,3,3,3];const m=YE.spreadByWeights(1000001,w);expect(m.reduce((a:number,b:number)=>a+b,0)).toBe(1000001);expect(m[8]).toBeGreaterThan(m[0]*2.9);expect(()=>YE.spreadByWeights(10,[1])).toThrow();
  await YE.saveBudgetMonthly(2026,"6400",[100,100,100,100,100,100,0,0,0,0,0,200]);const b=await AC.report("Budget vs actual",opts("KES","2026-06-30"));const row=b.rows.find((x:any)=>x.Account.startsWith("6400"));expect(row.Budget).toBe(600);
  expect((await YE.budgetMonths(2026))["6400"][11]).toBe(20000);await expect(YE.saveBudgetMonthly(2026,"1010",Array(12).fill(1))).rejects.toThrow(/cannot be budgeted/)});
});
describe.skipIf(!DatabaseSync)("V3.7 approvals",()=>{
 const mkOrder=(n:string,status:string,pages=10)=>{R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents,pages_submitted) VALUES(?,1,'T',?,'2026-12-01',?,1,30000,?)",[n,pages,status,pages]);return Q("SELECT id FROM orders WHERE number=?",[n])[0].id};
 beforeAll(()=>{R("INSERT INTO writers(full_name,classification,kra_pin,phone) VALUES('Freda','Freelance writer','A001234567B','0712')");R("INSERT INTO users(id,username,full_name,role_id,pw_hash,pw_salt,pw_iter) VALUES(7,'fin','f',1,'x','x',1)")});
 it("writer payments: limits decide the number of levels; two different approvers; final level needs the final permission",async()=>{
  as("boss",[],true);await PO.savePolicy("earning",50000,2);expect(await PO.levelsFor("earning",4000000)).toBe(1);expect(await PO.levelsFor("earning",6000000)).toBe(2);
  const small=mkOrder("O-S","Submitted",10),big=mkOrder("O-B","Submitted",250);as("ed",["orders.review"],false,4);await OP.moveOrder(small,"Approved",{pages:10});await OP.moveOrder(big,"Approved",{pages:250});
  const e=Q("SELECT * FROM writer_earnings ORDER BY id");expect(e[0].required_levels).toBe(1);expect(e[1].required_levels).toBe(2);
  as("fin1",["earnings.approve"],false,5);await OP.approveEarning(e[0].id);expect(Q("SELECT status FROM writer_earnings WHERE id=?",[e[0].id])[0].status).toBe("Approved");
  await OP.approveEarning(e[1].id);expect(Q("SELECT status,current_level FROM writer_earnings WHERE id=?",[e[1].id])[0]).toMatchObject({status:"Pending approval",current_level:1});
  await expect(OP.approveEarning(e[1].id)).rejects.toThrow(/final/);as("fin2",["earnings.approve","earnings.approve_final"],false,6);await OP.approveEarning(e[1].id);expect(Q("SELECT status FROM writer_earnings WHERE id=?",[e[1].id])[0].status).toBe("Approved");
  as("fin1",["earnings.approve","earnings.approve_final"],false,5);const o3=mkOrder("O-C","Submitted",250);as("ed",["orders.review"],false,4);await OP.moveOrder(o3,"Approved",{pages:250});as("fin1",["earnings.approve","earnings.approve_final"],false,5);const id3=Q("SELECT id FROM writer_earnings ORDER BY id DESC")[0].id;await OP.approveEarning(id3);await expect(OP.approveEarning(id3)).rejects.toThrow(/different approver/);
  as("boss",[],true);await PO.deletePolicy("earning",5000000)});
 it("a rule of 0 levels approves automatically",async()=>{as("boss",[],true);await PO.savePolicy("earning",0,0);const o=mkOrder("O-Z","Submitted",1);as("ed",["orders.review"],false,4);await OP.moveOrder(o,"Approved",{pages:1});expect(Q("SELECT status,decided_by FROM writer_earnings ORDER BY id DESC")[0]).toMatchObject({status:"Approved",decided_by:"system"});as("boss",[],true);await PO.savePolicy("earning",0,1)});
 it("payroll: two levels above a limit; the first level cannot finish it",async()=>{
  as("boss",[],true);R("INSERT INTO employees(emp_no,full_name,start_date) VALUES('E1','Staff','2026-01-01')");R("INSERT INTO payroll_runs(period,status) VALUES('2026-09','Draft')");R("INSERT INTO payslips(run_id,employee_id,net_cents,gross_cents) VALUES(1,1,9000000,10000000)");
  await PO.savePolicy("payroll",50000,2);await HR.reviewRun(1);expect(Q("SELECT required_levels FROM payroll_runs")[0].required_levels).toBe(2);
  as("fm",["payroll.approve_l1"],false,8);await HR.approveRun(1);expect(Q("SELECT status FROM payroll_runs")[0].status).toBe("Reviewed");await expect(HR.approveRun(1)).rejects.toThrow(/final|different/);
  as("boss",[],true);await HR.approveRun(1);expect(Q("SELECT status FROM payroll_runs")[0].status).toBe("Approved");expect(Q("SELECT COUNT(*) n FROM approval_steps WHERE kind='payroll'")[0].n).toBe(2)});
 it("order actions: a 'require approval' rule queues the action; the approver runs it; rejection needs a reason",async()=>{
  as("boss",[],true);await OP.saveOrderRule("cancel","require",5);const big=mkOrder("O-X","Assigned",20),small=mkOrder("O-Y","Assigned",2);
  as("sec",["orders.status"],false,9);await OP.moveOrder(small,"Cancelled",{note:"client left"});expect(Q("SELECT status FROM orders WHERE id=?",[small])[0].status).toBe("Cancelled");
  const r=await OP.moveOrder(big,"Cancelled",{note:"client left"});expect(r.pending).toBe(true);expect(Q("SELECT status FROM orders WHERE id=?",[big])[0].status).toBe("Assigned");
  await expect(OP.moveOrder(big,"Cancelled",{note:"again"})).rejects.toThrow(/already waiting/);await expect(OP.decideOrderAction(r.requestId,true,"")).rejects.toThrow(/Permission denied/);
  as("boss",[],true);await expect(OP.decideOrderAction(r.requestId,false,"")).rejects.toThrow(/reason/);await OP.decideOrderAction(r.requestId,true,"ok");expect(Q("SELECT status FROM orders WHERE id=?",[big])[0].status).toBe("Cancelled");
  const o2=mkOrder("O-W","Assigned",20);as("sec",["orders.status"],false,9);const r2=await OP.moveOrder(o2,"Cancelled",{note:"x"});as("boss",[],true);await OP.decideOrderAction(r2.requestId,false,"keep it");expect(Q("SELECT status FROM orders WHERE id=?",[o2])[0].status).toBe("Assigned");
  await OP.saveOrderRule("cancel","off",0);as("sec",["orders.status"],false,9);expect((await OP.moveOrder(o2,"Cancelled",{note:"x"}))).toBeUndefined();as("boss",[],true)});
 it("the person who holds the approval permission is never held up by the rule",async()=>{as("boss",[],true);await OP.saveOrderRule("assign","require",0);const o=mkOrder("O-V","New",3);R("INSERT INTO services(name) VALUES('S')");R("INSERT INTO writer_rates(writer_id,service_id,rate_cents) VALUES(1,0,30000)");await OP.assignOrder(o,1,"250");expect(Q("SELECT status FROM orders WHERE id=?",[o])[0].status).toBe("Assigned");
  const o2=mkOrder("O-U","New",3);as("asg",["orders.assign"],false,10);const r=await OP.assignOrder(o2,1,"");expect(r.pending).toBe(true);as("boss",[],true);await OP.decideOrderAction(r.requestId,true,"");expect(Q("SELECT writer_id FROM orders WHERE id=?",[o2])[0].writer_id).toBe(1);await OP.saveOrderRule("assign","off",0)});
});
describe.skipIf(!DatabaseSync)("V3.7 certificates, statements, schedules",()=>{
 it("withholding tax certificate: only when tax was withheld, needs the PIN, one per month, void and reissue",async()=>{
  as("boss",[],true);R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents) VALUES('O-T1',1,'T',100,'2026-12-01','Approved',1,30000)");
  const oid=Q("SELECT id FROM orders WHERE number='O-T1'")[0].id;R("INSERT INTO writer_earnings(writer_id,order_id,pages,rate_cents,gross_cents,status,decided_at) VALUES(1,?,100,30000,3000000,'Approved','2026-10-01T00:00:00Z')",[oid]);
  const eid=Q("SELECT id FROM writer_earnings ORDER BY id DESC")[0].id;await OP.payEarning(eid,"MP-CERT","2026-10-20");const w=Q("SELECT wht_cents FROM writer_earnings WHERE id=?",[eid])[0].wht_cents;expect(w).toBe(150000);
  const d=await ST.certificateData(1,"2026-10");expect(d.wht).toBe(150000);expect(d.rate).toBe(5);await expect(ST.issueCertificate(1,"2026-09")).rejects.toThrow(/No tax was withheld/);
  R("UPDATE writers SET kra_pin=NULL WHERE id=1");await expect(ST.issueCertificate(1,"2026-10")).rejects.toThrow(/PIN/);R("UPDATE writers SET kra_pin='A001234567B' WHERE id=1");
  const c=await ST.issueCertificate(1,"2026-10");expect(await ST.issueCertificate(1,"2026-10")).toBe(c);const row=Q("SELECT * FROM wht_certificates WHERE id=?",[c])[0];expect(row.number).toMatch(/^WHTC-/);expect(row.net_cents).toBe(2850000);
  await ST.voidCertificate(c,"wrong month");expect(Q("SELECT status FROM wht_certificates WHERE id=?",[c])[0].status).toBe("Void");const c2=await ST.issueCertificate(1,"2026-10");expect(c2).not.toBe(c);
  as("rando",[],false,11);await expect(ST.certificateData(1,"2026-10")).rejects.toThrow(/cannot view/)});
 it("earnings statement totals and payment schedule agree with the earnings table",async()=>{
  as("boss",[],true);const from="2026-01-01",to="2026-12-31",s=await ST.statementData(1,from,to);
  const expected=Q(`SELECT COALESCE(SUM(CASE WHEN status IN ('Approved','Paid') THEN gross_cents+bonus_cents ELSE 0 END),0) earned,COALESCE(SUM(CASE WHEN status='Paid' THEN gross_cents+bonus_cents ELSE 0 END),0) paid,COALESCE(SUM(CASE WHEN status='Paid' THEN wht_cents ELSE 0 END),0) withheld,COALESCE(SUM(CASE WHEN status='Approved' THEN gross_cents+bonus_cents ELSE 0 END),0) approved FROM writer_earnings WHERE writer_id=? AND substr(COALESCE(CASE WHEN status='Paid' THEN paid_at END,decided_at,created_at),1,10) BETWEEN ? AND ?`,[1,from,to])[0];
  expect(s.rows.length).toBeGreaterThan(3);expect(s.earned).toBe(expected.earned);expect(s.paid).toBe(expected.paid);expect(s.withheld).toBe(expected.withheld);expect(s.approvedUnpaid).toBe(expected.approved);expect(s.netPaid).toBe(expected.paid-expected.withheld);expect(s.paid).toBeGreaterThan(0);
  const paidRow=s.rows.find((r:any)=>r.pay_ref==="MP-CERT");expect(paidRow.dt).toBe("2026-10-20");
  const sch=await AC.report("Writer payment schedule",opts("KES","2026-11-30"));expect(sch.rows.at(-1).Writer).toBe("TOTAL");expect(sch.ccy).toBeUndefined();expect(sch.rows[0]["Net to pay (KES)"]).toBeLessThanOrEqual(sch.rows[0]["Gross (KES)"])});
});
describe.skipIf(!DatabaseSync)("V3.7 statement import and auto-match",()=>{
 it("imports a KES M-Pesa file, auto-matches, books the rest, and finishes only at difference 0",async()=>{
  as("boss",[],true);const led=Q("SELECT SUM(l.orig_debit-l.orig_credit) s FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE a.code='1020'")[0].s;
  await AC.postManual({date:"2026-10-05",memo:"Customer QRT111",ccy:"KES",lines:[{a:"1020",dr:7000,cr:0},{a:"4900",dr:0,cr:7000}]});await AC.postManual({date:"2026-10-06",memo:"Paid writer",ccy:"KES",lines:[{a:"6950",dr:2000,cr:0},{a:"1020",dr:0,cr:2000}]});
  const id=await RC.startRecon("1020","2026-10-31",(led+700000-200000-5000)/100);
  const csv="Receipt No.,Completion Time,Details,Paid In,Withdrawn,Balance\nQRT111,2026-10-05 10:00:00,Customer,\"7,000.00\",,\nQRT222,2026-10-07 09:00:00,Pay to writer,,\"2,000.00\",\nQRT333,2026-10-30 09:00:00,Transaction charge,,50.00,\n";
  const r=await RC.importStatement(id,csv,"mpesa.csv");expect(r.added).toBe(3);expect(r.matched).toBe(2);expect((await RC.importStatement(id,csv,"mpesa.csv")).added).toBe(0);
  const lines=await RC.statementLines(id);expect(lines.filter((l:any)=>l.status==="Matched")).toHaveLength(2);const open=lines.find((l:any)=>l.status==="Unmatched");expect(open.amount_cents).toBe(-5000);
  await expect(RC.finishRecon(id)).rejects.toThrow(/difference/);await RC.createFromLine(open.id,"6500","M-Pesa charge");
  expect((await RC.statementLines(id)).every((l:any)=>l.status==="Matched")).toBe(true);expect(await bal("6500","KES")).toBe(5000);
  const v=await RC.reconView(id);expect(v.cleared).toBe(700000-200000-5000);
  await expect(RC.importStatement(id,"Date,Amount,Currency\n2026-10-01,5,USD","x.csv")).rejects.toThrow(/USD/);await expect(RC.matchLine(lines[0].id,999999)).rejects.toThrow();
  await RC.unmatchLine(lines[0].id);expect((await RC.statementLines(id))[0].status).toBe("Unmatched");await RC.matchLine(lines[0].id,Q("SELECT ledger_line_id l FROM statement_lines WHERE id=?",[lines[1].id])[0].l).catch(()=>{});
  await RC.autoMatchRecon(id);await RC.deleteDraft(id);expect(Q("SELECT COUNT(*) n FROM statement_lines")[0].n).toBe(0)});
 it("keeps identical transactions from one file and still ignores them on re-import",async()=>{
  as("boss",[],true);const id=await RC.startRecon("1020","2026-10-31",0);const csv="Date,Details,Amount\n2026-10-12,Transaction charge,-50.00\n2026-10-12,Transaction charge,-50.00\n";
  expect((await RC.importStatement(id,csv,"twice.csv")).added).toBe(2);const again=await RC.importStatement(id,csv,"twice.csv");expect(again.added).toBe(0);expect(again.skipped).toBe(2);await RC.deleteDraft(id)});
});
describe.skipIf(!DatabaseSync)("V3.7b dashboard shows bad debts in the currency they were written off in",()=>{
 it("a $12 write-off (about KES 1,500) shows as $12.00, not $1,500",async()=>{
  as("boss",[],true);R("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES('ELX-WO',1,'2026-02-05','2026-02-19',12,12,'sent','{}')");const inv=Q("SELECT id FROM invoices WHERE number='ELX-WO'")[0].id;
  R("INSERT INTO write_offs(number,invoice_id,client_id,amount,date,reason) VALUES('WO-9',?,1,12,'2026-02-06','uncollectable')",[inv]);await AC.syncPosting();
  const mix=await AC.expenseMix("KES","2026-01-01","2026-12-31"),bad=mix.find((m:any)=>m.label.startsWith("6900"));
  expect(bad).toBeTruthy();expect(bad.nccy).toBe("USD");expect(bad.amount).toBe(1200);expect(bad.value).toBeGreaterThan(1400);
  expect(AC.money(bad.amount,bad.nccy)).toBe("$12.00");const kesRow=mix.find((m:any)=>m.nccy==="KES");if(kesRow)expect(AC.money(kesRow.amount,kesRow.nccy)).toMatch(/^KES /)});
});
