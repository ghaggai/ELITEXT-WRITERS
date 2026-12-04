import {describe,it,expect} from "vitest";import fs from "node:fs";import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
import {runMigrations,dumpAll,restoreAll,TABLES,Db} from "./migrate";import {MIGRATIONS} from "./migrations";
const mk=()=>{const db=new DatabaseSync(":memory:");for(const s of fs.readFileSync("src/schema.sql","utf8").split(";").filter(x=>x.trim()))db.exec(s);
 const a:Db={q:async(s,p=[])=>db.prepare(s).all(...p).map((r:any)=>({...r})),run:async(s,p=[])=>{const r=db.prepare(s).run(...p);return {rowsAffected:Number(r.changes),lastInsertId:Number(r.lastInsertRowid)}},exec:async s=>{db.exec(s)}};return {db,a}};
const v21=(db:any)=>{db.exec("INSERT INTO clients(name,email) VALUES('Jane','j@x.com'),('Bob','b@x.com')");db.exec("INSERT INTO services(name,unit,rate) VALUES('Editing','page',5)");
 db.exec("INSERT INTO invoices(number,client_id,issue_date,due_date,subtotal,total,status,snap) VALUES('ELX-2026-0001',1,'2026-01-01','2026-01-15',100,100,'sent','{}'),('ELX-2026-0002',2,'2026-01-02','2026-01-16',50,50,'sent','{}')");
 db.exec("INSERT INTO payments(client_id,invoice_id,amount,date,reference) VALUES(1,1,60,'2026-01-05','W1')");db.exec("INSERT INTO receipts(number,payment_id) VALUES('RCT-1',1)");db.exec("INSERT INTO write_offs(number,invoice_id,client_id,amount,date,reason) VALUES('WO-1',2,2,50,'2026-01-20','x')");
 db.exec("INSERT INTO audit_logs(action,entity,entity_id,detail) VALUES('create','client','1','Jane')");db.exec("INSERT INTO business_settings(key,value) VALUES('prefix','ELX')")};
const cnt=(db:any,t:string)=>db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;const save=async(n:string)=>"backups/"+n;
const applyAll=(db:any,upTo:number)=>{for(const m of MIGRATIONS)if(m.version<=upTo)for(const s of m.sql)try{db.exec(s)}catch(e:any){if(!/duplicate column/.test(String(e.message)))throw e}};
describe.skipIf(!DatabaseSync)("database upgrade safety",()=>{
 it("fresh install applies every migration and records them",async()=>{const {db,a}=mk();expect(await runMigrations(a,save)).toEqual(MIGRATIONS.map(m=>m.version));expect(cnt(db,"schema_migrations")).toBe(MIGRATIONS.length);expect(cnt(db,"sync_outbox")).toBe(0);expect(db.prepare("PRAGMA table_info(sync_outbox)").all().map((r:any)=>r.name)).toContain("next_attempt_at");expect(cnt(db,"accounts")).toBeGreaterThan(30);expect(await runMigrations(a,save)).toEqual([])});it("backs up and restores actual per-payment withholding remittance records",async()=>{const {db,a}=mk();await runMigrations(a,save);db.prepare("INSERT INTO clients(name,email) VALUES(?,?)").run("WHT backup","wht-backup@example.com");db.prepare("INSERT INTO writers(full_name,classification) VALUES(?,?)").run("Backup contractor","Freelance writer");db.prepare("INSERT INTO orders(number,client_id,title,pages,deadline,status,writer_id,rate_cents) VALUES(?,1,?,1,?,'Approved',1,10000)").run("ORD-WHT-BACKUP","WHT backup order","2026-12-10");db.prepare("INSERT INTO writer_earnings(writer_id,order_id,pages,rate_cents,gross_cents,status,paid_at,pay_ref,wht_cents) VALUES(1,1,1,10000,10000,'Paid','2026-12-01','WHT-BACKUP',500)").run();db.prepare("INSERT INTO wht_remittance_items(earning_id,due_date,remitted_at,reference,by_user) VALUES(1,'2026-12-08','2026-12-05','KRA-WHT-BACKUP','owner')").run();const backup=await dumpAll(a);expect(backup.wht_remittance_items).toHaveLength(1);expect(backup.wht_remittance_items[0]).toMatchObject({earning_id:1,due_date:"2026-12-08",reference:"KRA-WHT-BACKUP"});db.exec("DELETE FROM wht_remittance_items");await restoreAll(a,backup);expect(db.prepare("SELECT earning_id,due_date,remitted_at,reference FROM wht_remittance_items").get()).toMatchObject({earning_id:1,due_date:"2026-12-08",remitted_at:"2026-12-05",reference:"KRA-WHT-BACKUP"});});it("client interaction insert atomically creates a sync outbox event",async()=>{const {db,a}=mk();await runMigrations(a,save);db.prepare("INSERT INTO clients(name,email) VALUES(?,?)").run("Sync client","sync@example.com");db.prepare("INSERT INTO client_interactions(client_id,kind,channel,subject,detail,by_user) VALUES(1,?,?,?,?,?)").run("Call","Phone","Check-in","Discussed the project","admin");const event=db.prepare("SELECT event_id,entity_type,entity_id,payload_json FROM sync_outbox").get();expect(event.entity_type).toBe("client_interaction");expect(event.entity_id).toBe("1");expect(event.event_id).toMatch(/^[0-9a-f-]{36}$/);expect(JSON.parse(event.payload_json).client_code).toBeTruthy()});it("restoring a backup preserves outbox events without retriggering duplicates",async()=>{const {db,a}=mk();await runMigrations(a,save);db.prepare("INSERT INTO clients(name,email) VALUES(?,?)").run("Sync client","sync@example.com");db.prepare("INSERT INTO client_interactions(client_id,kind,channel,subject,detail,by_user) VALUES(1,?,?,?,?,?)").run("Call","Phone","Check-in","Discussed the project","admin");const backup=await dumpAll(a);expect(cnt(db,"sync_outbox")).toBe(1);db.exec("DELETE FROM client_interactions");db.exec("DELETE FROM sync_outbox");await restoreAll(a,backup);expect(cnt(db,"client_interactions")).toBe(1);expect(cnt(db,"sync_outbox")).toBe(1);expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name='trg_client_interaction_sync_outbox'").get().n).toBe(1)});
 it("upgrading a v2.1 database with data keeps every record and takes a backup first",async()=>{const {db,a}=mk();v21(db);let backup:any=null;await runMigrations(a,async(n,j)=>{backup=JSON.parse(j);return n});
  expect(backup.clients.length).toBe(2);expect(backup.invoices.length).toBe(2);for(const [t,n] of [["clients",2],["invoices",2],["payments",1],["receipts",1],["write_offs",1],["services",1],["audit_logs",1]] as any)expect(cnt(db,t)).toBe(n);
  expect(db.prepare("SELECT hash FROM audit_logs").get().hash).toBeNull()});
 it("REPRODUCES THE REPORTED BUG: upgrade applied but not recorded (accounts 33 -> 34) now completes",async()=>{const {db,a}=mk();v21(db);
  db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT DEFAULT CURRENT_TIMESTAMP,backup_file TEXT,checks TEXT)");applyAll(db,3004);for(const v of [3001,3002,3003,3004])db.exec(`INSERT INTO schema_migrations(version,name) VALUES(${v},'x')`);
  applyAll(db,3005);const accountsBefore=cnt(db,"accounts");expect(accountsBefore).toBe(34);
  expect(await runMigrations(a,save)).toEqual([3005,3006,3007,3008,3009,3010,3011,3012,3013,3014,3015,3016,3017,3018,3019,3020,3021,3022,3023,3024,3025,3026,3027,3028,3029,3030,3031]);expect(cnt(db,"accounts")).toBe(39);expect(cnt(db,"clients")).toBe(2);for(const t of ["editorial_reviews","editorial_workflows","editorial_stage_events","client_revision_requests","talent_profiles","talent_performance_plans","editorial_staff_profiles","client_interactions","client_acquisition_costs","client_followups","client_followup_sequences","client_followup_steps","client_followup_enrollments","assignment_direct_costs","proposal_items"])expect(cnt(db,t)).toBe(0)});
 it("also completes when nothing past 3003 was recorded (the V3.3 retry state)",async()=>{const {db,a}=mk();v21(db);db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT DEFAULT CURRENT_TIMESTAMP,backup_file TEXT,checks TEXT)");applyAll(db,3004);for(const v of [3001,3002,3003])db.exec(`INSERT INTO schema_migrations(version,name) VALUES(${v},'x')`);
  expect(await runMigrations(a,save)).toEqual([3004,3005,3006,3007,3008,3009,3010,3011,3012,3013,3014,3015,3016,3017,3018,3019,3020,3021,3022,3023,3024,3025,3026,3027,3028,3029,3030,3031])});
 it("a crash half-way through a migration is repaired on the next start",async()=>{const {db,a}=mk();v21(db);let n=0;const flaky:Db={...a,exec:async s=>{if(/CREATE TABLE IF NOT EXISTS employee_comp/.test(s)&&n++===0)throw new Error("disk full");return a.exec(s)}};
  await expect(runMigrations(flaky,save)).rejects.toThrow(/disk full/);expect(cnt(db,"clients")).toBe(2);expect((await runMigrations(a,save)).includes(3004)).toBe(true);expect(cnt(db,"schema_migrations")).toBe(MIGRATIONS.length)});
 it("upgrades that queue existing records for cloud sync complete on the first start",async()=>{const {db,a}=mk();db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT DEFAULT CURRENT_TIMESTAMP,backup_file TEXT,checks TEXT)");
  applyAll(db,3025);for(const m of MIGRATIONS)if(m.version<=3025)db.prepare("INSERT INTO schema_migrations(version) VALUES(?)").run(m.version);
  db.exec("INSERT INTO writers(full_name,classification) VALUES('W','Employee paid per page')");db.exec("INSERT INTO tasks(title,assignee,created_by) VALUES('T','owner','owner')");db.exec("DELETE FROM sync_shared_outbox");
  expect(await runMigrations(a,save)).toEqual(MIGRATIONS.filter(m=>m.version>3025).map(m=>m.version));expect(cnt(db,"sync_shared_outbox")).toBeGreaterThan(0)});
 it("the safety check still catches REAL data loss",async()=>{const {db,a}=mk();v21(db);const bad:Db={...a,exec:async s=>{await a.exec(s);if(/CREATE TABLE IF NOT EXISTS roles/.test(s))db.exec("DELETE FROM write_offs")}};
  await expect(runMigrations(bad,save)).rejects.toThrow(/Upgrade check failed for write_offs/)});
});
const withLedger=(db:any)=>{db.exec("INSERT INTO exchange_rates(date,kes_per_usd) VALUES('2026-01-01',130)");db.exec("INSERT INTO journal_entries(number,date,memo,ccy,rate,source,source_id,status) VALUES('JE-1','2026-01-10','t','USD',130,'invoice','1','pending')");
 db.exec("INSERT INTO journal_lines(entry_id,account_id,debit_kes,credit_kes,orig_debit,orig_credit,ccy) VALUES(1,(SELECT id FROM accounts WHERE code='1100'),13000,0,100,0,'USD'),(1,(SELECT id FROM accounts WHERE code='4000'),0,13000,0,100,'USD')");db.exec("UPDATE journal_entries SET status='posted'")};
describe.skipIf(!DatabaseSync)("backup and restore",()=>{
 it("round-trips a ledger with immutable entries and brings the triggers back",async()=>{const {db,a}=mk();v21(db);await runMigrations(a,save);withLedger(db);const dump=await dumpAll(a);
  db.exec("DROP TRIGGER trg_jl_del");db.exec("DROP TRIGGER trg_je_del");db.exec("DELETE FROM journal_lines");db.exec("DELETE FROM journal_entries");db.exec("DELETE FROM clients WHERE id>0 AND 0");
  await restoreAll(a,dump);expect(cnt(db,"journal_entries")).toBe(1);expect(cnt(db,"journal_lines")).toBe(2);expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_j%'").get().n).toBe(5);expect(()=>db.exec("DELETE FROM journal_lines")).toThrow()});
 it("restoring an OLD backup keeps the chart of accounts and rates, and clears ledger data that no longer matches",async()=>{const {db,a}=mk();v21(db);const old=await dumpAll(a);await runMigrations(a,save);withLedger(db);const accounts=cnt(db,"accounts");
  for(const t of TABLES.filter(t=>!["clients","client_billing_details","services","client_custom_rates","invoices","invoice_items","payments","receipts","write_offs","business_settings","invoice_sequences","audit_logs","application_preferences"].includes(t)))delete old[t];
  await restoreAll(a,old);expect(cnt(db,"accounts")).toBe(accounts);expect(cnt(db,"approval_rules")).toBeGreaterThan(0);expect(cnt(db,"payroll_params")).toBeGreaterThan(0);expect(cnt(db,"journal_entries")).toBe(0);expect(cnt(db,"clients")).toBe(2);expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_j%'").get().n).toBe(5)});
 it("a failing restore puts the existing data back",async()=>{const {db,a}=mk();v21(db);await runMigrations(a,save);const bad=await dumpAll(a);bad.payments=[{id:99,client_id:1,invoice_id:12345,amount:5,date:"2026-01-01"}];
  await expect(restoreAll(a,bad)).rejects.toThrow(/existing data was left unchanged/);expect(cnt(db,"clients")).toBe(2);expect(cnt(db,"invoices")).toBe(2);expect(cnt(db,"payments")).toBe(1);expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_j%'").get().n).toBe(5)});
 it("rejects files that are not Elitext backups",async()=>{const {a}=mk();await expect(restoreAll(a,{app:"other"})).rejects.toThrow(/not an Elitext/);await expect(restoreAll(a,{app:"elitext",clients:[]})).rejects.toThrow(/incomplete/)});

 it("backs up and restores the owner identity and dividend history",async()=>{
  const {db,a}=mk();v21(db);await runMigrations(a,save);
  const role=db.prepare("SELECT id FROM roles WHERE name='Admin'").get().id;
  db.prepare("INSERT INTO users(id,username,full_name,role_id,pw_hash,pw_salt,pw_iter) VALUES(1,'owner','Owner',?,'hash','salt',1000)").run(role);
  db.prepare("INSERT INTO employees(id,emp_no,full_name,start_date,category,user_id) VALUES(1,'EMP-1','Owner','2024-12-01','Writer (employee)',1)").run();
  db.prepare("INSERT INTO writers(id,user_id,full_name,employee_id,classification) VALUES(1,1,'Owner',1,'Employee paid per page')").run();
  db.prepare("INSERT INTO owner_profiles(user_id,employee_id,writer_id) VALUES(1,1,1)").run();
  db.prepare("INSERT INTO owner_distributions(owner_user_id,date,gross_cents,wht_cents,net_cents,ccy,paid_from,reference,recorded_by) VALUES(1,'2026-03-01',10000,1000,9000,'KES','1020','DIV-1','owner')").run();
  db.prepare("INSERT INTO orders(number,client_id,title,pages,deadline,status) VALUES('ORD-V310',1,'Test order',2,'2026-03-15','New')").run();
  db.prepare("INSERT INTO editorial_workflows(order_id,current_stage,status) VALUES(1,'Proofreader','In review')").run();
  db.prepare("INSERT INTO editorial_staff_profiles(employee_id,specialisations,services) VALUES(1,'Editing','Proofreading')").run();
  db.prepare("INSERT INTO client_interactions(client_id,kind,channel,detail) VALUES(1,'Call','Phone','Follow-up')").run();db.prepare("INSERT INTO client_acquisition_costs(client_id,amount_usd,channel,incurred_on) VALUES(1,100,'Paid advertising','2026-03-01')").run();db.prepare("INSERT INTO client_followup_sequences(name,channel) VALUES('Welcome','Email')").run();db.prepare("INSERT INTO client_followup_steps(sequence_id,step_no,delay_days,channel,detail) VALUES(1,1,2,'Email','Send welcome email')").run();db.prepare("INSERT INTO client_followup_enrollments(sequence_id,client_id,start_date) VALUES(1,1,'2026-03-01')").run();db.prepare("INSERT INTO client_followups(client_id,due_date,detail,sequence_id,enrollment_id) VALUES(1,'2026-03-03','[Welcome] Send welcome email',1,1)").run();
  db.prepare("INSERT INTO assignment_direct_costs(order_id,cost_type,amount_usd,description) VALUES(1,'Editing',5,'Proofreading')").run();
  const dump=await dumpAll(a);
  db.exec("DELETE FROM assignment_direct_costs");db.exec("DELETE FROM client_followups");db.exec("DELETE FROM client_followup_enrollments");db.exec("DELETE FROM client_followup_steps");db.exec("DELETE FROM client_followup_sequences");db.exec("DELETE FROM client_acquisition_costs");db.exec("DELETE FROM client_interactions");db.exec("DELETE FROM editorial_workflows");db.exec("DELETE FROM editorial_staff_profiles");
  db.exec("DELETE FROM owner_distributions");db.exec("DELETE FROM owner_profiles");db.exec("DELETE FROM writers");db.exec("DELETE FROM employees");
  await restoreAll(a,dump);
  expect(cnt(db,"owner_profiles")).toBe(1);expect(cnt(db,"owner_distributions")).toBe(1);
  expect(cnt(db,"editorial_workflows")).toBe(1);expect(cnt(db,"editorial_staff_profiles")).toBe(1);expect(cnt(db,"client_interactions")).toBe(1);expect(cnt(db,"client_acquisition_costs")).toBe(1);expect(cnt(db,"client_followup_sequences")).toBe(1);expect(cnt(db,"client_followup_steps")).toBe(1);expect(cnt(db,"client_followup_enrollments")).toBe(1);expect(cnt(db,"client_followups")).toBe(1);expect(cnt(db,"assignment_direct_costs")).toBe(1);
  expect(db.prepare("SELECT net_cents FROM owner_distributions WHERE reference='DIV-1'").get().net_cents).toBe(9000);
 });

});
describe.skipIf(!DatabaseSync)("V14 shared offline sync queue",()=>{
 it("captures initial and subsequent order-instruction changes in the durable local outbox",async()=>{
  const {db,a}=mk();await runMigrations(a,save);
  db.prepare("INSERT INTO clients(name,email) VALUES(?,?)").run("Instruction client","instructions@example.com");
  db.prepare("INSERT INTO orders(number,client_id,title,pages,deadline,instructions) VALUES(?,?,?,?,?,?)").run("ORD-SYNC-1",1,"Test order",1,"2026-12-10","Initial brief");
  expect(db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE entity_type='order_instruction'").get().n).toBe(1);
  db.prepare("UPDATE orders SET instructions=? WHERE id=1").run("Updated brief");
  const rows=db.prepare("SELECT entity_type,local_key,parent_local_key,operation,payload_json FROM sync_shared_outbox WHERE entity_type='order_instruction' ORDER BY id").all();
  expect(rows).toHaveLength(2);expect(rows[0].entity_type).toBe("order_instruction");expect(rows[0].local_key).toBe("1");
  expect(JSON.parse(rows[1].payload_json).instructions).toBe("Updated brief");
 });

 it("backfills existing local order briefs into the offline sync queue exactly once",async()=>{
  const {db,a}=mk();v21(db);applyAll(db,3019);
  db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT DEFAULT CURRENT_TIMESTAMP,backup_file TEXT,checks TEXT)");
  for(const migration of MIGRATIONS.filter(m=>m.version<=3019))db.exec(`INSERT INTO schema_migrations(version,name) VALUES(${migration.version},'legacy')`);
  db.prepare("INSERT INTO orders(number,client_id,title,pages,deadline,instructions) VALUES(?,?,?,?,?,?)").run("ORD-LEGACY-SYNC",1,"Existing order",1,"2026-12-10","Existing desktop brief");
  expect(await runMigrations(a,save)).toEqual([3020,3021,3022,3023,3024,3025,3026,3027,3028,3029,3030,3031]);
  expect(db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE entity_type='order_instruction'").get().n).toBe(1);
  expect(JSON.parse(db.prepare("SELECT payload_json FROM sync_shared_outbox WHERE entity_type='order_instruction'").get().payload_json).instructions).toBe("Existing desktop brief");
 });
 it("restores shared sync state without generating duplicate upload events",async()=>{
  const {db,a}=mk();await runMigrations(a,save);
  db.prepare("INSERT INTO clients(name,email) VALUES(?,?)").run("Instruction client","restore-instructions@example.com");
  db.prepare("INSERT INTO orders(number,client_id,title,pages,deadline,instructions) VALUES(?,?,?,?,?,?)").run("ORD-SYNC-2",1,"Test order",1,"2026-12-10","Brief");
  const backup=await dumpAll(a),queued=db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE entity_type='order_instruction'").get().n;
  expect(queued).toBe(1);
  await restoreAll(a,backup);
  expect(db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE entity_type='order_instruction'").get().n).toBe(queued);
  expect(cnt(db,"sync_shared_record_map")).toBe(0);
  expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name IN('trg_shared_sync_orders_order_instruction','trg_shared_sync_orders_order_instruction_update')").get().n).toBe(2);
 });
});
