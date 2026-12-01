import {vi,describe,it,expect,beforeAll} from "vitest";import fs from "node:fs";import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
const h=vi.hoisted(()=>({db:null as any}));
vi.mock("./lib",()=>{const run=(s:string,a:any[]=[])=>{const r=h.db.prepare(s).run(...a);return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}};
 const q=async(s:string,a:any[]=[])=>h.db.prepare(s).all(...a).map((r:any)=>({...r}));const xs=async(s:string,a:any[]=[])=>run(s,a);
 const nextNo=async(k:string,p:string)=>{const y=new Date().getFullYear(),key=k+"-"+y;run("INSERT INTO invoice_sequences(key,last) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET last=last+1",[key]);return `${p}-${y}-${String(h.db.prepare("SELECT last FROM invoice_sequences WHERE key=?").get(key).last).padStart(4,"0")}`};
 const releaseNo=async(k:string,no:string)=>{run("UPDATE invoice_sequences SET last=last-1 WHERE key=? AND last=?",[k+"-"+new Date().getFullYear(),parseInt(no.split("-").pop()!,10)])};
 return {q,x:xs,xs,audit:async()=>{},me:()=>({id:1,username:"admin"}),allowed:()=>true,nextNo,releaseNo}});
import {MIGRATIONS} from "./migrations";
let AC:any;const R=(s:string,a:any[]=[])=>h.db.prepare(s).run(...a);
beforeAll(async()=>{if(!DatabaseSync)return;h.db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter(x=>x.trim()))h.db.exec(s);
 for(const m of MIGRATIONS)for(const s of m.sql)h.db.exec(s);AC=await import("./acct");
 R("INSERT INTO clients(name) VALUES('Jane')");
 const inv=(n:string,t:number,d:string)=>R("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES(?,1,?,?,?,?,'sent','{}')",[n,d,d,t,t]);
 inv("ELX-1",100,"2026-01-10");inv("ELX-2",50,"2026-01-15");
 R("INSERT INTO payments(client_id,invoice_id,amount,date,reference,method) VALUES(1,1,60,'2026-01-12','W1','Wise bank transfer (USD)')");
 R("INSERT INTO payments(client_id,invoice_id,amount,date,reference,method) VALUES(1,1,40,'2026-01-20','R1','Remitly to M-Pesa (mobile money)')");
 R("INSERT INTO write_offs(number,invoice_id,client_id,amount,date,reason) VALUES('WO-1',2,1,50,'2026-01-25','x')");
 R("INSERT INTO writers(full_name) VALUES('Writer A')");R("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents) VALUES('ORD-1',1,'T',10,'2026-02-01','Approved',1,30000)");
 R("INSERT INTO writer_earnings(writer_id,order_id,pages,rate_cents,gross_cents,status,decided_at,paid_at,pay_ref) VALUES(1,1,10,30000,300000,'Paid','2026-01-22T10:00:00Z','2026-01-28','MP123')")});
const opts=(c:string)=>({from:"2026-01-01",to:"2026-12-31",ccy:c});
describe.skipIf(!DatabaseSync)("accounting ledger end to end",()=>{
 it("cannot post without an exchange rate",async()=>{const r=await AC.syncPosting();expect(r.posted).toBe(0);expect(r.errors[0]).toMatch(/exchange rate/i);expect((await AC.pendingList()).length).toBeGreaterThan(5)});
 it("posts everything once a rate exists, and never twice",async()=>{await AC.addRate("2026-01-01",130,"test");const r=await AC.syncPosting();expect(r.errors).toEqual([]);expect(r.posted).toBe(7);expect((await AC.syncPosting()).posted).toBe(0);expect(await AC.pendingList()).toEqual([])});
 it("trial balance balances in KES and USD",async()=>{for(const c of["KES","USD"]){const t=await AC.report("Trial balance",opts(c));const tot=t.rows[t.rows.length-1];expect(Math.abs(tot.Debit-tot.Credit)).toBeLessThan(0.05)}});
 it("balances are right",async()=>{expect(await AC.balanceOf("1100","USD")).toBe(0);expect(await AC.balanceOf("2100","KES")).toBe(0);const cash=await AC.cashBalances();expect(cash.find((c:any)=>c.code==="1010").bal).toBe(6000);expect(cash.find((c:any)=>c.code==="1020").bal).toBe(520000-300000)});
 it("profit and loss from the ledger",async()=>{const k=await AC.report("Profit & Loss",opts("KES"));expect(k.rows.at(-1).Amount).toBe(10000);const u=await AC.report("Profit & Loss",opts("USD"));expect(u.rows.at(-1).Amount).toBeCloseTo(76.92,2)});
 it("balance sheet balances",async()=>{const b=await AC.report("Balance sheet",opts("KES"));expect(b.note).toMatch(/equal/);expect(b.rows.find((r:any)=>r.Account==="Total assets").Amount).toBe(10000)});
 it("cash flow reconciles",async()=>{const c=await AC.report("Cash flow",opts("KES"));expect(c.rows.at(-1).Amount).toBe(10000)});
 it("posted entries are immutable at database level",()=>{expect(()=>h.db.exec("UPDATE journal_lines SET debit_kes=1")).toThrow(/cannot be edited/);expect(()=>h.db.exec("DELETE FROM journal_lines")).toThrow();expect(()=>h.db.exec("DELETE FROM journal_entries")).toThrow();expect(()=>h.db.exec("UPDATE journal_entries SET memo='x'")).toThrow()});
 it("duplicate source posting is blocked by the database",()=>{const e=h.db.prepare("SELECT * FROM journal_entries WHERE source='payment' LIMIT 1").get();expect(()=>R("INSERT INTO journal_entries(number,date,ccy,rate,source,source_id,status) VALUES('JE-X','2026-01-01','USD',130,'payment',?,'pending')",[e.source_id])).toThrow(/UNIQUE/)});
 it("reversal restores balances; cannot reverse twice",async()=>{const e=h.db.prepare("SELECT id FROM journal_entries WHERE source='write_off'").get();await AC.reverseEntry(e.id,"test");expect(await AC.balanceOf("1100","USD")).toBe(5000);await expect(AC.reverseEntry(e.id,"again")).rejects.toThrow();const t=await AC.report("Trial balance",opts("KES"));expect(Math.abs(t.rows.at(-1).Debit-t.rows.at(-1).Credit)).toBeLessThan(0.05)});
 it("manual entries must balance exactly; closed periods reject posting",async()=>{await expect(AC.postManual({date:"2026-02-01",memo:"x",ccy:"KES",lines:[{a:"6100",dr:100,cr:0},{a:"1020",dr:0,cr:99.99}]})).rejects.toThrow(/must equal/);
  await AC.recordExpense({date:"2026-02-02",expense:"6100",amount:500,ccy:"KES",paid_from:"1020",memo:"Software"});expect(await AC.balanceOf("6100","KES")).toBe(50000);
  await AC.closeBooks("2026-02-28");await expect(AC.recordExpense({date:"2026-02-10",expense:"6100",amount:1,ccy:"KES",paid_from:"1020"})).rejects.toThrow(/closed/)});
 it("net profit helper agrees with the P&L",async()=>{expect(await AC.netProfit("KES")).toBe(1000000+650000-50000)});
 it("general ledger runs a balance",async()=>{const g=await AC.report("General ledger",{...opts("USD"),account:"1100"});expect(g.rows.length).toBeGreaterThan(3)});

 it("posts owner distributions to equity and cash without reducing operating profit",async()=>{
  const role=h.db.prepare("SELECT id FROM roles WHERE name='Admin'").get().id;
  R("INSERT INTO users(id,username,full_name,role_id,pw_hash,pw_salt,pw_iter) VALUES(1,'admin','Owner',?,'hash','salt',1000)",[role]);
  R("INSERT INTO employees(id,emp_no,full_name,start_date,category,user_id) VALUES(1,'EMP-OWNER','Owner','2024-12-01','Writer (employee)',1)");
  R("UPDATE writers SET employee_id=1 WHERE id=1");
  R("INSERT INTO owner_profiles(user_id,employee_id,writer_id) VALUES(1,1,1)");
  const before=await AC.netProfit("KES");
  R("INSERT INTO owner_distributions(owner_user_id,date,gross_cents,wht_cents,net_cents,ccy,paid_from,reference,recorded_by) VALUES(1,'2026-03-01',10000,1000,9000,'KES','1020','DIV-1','admin')");
  const posted=await AC.syncPosting();expect(posted.errors).toEqual([]);expect(posted.posted).toBe(1);
  expect(await AC.balanceOf("3210","KES")).toBe(-10000);expect(await AC.balanceOf("2280","KES")).toBe(1000);
  expect(await AC.netProfit("KES")).toBe(before);
  expect(h.db.prepare("SELECT COUNT(*) n FROM journal_entries WHERE source='owner_distribution' AND source_id='1' AND status='posted'").get().n).toBe(1);
  expect((await AC.syncPosting()).posted).toBe(0);
 });

});