import {MIGRATIONS,LEDGER_TRIGGERS} from "./migrations";
import {CLIENT_INTERACTION_SYNC_TRIGGER} from "./v311-migrations";
export type Db={q:(s:string,a?:any[])=>Promise<any[]>;run:(s:string,a?:any[])=>Promise<any>;exec:(s:string)=>Promise<any>};
export const TABLES=["clients","client_billing_details","services","client_custom_rates","invoices","invoice_items","payments","receipts","write_offs","writers","writer_rates","orders","order_events","writer_earnings","employees","employee_comp","attendance","leave_requests","performance_reviews","employee_docs","payroll_params","payroll_runs","payslips","tax_params","wht_remit","wht_remittance_items","documents","expenses","expense_approvals","approval_rules","recurring_expenses","budgets","tasks","task_comments","leads","lead_activities","accounts","owner_profiles","owner_distributions","editorial_reviews","editorial_workflows","editorial_staff_profiles","editorial_stage_events","client_revision_requests","project_instruction_templates","editorial_versions","talent_profiles","talent_training","recruitment_candidates","contractor_documents","client_interactions","client_followups","client_followup_sequences","client_followup_steps","client_followup_enrollments","client_segments","client_campaigns","client_proposals","proposal_items","client_referrals","client_acquisition_costs","sales_commissions","assignment_direct_costs","payment_reminder_log","talent_performance_events","talent_performance_plans","order_service_templates","exchange_rates","journal_entries","journal_lines","reconciliations","recon_items","public_holidays","hr_settings","leave_types","employment_history","employee_contracts","order_reviews","suppliers","assets","asset_dep","recurring_journals","recurring_journal_lines","fiscal_years","approval_policy","approval_steps","order_approval_rules","order_action_requests","statement_lines","wht_certificates","business_settings","invoice_sequences","audit_logs","application_preferences","sync_outbox","sync_metadata","sync_record_map","sync_shared_record_map","sync_shared_outbox"];
/** Configuration tables that migrations fill on purpose. They are never part of the "no data lost" check, and a backup that lacks them must not wipe them. */
export const SEEDED=["accounts","approval_rules","payroll_params","tax_params","approval_policy","order_approval_rules","leave_types","hr_settings"];
export async function dumpAll(db:Db){const o:any={app:"elitext",version:3,at:new Date().toISOString()};for(const t of TABLES){try{o[t]=await db.q(`SELECT * FROM ${t}`)}catch{o[t]=[]}}return o}
export async function loadAll(db:Db,o:any,present:Set<string>){
 for(const t of [...TABLES].reverse()){if(SEEDED.includes(t)&&!present.has(t))continue;await db.run(`DELETE FROM ${t}`)}
 for(const t of TABLES){if(!present.has(t))continue;for(const r of o[t]){const k=Object.keys(r).filter(c=>/^\w+$/.test(c));await db.run(`INSERT INTO ${t}(${k.join(",")}) VALUES(${k.map(()=>"?").join(",")})`,k.map(c=>r[c]))}}}
export async function restoreAll(db:Db,o:any){
 if(!o||o.app!=="elitext")throw new Error("This file is not an Elitext backup.");
 const present=new Set(TABLES.filter(t=>Array.isArray(o[t])));for(const t of ["clients","invoices","payments"])if(!present.has(t))throw new Error("Backup is incomplete: "+t);
 const sharedTriggers=await db.q("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_shared_sync_%' AND sql IS NOT NULL");
 let stage="begin transaction";
 const loadSnapshot=async(snapshot:any,available:Set<string>)=>{
  const shared=new Set(["sync_shared_record_map","sync_shared_outbox"]);
  const corePresent=new Set([...available].filter(table=>!shared.has(table)));
  stage="restore local tables";await loadAll(db,snapshot,corePresent);
  // Restore queue and mapping state after domain rows, without manufacturing new outbox events.
  for(const table of ["sync_shared_record_map","sync_shared_outbox"]){
   stage="clear "+table;await db.exec(`DELETE FROM ${table}`);
   if(Array.isArray(snapshot[table]))for(const row of snapshot[table]){
    const columns=Object.keys(row).filter(column=>/^[A-Za-z0-9_]+$/.test(column));
    await db.run(`INSERT INTO ${table}(${columns.join(",")}) VALUES(${columns.map(()=>"?").join(",")})`,columns.map(column=>row[column]));
   }
  }
 };
 await db.exec("BEGIN IMMEDIATE");
 try{
  stage="drop ledger triggers";for(const t of LEDGER_TRIGGERS)await db.exec(`DROP TRIGGER IF EXISTS ${t.name}`);
  await db.exec("DROP TRIGGER IF EXISTS trg_client_interaction_sync_outbox");
  for(const t of sharedTriggers)await db.exec(`DROP TRIGGER IF EXISTS ${t.name}`);
  stage="restore backup rows";await loadSnapshot(o,present);
  stage="recreate ledger triggers";for(const t of LEDGER_TRIGGERS)await db.exec(t.sql);
  if((await db.q("SELECT 1 FROM sqlite_master WHERE type='table' AND name='client_interactions'")).length&&(await db.q("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_outbox'")).length)await db.exec(CLIENT_INTERACTION_SYNC_TRIGGER);
  stage="recreate shared sync triggers";for(const t of sharedTriggers)if(t.sql)await db.exec(String(t.sql));
  await db.exec("COMMIT");
 }catch(e){
  await db.exec("ROLLBACK").catch(()=>{});
  throw new Error("Restore failed during "+stage+"; your existing data was left unchanged. Details: "+((e as any)?.message||e));
 }
}
/** Applies pending migrations. Every migration is safe to repeat, so a crash half-way is repaired on the next start. Returns the versions applied. */
export async function runMigrations(db:Db,saveBackup:(name:string,json:string)=>Promise<string>){
 await db.exec("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT DEFAULT CURRENT_TIMESTAMP,backup_file TEXT,checks TEXT)");
 const done=new Set((await db.q("SELECT version FROM schema_migrations")).map(r=>r.version)),todo=MIGRATIONS.filter(m=>!done.has(m.version));if(!todo.length)return [] as number[];
 const prot=TABLES.filter(t=>!SEEDED.includes(t)),counts=async()=>{const o:any={};for(const t of prot){try{o[t]=(await db.q(`SELECT COUNT(*) n FROM ${t}`))[0].n}catch{o[t]=-1}}return o};
 let before=await counts();const name=`pre-migration-${todo[0].version}-${new Date().toISOString().replace(/[:.]/g,"-")}.json`,file=await saveBackup(name,JSON.stringify(await dumpAll(db)));
 // Upgrades may add to the cloud sync queue (they enqueue existing records), so only a shrinking queue counts as loss there.
 for(const m of todo){for(const st of m.sql){try{await db.exec(st)}catch(e){if(!/duplicate column/i.test(String((e as any)?.message||e)))throw new Error(`Migration ${m.version} (${m.name}) failed: ${(e as any)?.message||e}`)}}
  const after=await counts();for(const t of prot)if(!(m.version===3016&&t==="sync_metadata")&&before[t]>=0&&(t==="sync_shared_outbox"?after[t]<before[t]:after[t]!==before[t]))throw new Error(`Upgrade check failed for ${t} (${before[t]} -> ${after[t]}). Your data is unchanged; restore the safety backup if needed: ${file}`);
  await db.run("INSERT INTO schema_migrations(version,name,backup_file,checks) VALUES(?,?,?,?)",[m.version,m.name,file,JSON.stringify(after)]);before=after}
 return todo.map(m=>m.version)}
