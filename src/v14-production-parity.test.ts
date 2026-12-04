import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(p:string)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
const cloudMigration=read("supabase/migrations/20261202165232_shared_production_writers_tasks.sql");
const paymentPolicy=read("supabase/migrations/20261202234500_writer_earning_payment_rls.sql");
const taskGuard=read("supabase/migrations/20261202235000_production_least_privilege_hardening.sql");
const orderProduction=read("supabase/migrations/20261202242000_shared_order_submission_review.sql");
const orderEventGuard=read("supabase/migrations/20261202243000_order_workflow_event_guard.sql");
const orderActivity=read("supabase/migrations/20261202244000_order_activity_from_workflow.sql");
const ownerMigration=read("supabase/migrations/20261202260000_owner_distributions_shared.sql");
const ownerImport=read("supabase/migrations/20261202263000_import_existing_owner_distributions.sql");
const ownerHardening=read("supabase/migrations/20261202278000_owner_rpc_search_path_hardening.sql");
const ownerAccountFix=read("supabase/migrations/20261202279000_restore_writer_withholding_account_name.sql");
const ownerPrivateRpcs=read("supabase/migrations/20261202280000_private_owner_rpc_implementations.sql");
const productionPrivateRpcs=read("supabase/migrations/20261202281000_private_production_rpc_implementations.sql");
const financePrivateRpcs=read("supabase/migrations/20261202282000_private_finance_reference_rpcs.sql");
const ownerWorkflowPerformance=read("supabase/migrations/20261202283000_owner_and_workflow_rls_performance.sql");
const ownerWorkspace=read("src/web/OwnerPayWorkspace.tsx");
const myHrWorkspace=read("src/web/MyHRWorkspace.tsx");
const localMigrations=read("src/v311-migrations.ts");
const desktopSync=read("src/cloud.ts");
const browserCloud=read("src/web/cloud.ts");
const browserUi=read("src/web/ProductionWorkspace.tsx");
const nav=read("src/web/navigation.ts");

describe("V14 shared production schema",()=>{
 it("creates all shared production, writer, earnings and task entities with tenant-scoped foreign keys",()=>{
  for(const table of ["elitext_writers","elitext_writer_rates","elitext_writer_earnings","elitext_tasks","elitext_task_comments","elitext_writer_earning_approvals"])
   expect(cloudMigration).toContain("create table if not exists public."+table);
  expect(cloudMigration.match(/enable row level security/g)?.length).toBe(6);
  expect(cloudMigration).toContain("foreign key (organization_id,writer_id)");
  expect(cloudMigration).toContain("foreign key (organization_id,order_id)");
  expect(cloudMigration).toContain("foreign key (organization_id,task_id)");
 });
 it("keeps mutable rows versioned and prevents invalid writer earning transitions",()=>{
  expect(cloudMigration).toContain("new.version:=old.version+1");
  expect(cloudMigration).toContain("All required approval levels must be completed");
  expect(cloudMigration).toContain("Paid or rejected writer earnings are immutable");
  expect(cloudMigration).toContain("elitext_decide_writer_earning");
  expect(cloudMigration).toContain("p_expected_version");
  expect(cloudMigration).toMatch(/language plpgsql/i);
  expect(cloudMigration).not.toMatch(/security definer/i);
 });
 it("uses least-privilege policies for writer compensation and tasks",()=>{
  expect(paymentPolicy).toContain("writer_earnings.pay");
  expect(taskGuard).toContain("tasks.manage is required to reassign tasks");
  expect(orderProduction).toContain("elitext_submit_order_work");
  expect(orderProduction).toContain("elitext_review_order_work");
  expect(orderEventGuard).toContain("work_submitted");
  expect(orderActivity).toContain("elitext_capture_order_workflow_activity");
  expect(ownerMigration).toContain("elitext_record_owner_distribution");
  expect(ownerMigration).toContain("Owner drawings");
  expect(ownerImport).toContain("source_local_id");
  expect(ownerHardening).toContain("pg_catalog, public, pg_temp");
  expect(ownerAccountFix).toContain("name='Withholding tax payable'");
  expect(ownerPrivateRpcs).toContain("language sql security invoker");
  expect(ownerPrivateRpcs).toContain("alter function public.elitext_record_owner_distribution");
  expect(ownerPrivateRpcs).toContain("create schema if not exists private");
  expect(productionPrivateRpcs).toContain("alter function public.elitext_submit_order_work");
  expect(productionPrivateRpcs).toContain("language sql security invoker");
  expect(financePrivateRpcs).toContain("public.elitext_expense_supplier_refs");
  expect(financePrivateRpcs).toContain("language sql security invoker");
  expect(ownerWorkflowPerformance).toContain("ix_elitext_owner_distributions_org_journal");
  expect(ownerWorkflowPerformance).toContain("recorded_by=(select auth.uid())");
  expect(ownerWorkflowPerformance).toContain("elitext_owner_profiles_delete_v14");
  expect(ownerWorkspace).toContain("Record owner distribution");
  expect(ownerWorkspace).toContain("automatic ledger posting");
  expect(ownerWorkspace).toContain("webRecordOwnerDistribution");
  expect(myHrWorkspace).toContain("Submit leave request");
  expect(myHrWorkspace).toContain("My payslips");
  expect(cloudMigration).toContain("writer_earnings.approve");
  expect(cloudMigration).toContain("tasks.manage");
  expect(cloudMigration).not.toMatch(/grant[^;]*delete/i);
 });
});

describe("V14 desktop local capture and bidirectional adapters",()=>{
 it("captures writer, rate, earning, task and comment changes and backfills existing records",()=>{
  for(const entity of ["writer","writer_rate","writer_earning","task","task_comment"])
   expect(localMigrations).toContain("'"+entity+"'");
  expect(localMigrations).toContain("FROM writer_rates r");
  expect(localMigrations).toContain("FROM writer_earnings e");
  expect(localMigrations).toContain("FROM task_comments c");
 });
 it("runs production and writer sync in the shared desktop sync cycle",()=>{
  expect(desktopSync).toContain('runAdapter("production_tasks",()=>syncProductionTaskRecords(token,limit,result))');
  expect(desktopSync).toContain('runAdapter("writer_rates_earnings",()=>syncWriterRatesAndEarnings(token,limit,result))');
  expect(desktopSync).toContain("elitext_assign_order");
  expect(desktopSync).toContain("elitext_update_order_stage");
  expect(desktopSync).toContain("elitext_decide_writer_earning");
  expect(desktopSync).toContain("elitext_submit_order_work");
  expect(desktopSync).toContain("elitext_review_order_work");
  expect(desktopSync).toContain("elitext_record_order_activity");
  expect(desktopSync).toContain("syncOwnerRecords");
  expect(desktopSync).toContain("UPDATE owner_profiles SET employee_id=?,writer_id=?");
  expect(desktopSync).toContain("elitext_import_owner_distribution");
 });
 it("preserves conflicts and validates linked user and parent records",()=>{
  expect(desktopSync).toContain("sharedDomainConflict(\"task\"");
  expect(desktopSync).toContain("Synchronise the writer profile before its rates");
  expect(desktopSync).toContain("Synchronise the task and link its comment author");
  expect(desktopSync).toContain("could not be matched uniquely to a cloud team member");
 });
});

describe("V14 browser production workspaces",()=>{
 it("loads shared cloud writers, rates, earnings, tasks, comments and production workflows",()=>{
  for(const table of ["elitext_writers","elitext_writer_rates","elitext_writer_earnings","elitext_tasks","elitext_task_comments"])
   expect(browserCloud).toContain(table);
  expect(browserCloud).toContain("webOrderWorkflows(session)");
 });
 it("supports version-checked updates, approvals, payments and task collaboration",()=>{
  for(const fn of ["webUpdateWriter","webUpdateTask","webAddTaskComment","webDecideWriterEarning","webMarkWriterEarningPaid","webSubmitOrderWork","webReviewOrderWork"])
   expect(browserCloud).toContain("function "+fn);
  expect(browserCloud).toContain("p_expected_version");
 });
 it("provides production, writer, earning and task workspace screens",()=>{
  for(const label of ["Production board","Writer directory","Writer rates","Writer earnings","Task board"])
   expect(browserUi).toContain(label);
  expect(browserUi).toContain("Create earning");
  expect(browserUi).toContain("Submit work");
  expect(browserUi).toContain("Request revision");
  expect(browserUi).toContain("Add a comment");
 });
 it("gates navigation for writer and earnings modules while retaining task self-service",()=>{
  expect(nav).toContain('id:"writers"');
  expect(nav).toContain('id:"writer-earnings"');
  expect(nav).toContain('id:"tasks"');
  expect(nav).toContain('"earnings.view"');
 });
});
