import {describe,it,expect} from "vitest";import fs from "node:fs";
import {hashPw,verifyPw,passwordProblem,can,needPerm,ROLE_DEFAULTS,PERMS,auditHash,verifyChain,GENESIS} from "./security";
import {MIGRATIONS} from "./migrations";
const u=(role:string)=>({admin:role==="Admin",perms:new Set(ROLE_DEFAULTS[role].p)});
describe("passwords",()=>{
 it("hash/verify",async()=>{const h=await hashPw("Secret123");expect(h.hash).toHaveLength(64);expect(await verifyPw("Secret123",h.salt,h.iter,h.hash)).toBe(true);expect(await verifyPw("secret123",h.salt,h.iter,h.hash)).toBe(false)});
 it("unique salts",async()=>{const a=await hashPw("Secret123"),b=await hashPw("Secret123");expect(a.salt).not.toBe(b.salt);expect(a.hash).not.toBe(b.hash)});
 it("policy",()=>{expect(passwordProblem("short1")).toBeTruthy();expect(passwordProblem("onlyletters")).toBeTruthy();expect(passwordProblem("Good1234")).toBe("")});
});
describe("roles",()=>{
 it("admin can do everything",()=>{for(const [k] of PERMS)expect(can(u("Admin"),k)).toBe(true)});
 it("secretary sees operations but no finances or contacts",()=>{for(const k of ["clients.contact","invoices.view","payments.view","reports.view","dashboard.finance","services.rates","settings.view","users.manage","backup.manage","audit.view"])expect(can(u("Secretary"),k)).toBe(false);expect(can(u("Secretary"),"clients.view")).toBe(false)});
 it("only admin manages users",()=>{for(const [n,r] of Object.entries(ROLE_DEFAULTS))if(n!=="Admin")expect(r.p).not.toContain("users.manage")});
 it("accountant works with money",()=>{expect(can(u("Accountant"),"payments.edit")).toBe(true);expect(can(u("Accountant"),"users.manage")).toBe(false)});
 it("signed-out has nothing",()=>expect(can(null,"clients.view")).toBe(false));
 it("all seeded permissions exist",()=>{const ks=new Set(PERMS.map(p=>p[0]));for(const r of Object.values(ROLE_DEFAULTS))for(const p of r.p)if(p!=="*")expect(ks.has(p)).toBe(true)});
});
describe("write guard",()=>{
 it("maps statements to permissions",()=>{
  expect(needPerm("INSERT INTO clients(name) VALUES(?)")?.[0]).toBe("clients.edit");expect(needPerm("UPDATE services SET rate=?")?.[0]).toBe("services.edit");
  expect(needPerm("INSERT OR IGNORE INTO business_settings(key,value) VALUES(?,?)")?.[0]).toBe("settings.edit");expect(needPerm("DELETE FROM payments WHERE id=?")?.[0]).toBe("payments.edit");
  expect(needPerm("INSERT INTO write_offs(a) VALUES(?)")?.[0]).toBe("payments.edit");expect(needPerm("UPDATE users SET active=0")?.[0]).toBe("users.manage");
  expect(needPerm("SELECT * FROM clients")).toBeNull();expect(needPerm("INSERT INTO audit_logs(a) VALUES(?)")).toBeNull();expect(needPerm("INSERT INTO invoice_sequences(key) VALUES(?)")).toBeNull();
  expect(needPerm("UPDATE editorial_workflows SET current_stage=?")).toContain("portal.writer");expect(needPerm("INSERT INTO client_interactions(client_id) VALUES(?)")).toContain("crm.relationships");expect(needPerm("INSERT INTO client_acquisition_costs(client_id) VALUES(?)")).toContain("analytics.costs.manage");expect(needPerm("INSERT INTO assignment_direct_costs(order_id) VALUES(?)")).toContain("analytics.costs.manage")});
});
describe("audit chain",()=>{
 const mk=async(n:number)=>{const rows:any[]=[];let prev=GENESIS;for(let i=0;i<n;i++){const r:any={at:"2026-01-0"+(i+1),username:"admin",action:"a"+i,entity:"client",entity_id:String(i),detail:"d",before_val:"",after_val:""};r.prev_hash=prev;r.hash=await auditHash(prev,r);prev=r.hash;rows.push(r)}return rows};
 it("intact",async()=>expect(await verifyChain(await mk(5))).toBe(-1));
 it("edit detected",async()=>{const r=await mk(5);r[2].detail="changed";expect(await verifyChain(r)).toBe(2)});
 it("deletion detected",async()=>{const r=await mk(5);r.splice(1,1);expect(await verifyChain(r)).toBe(1)});
});
it("export migrations",()=>{if(process.env.MIG_OUT)fs.writeFileSync(process.env.MIG_OUT,JSON.stringify(MIGRATIONS));expect(MIGRATIONS.map(m=>m.version)).toEqual([3001,3002,3003,3004,3005,3006,3007,3008,3009,3010,3011,3012,3013,3014,3015,3016,3017,3018,3019,3020,3021,3022,3023,3024,3025,3026,3027,3028,3029,3030,3031])});

describe("phase B permissions",()=>{
 it("owner workspace permissions are restricted to administrators",()=>{expect(can(u("Admin"),"owner.view")).toBe(true);expect(can(u("Admin"),"owner.manage")).toBe(true);expect(can(u("Accountant"),"owner.view")).toBe(false);expect(can(u("Accountant"),"owner.manage")).toBe(false)});
 it("secretary can run operations but not see pay",()=>{const s=u("Secretary");for(const k of ["orders.view","orders.edit","orders.assign","orders.status","writers.view"])expect(can(s,k)).toBe(true);for(const k of ["writers.rates","earnings.view","earnings.approve","earnings.pay","writers.edit"])expect(can(s,k)).toBe(false)});
 it("writer sees only the portal",()=>{const w=u("Writer");expect(can(w,"portal.writer")).toBe(true);for(const k of ["orders.view","writers.view","earnings.view","clients.view"])expect(can(w,k)).toBe(false)});
 it("approving earnings is admin-only by default",()=>{for(const [n,r] of Object.entries(ROLE_DEFAULTS))if(n!=="Admin")expect(r.p).not.toContain("earnings.approve")});
 it("order guard accepts writers for orders table, not earnings",()=>{expect(needPerm("UPDATE orders SET status=?")).toContain("portal.writer");expect(needPerm("UPDATE writer_earnings SET status=?")).not.toContain("portal.writer")});
});

describe("phase C permissions",()=>{
 it("accountant posts, only finance manager closes books",()=>{expect(can(u("Accountant"),"accounting.post")).toBe(true);expect(can(u("Accountant"),"accounting.close")).toBe(false);expect(can(u("Finance Manager"),"accounting.close")).toBe(true)});
 it("operations roles never see the ledger",()=>{for(const r of ["Secretary","Operations Manager","Supervisor","Writer","HR Officer"])expect(can(u(r),"accounting.view")).toBe(false)});
 it("ledger writes are guarded",()=>{expect(needPerm("INSERT INTO journal_entries(a) VALUES(?)")).toEqual(["accounting.post"]);expect(needPerm("INSERT INTO exchange_rates(a) VALUES(?)")).toEqual(["accounting.manage"]);expect(needPerm("INSERT INTO wht_remittance_items(earning_id,due_date) VALUES(?,?)")).toEqual(["accounting.post"]);expect(needPerm("UPDATE wht_remittance_items SET remitted_at=?")).toEqual(["accounting.post"]);expect(needPerm("DELETE FROM wht_remittance_items WHERE earning_id=?")).toEqual(["accounting.post"])});
});

describe("phase D permissions",()=>{
 it("HR officer manages people but never sees salaries",()=>{const h=u("HR Officer");for(const k of ["hr.view","hr.sensitive","hr.edit","hr.approve"])expect(can(h,k)).toBe(true);for(const k of ["hr.salary","payroll.view","accounting.view"])expect(can(h,k)).toBe(false)});
 it("payroll approval and rate changes are admin-only by default",()=>{for(const [n,r] of Object.entries(ROLE_DEFAULTS))if(n!=="Admin"){expect(r.p).not.toContain("payroll.approve");expect(r.p).not.toContain("payroll.config")}});
 it("accountant prepares and pays payroll",()=>{const a=u("Accountant");expect(can(a,"payroll.prepare")).toBe(true);expect(can(a,"payroll.pay")).toBe(true);expect(can(a,"hr.sensitive")).toBe(false)});
 it("operations roles and writers never see HR or payroll",()=>{for(const r of ["Secretary","Operations Manager","Supervisor","Writer"]){expect(can(u(r),"hr.view")).toBe(false);expect(can(u(r),"payroll.view")).toBe(false)}});
 it("proposal item writes require CRM relationship access",()=>{expect(needPerm("INSERT INTO proposal_items(proposal_id,description) VALUES(?,?)")).toEqual(["crm.relationships"]);expect(needPerm("UPDATE client_proposals SET status=?")).toEqual(["crm.relationships"])});
 it("payroll tables are guarded",()=>{expect(needPerm("UPDATE payroll_params SET value=?")).toEqual(["payroll.config"]);expect(needPerm("INSERT INTO employee_comp(a) VALUES(?)")).toEqual(["hr.salary"])});
});

describe("phase E1 permissions",()=>{
 it("everyone who works can submit expenses, writers cannot",()=>{for(const r of ["Secretary","Operations Manager","Supervisor","HR Officer","Accountant","Finance Manager"])expect(can(u(r),"expenses.submit")).toBe(true);expect(can(u("Writer"),"expenses.submit")).toBe(false)});
 it("final approval and rule changes are admin-only by default",()=>{for(const [n,r] of Object.entries(ROLE_DEFAULTS))if(n!=="Admin"){expect(r.p).not.toContain("expenses.approve_final");expect(r.p).not.toContain("expenses.configure")}});
 it("small expenses can be approved by managers; payments by finance only",()=>{expect(can(u("Operations Manager"),"expenses.approve")).toBe(true);expect(can(u("Operations Manager"),"expenses.pay")).toBe(false);expect(can(u("Accountant"),"expenses.pay")).toBe(true);expect(can(u("Secretary"),"expenses.view")).toBe(false)});
});
