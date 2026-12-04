import {vi,describe,it,expect,beforeAll} from "vitest";import fs from "node:fs";import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
const h=vi.hoisted(()=>({db:null as any,user:null as any}));
vi.mock("./lib",()=>{const run=(s:string,a:any[]=[])=>{const r=h.db.prepare(s).run(...a);return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}};
 const q=async(s:string,a:any[]=[])=>h.db.prepare(s).all(...a).map((r:any)=>({...r}));const xs=async(s:string,a:any[]=[])=>run(s,a);
 const nextNo=async(k:string,p:string)=>{const y=new Date().getFullYear(),key=k+"-"+y;run("INSERT INTO invoice_sequences(key,last) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET last=last+1",[key]);return `${p}-${y}-${String(h.db.prepare("SELECT last FROM invoice_sequences WHERE key=?").get(key).last).padStart(4,"0")}`};
 const releaseNo=async(k:string,no:string)=>{run("UPDATE invoice_sequences SET last=last-1 WHERE key=? AND last=?",[k+"-"+new Date().getFullYear(),parseInt(no.split("-").pop()!,10)])};
 return {q,x:xs,xs,audit:async()=>{},me:()=>h.user,allowed:(p:string)=>!!h.user&&(h.user.admin||h.user.perms.has(p)),nextNo,releaseNo,pickFile:async()=>null,saveBase64:async()=>null}});
import {MIGRATIONS} from "./migrations";
let AC:any,EX:any,OP:any;const R=(s:string,a:any[]=[])=>h.db.prepare(s).run(...a);const Q=(s:string,a:any[]=[])=>h.db.prepare(s).all(...a);
const as=(username:string,perms:string[],admin=false)=>{h.user={id:1,username,admin,perms:new Set(perms)}};
const receipt=(id:number)=>R("INSERT INTO documents(entity,entity_id,name,size,data) VALUES('expense',?,'r.png',1,'QQ==')",[id]);
const bal=(c:string,ccy="KES")=>AC.balanceOf(c,ccy);
beforeAll(async()=>{if(!DatabaseSync)return;h.db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter(x=>x.trim()))h.db.exec(s);for(const m of MIGRATIONS)for(const s of m.sql)h.db.exec(s);h.db.prepare("INSERT INTO suppliers(name,ccy) VALUES('Acme','KES')").run();
 as("boss",[],true);AC=await import("./acct");EX=await import("./exp");OP=await import("./ops");await AC.addRate("2026-01-01",130,"t")});
const F=(o:any={})=>({date:"2026-03-10",category:"6100",description:"Software",supplier:"Acme",amount:3000,ccy:"KES",...o});
describe.skipIf(!DatabaseSync)("expenses, approvals and documents",()=>{
 it("an employee submits; a receipt is required; small amounts need one approval",async()=>{as("sec",["expenses.submit"]);const id=await EX.createExpense(F());await expect(EX.submitExpense(id)).rejects.toThrow(/receipt/);receipt(id);await EX.submitExpense(id);const e=Q("SELECT * FROM expenses WHERE id=?",[id])[0];expect(e.status).toBe("Submitted");expect(e.required_levels).toBe(1)});
 it("only authorised, different people can approve; nobody approves their own",async()=>{as("sec",["expenses.submit"]);await expect(EX.decideExpense(1,true,"")).rejects.toThrow(/not permitted/);
  as("mgr",["expenses.approve"]);await EX.decideExpense(1,true,"ok");expect(Q("SELECT status FROM expenses")[0].status).toBe("Approved");
  as("mgr2",["expenses.submit","expenses.approve"]);const id=await EX.createExpense(F({description:"Own"}));receipt(id);await EX.submitExpense(id);await expect(EX.decideExpense(id,true,"")).rejects.toThrow(/own expense/)});
 it("payment must come from a cash account in the same currency; then it posts to the ledger",async()=>{as("fin",["expenses.pay"]);await expect(EX.payExpense(1,{paid_from:"1010",ref:"R1",date:"2026-03-12"})).rejects.toThrow(/in KES/);await expect(EX.payExpense(1,{paid_from:"6100",ref:"R1",date:"2026-03-12"})).rejects.toThrow(/cash or bank/);
  await EX.payExpense(1,{paid_from:"1020",ref:"R1",date:"2026-03-12"});const r=await AC.syncPosting();expect(r.errors).toEqual([]);expect(await bal("6100")).toBe(300000);expect(await bal("2000")).toBe(0);expect((await AC.cashBalances()).find((c:any)=>c.code==="1020").bal).toBe(-300000)});
 it("large expenses need two different approvers; final approval is admin-level",async()=>{as("sec",["expenses.submit"]);const id=await EX.createExpense(F({description:"Laptop",amount:80000,category:"6400"}));receipt(id);await EX.submitExpense(id);expect(Q("SELECT required_levels FROM expenses WHERE id=?",[id])[0].required_levels).toBe(2);
  as("mgr",["expenses.approve"]);await EX.decideExpense(id,true,"");expect(Q("SELECT status FROM expenses WHERE id=?",[id])[0].status).toBe("Submitted");await expect(EX.decideExpense(id,true,"")).rejects.toThrow(/final/);
  as("boss",[],true);await EX.decideExpense(id,true,"");expect(Q("SELECT status FROM expenses WHERE id=?",[id])[0].status).toBe("Approved");expect(Q("SELECT COUNT(*) n FROM expense_approvals WHERE expense_id=?",[id])[0].n).toBe(2)});
 it("rejection needs a reason; the creator can fix and resubmit",async()=>{as("sec",["expenses.submit"]);const id=await EX.createExpense(F({description:"Taxi",category:"6300"}));receipt(id);await EX.submitExpense(id);as("mgr",["expenses.approve"]);await expect(EX.decideExpense(id,false,"")).rejects.toThrow(/reason/);await EX.decideExpense(id,false,"Wrong category");
  expect(Q("SELECT status,reject_reason FROM expenses WHERE id=?",[id])[0]).toEqual({status:"Rejected",reject_reason:"Wrong category"});as("sec",["expenses.submit"]);await EX.submitExpense(id);expect(Q("SELECT status FROM expenses WHERE id=?",[id])[0].status).toBe("Submitted")});
 it("USD amounts are judged by their KES value",async()=>{as("sec",["expenses.submit"]);expect(await EX.levelsFor(100000,"USD","2026-03-10")).toBe(2);expect(await EX.levelsFor(1000,"USD","2026-03-10")).toBe(1)});
 it("configurable rules: auto-approval below a threshold; base rule protected",async()=>{as("boss",[],true);await EX.saveRule(0,0);as("sec",["expenses.submit"]);const id=await EX.createExpense(F({description:"Pens",amount:200,category:"6400"}));receipt(id);await EX.submitExpense(id);expect(Q("SELECT status FROM expenses WHERE id=?",[id])[0].status).toBe("Approved");
  as("boss",[],true);await EX.saveRule(0,1);await EX.saveRule(20000,2);expect(await EX.levelsFor(K(25000),"KES","2026-03-10")).toBe(2);await expect(EX.deleteRule(Q("SELECT id FROM approval_rules WHERE min_kes_cents=0")[0].id)).rejects.toThrow(/base rule/);as("sec",["expenses.submit"]);await expect(EX.saveRule(1,1)).rejects.toThrow(/Permission/)});
 it("cancelling a posted expense reverses the ledger entry",async()=>{as("boss",[],true);await AC.syncPosting();const before=await bal("6100");const id=Q("SELECT id FROM expenses WHERE description='Pens'")[0].id;await AC.syncPosting();const b2=await bal("6400");await EX.cancelExpense(id);await AC.syncPosting();expect(await bal("6400")).toBe(b2-20000);expect(before).toBe(300000)});
 it("recurring expenses generate due items once and enter approval",async()=>{as("boss",[],true);await EX.addRecurring({description:"Hosting",category:"6100",amount:1500,ccy:"KES",frequency:"Monthly",next_date:"2026-09-15"});const n=await EX.generateRecurring();expect(n).toBeGreaterThanOrEqual(1);expect(await EX.generateRecurring()).toBe(0);
  const r=Q("SELECT * FROM expenses WHERE recurring_id IS NOT NULL")[0];expect(r.status).toBe("Submitted");expect(Q("SELECT next_date FROM recurring_expenses")[0].next_date>"2026-09-15").toBe(true)});
});
const K=(n:number)=>Math.round(n*100);
describe.skipIf(!DatabaseSync)("withholding tax on freelance payments",()=>{
 const earn=(w:number,o:number,g:number,date:string)=>{const oid=Number(R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents) VALUES(?,1,'T',10,'2026-12-01','Approved',?,30000)",["O"+o,w]).lastInsertRowid);R("INSERT INTO writer_earnings(writer_id,order_id,pages,rate_cents,gross_cents,status,decided_at) VALUES(?,?,10,30000,?,'Approved',?)",[w,oid,K(g),date+"T10:00:00Z"]);return Number(Q("SELECT MAX(id) i FROM writer_earnings")[0].i)};
 beforeAll(()=>{if(!DatabaseSync)return;R("INSERT INTO clients(name) VALUES('C')");R("INSERT INTO writers(full_name,classification) VALUES('Free','Freelance writer'),('Staff','Salaried employee'),('Foreign','Independent contractor')");R("UPDATE writers SET wht_category='nonres' WHERE id=3")});
 it("freelancer: nothing withheld under the threshold, tax caught up when the month total passes it",async()=>{as("boss",[],true);const a=earn(1,101,15000,"2026-05-02"),b=earn(1,102,15000,"2026-05-20");expect((await OP.previewPay(a,"2026-05-10")).wht).toBe(0);await OP.payEarning(a,"M1","2026-05-10");expect(Q("SELECT wht_cents FROM writer_earnings WHERE id=?",[a])[0].wht_cents).toBe(0);
  const p=await OP.previewPay(b,"2026-05-25");expect(p.wht).toBe(K(1500));expect(p.net).toBe(K(13500));await OP.payEarning(b,"M2","2026-05-25");expect(Q("SELECT wht_cents FROM writer_earnings WHERE id=?",[b])[0].wht_cents).toBe(K(1500))});
 it("employees are not subject; non-residents pay 20% from the first shilling",async()=>{const s=earn(2,103,50000,"2026-05-03");expect((await OP.previewPay(s,"2026-05-10")).wht).toBe(0);const f=earn(3,104,5000,"2026-05-03");await OP.payEarning(f,"M3","2026-05-10");expect(Q("SELECT wht_cents FROM writer_earnings WHERE id=?",[f])[0].wht_cents).toBe(K(1000))});
 it("preserves a legacy monthly remittance only for deductions made by its remittance date, then clears later deadline batches",async()=>{
  R("INSERT INTO wht_remit(period,remitted_at,ref,by_user) VALUES('2026-05','2026-05-20','LEGACY-WHT','boss')");
  const r=await OP.whtSummary();expect(r).toHaveLength(2);
  const pending=r.find((x:any)=>x.due_date==="2026-06-02"),legacy=r.find((x:any)=>x.due_date==="2026-05-15");
  expect(pending?.w).toBe(K(1500));expect(pending?.remitted_at).toBeNull();
  expect(legacy?.w).toBe(K(1000));expect(legacy?.remitted_at).toBe("2026-05-20");expect(legacy?.ref).toBe("LEGACY-WHT");
  const cashBefore=await bal("1020"),costBefore=await bal("5000");
  const posting=await AC.syncPosting();expect(posting.errors).toEqual([]);
  expect(await bal("5000")-costBefore).toBe(K(85000)); // gross accrued earnings: KES 35,000 contractor/freelancer plus KES 50,000 approved employee earnings
  expect(cashBefore-await bal("1020")).toBe(K(33500)); // net contractor payments plus legacy remittance
  expect(await bal("2270")).toBe(K(1500)); // unpaid withholding remains a liability
  await OP.remitWht("2026-06-02","KRA-WHT-1","2026-06-03");
  await expect(OP.remitWht("2026-06-02","x","2026-06-04")).rejects.toThrow(/no unremitted/i);
  const cashAfterPayments=await bal("1020");const remittancePosting=await AC.syncPosting();expect(remittancePosting.errors).toEqual([]);
  expect(cashAfterPayments-await bal("1020")).toBe(K(1500));
  expect(await bal("2270")).toBe(0);
  const t=await AC.report("Trial balance",{from:"2026-01-01",to:"2026-12-31",ccy:"KES"});expect(Math.abs(t.rows.at(-1).Debit-t.rows.at(-1).Credit)).toBeLessThan(0.05)
 });
 it("keeps WHT payment and deadline atomic and reconciles existing rows with legacy monthly remittances",async()=>{
  const legacyId=earn(3,106,5000,"2026-05-17");await OP.payEarning(legacyId,"LEGACY-PAY","2026-05-19");
  const id=earn(3,105,5000,"2026-05-28");
  h.db.exec("CREATE TRIGGER reject_wht_item_test BEFORE INSERT ON wht_remittance_items BEGIN SELECT RAISE(ABORT, 'test deadline insert failure'); END");
  await expect(OP.payEarning(id,"ATOMIC-FAIL","2026-05-29")).rejects.toThrow(/test deadline insert failure/);
  expect(Q("SELECT status FROM writer_earnings WHERE id=?",[id])[0].status).toBe("Approved");
  expect(Q("SELECT COUNT(*) n FROM wht_remittance_items WHERE earning_id=?",[id])[0].n).toBe(0);
  R("DROP TRIGGER reject_wht_item_test");
  await OP.payEarning(id,"ATOMIC-OK","2026-05-29");
  expect(Q("SELECT status,wht_cents FROM writer_earnings WHERE id=?",[id])[0]).toMatchObject({status:"Paid",wht_cents:K(1000)});
  expect(Q("SELECT due_date FROM wht_remittance_items WHERE earning_id=?",[id])[0].due_date).toBe("2026-06-08");
  await OP.whtSummary();
  expect(Q("SELECT remitted_at,reference FROM wht_remittance_items WHERE earning_id=?",[legacyId])[0]).toMatchObject({remitted_at:"2026-05-20",reference:"LEGACY-WHT"});
  expect(Q("SELECT remitted_at,reference FROM wht_remittance_items WHERE earning_id=?",[id])[0]).toMatchObject({remitted_at:null,reference:null});
 });
 it("contractor payment is single-use and creates exactly one remittance item",async()=>{
  const id=earn(3,107,5000,"2026-05-30");
  await OP.payEarning(id,"CONTRACTOR-ONCE","2026-06-01");
  await expect(OP.payEarning(id,"CONTRACTOR-TWICE","2026-06-02")).rejects.toThrow(/Only approved earnings/);
  expect(Q("SELECT status,pay_ref FROM writer_earnings WHERE id=?",[id])[0]).toMatchObject({status:"Paid",pay_ref:"CONTRACTOR-ONCE"});
  expect(Q("SELECT COUNT(*) n FROM wht_remittance_items WHERE earning_id=?",[id])[0].n).toBe(1);
 });
 it("rates are dated settings and cannot be changed after use without a new date",async()=>{const {p}=await OP.loadTax("2026-05-10");expect(p.prof).toBe(5);await expect(OP.saveTaxParams("2026-02-01",{...p,prof:8},"x")).rejects.toThrow(/already used/);await OP.saveTaxParams("2027-01-01",{...p,prof:8},"Law change");expect((await OP.loadTax("2027-02-01")).p.prof).toBe(8);expect((await OP.loadTax("2026-05-10")).p.prof).toBe(5)});
});
