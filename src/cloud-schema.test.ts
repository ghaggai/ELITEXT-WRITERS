import {describe,it,expect} from "vitest";
import fs from "node:fs";

const migration = fs.readFileSync(
  new URL("../supabase/migrations/20261201000200_core_cloud_data.sql", import.meta.url),
  "utf8"
);

const liveCheck=fs.readFileSync(
  new URL("../supabase/diagnostics/v14_live_schema_check.sql", import.meta.url),
  "utf8"
);

describe("V14 live Supabase schema diagnostic",()=>{
  it("checks every required shared table and workflow RPC signature",()=>{
    for(const table of ["elitext_organizations","elitext_memberships","elitext_sync_events","elitext_local_id_map","elitext_clients","elitext_services","elitext_leads","elitext_orders","elitext_devices","elitext_order_events","elitext_member_permissions","elitext_order_workflows","elitext_order_workflow_events"])
      expect(liveCheck).toContain("'" + table + "'");
    for(const fn of ["elitext_has_permission","elitext_is_org_admin","elitext_assign_order","elitext_update_order_stage"])
      expect(liveCheck).toContain("'" + fn + "'");
  });
  it("checks required columns and RLS without reading or mutating business records",()=>{
    expect(liveCheck).toContain("information_schema.columns");
    expect(liveCheck).toContain("c.relrowsecurity");
    expect(liveCheck).toContain("to_regprocedure(signature)");
    expect(liveCheck).not.toMatch(/\\b(insert|update|delete|truncate)\\s+(into|from)?\\s+public\\./i);
  });
});

describe("V3.11 core cloud data migration",()=>{
  it("creates only the approved first-tranche operational entities",()=>{
    for(const table of ["elitext_local_id_map","elitext_clients","elitext_services","elitext_leads","elitext_orders"])
      expect(migration).toContain(`create table if not exists public.${table}`);
    for(const excluded of ["payroll_runs","payslips","employees","writer_earnings","journal_entries","payments"])
      expect(migration).not.toContain(`create table if not exists public.${excluded}`);
  });

  it("enforces organisation membership through row-level security",()=>{
    for(const table of ["elitext_local_id_map","elitext_clients","elitext_services","elitext_leads","elitext_orders"])
      expect(migration).toContain(`alter table public.${table} enable row level security`);
    expect(migration).toContain("elitext_clients_owner_admin_select");
    expect(migration).toContain("elitext_orders_owner_admin_update");
    expect(migration).toContain("organization_id <> old.organization_id");
  });

  it("uses stable cloud IDs and device-scoped local ID mappings",()=>{
    expect(migration).toContain("device_id uuid not null");
    expect(migration).toContain("local_id bigint not null check (local_id > 0)");
    expect(migration).toContain("unique (organization_id, device_id, entity_type, cloud_id)");
    expect(migration).toContain("id uuid primary key default gen_random_uuid()");
  });

  it("protects tenant relationships and tracks record versions",()=>{
    expect(migration).toContain("foreign key (organization_id, client_id)");
    expect(migration).toContain("foreign key (organization_id, service_id)");
    expect(migration).toContain("new.version := old.version + 1");
    expect(migration).toContain("new.updated_by := auth.uid()");
  });

  it("does not grant physical deletion or anonymous access",()=>{
    expect(migration).toContain("revoke all on public.elitext_clients, public.elitext_services,");
    expect(migration).toContain("from anon, authenticated");
    expect(migration).not.toMatch(/grant[^;]*delete/i);
  });
});

const payrollLeaveReadMigration=fs.readFileSync(
  new URL("../supabase/migrations/20261202121500_payroll_preparer_leave_read.sql", import.meta.url),
  "utf8"
);
const payrollApprovalMigration=fs.readFileSync(
  new URL("../supabase/migrations/20261202121000_payroll_first_approver_update_access.sql", import.meta.url),
  "utf8"
);
describe("V14 first-level payroll approver RLS correction",()=>{
 it("allows payroll.approve_l1 to update the run version while preserving permission gates",()=>{
  expect(payrollApprovalMigration).toContain("payroll.approve_l1");
  expect(payrollApprovalMigration).toContain("USING");
  expect(payrollApprovalMigration).toContain("WITH CHECK");
  expect(payrollApprovalMigration).toContain("DROP POLICY IF EXISTS payroll_runs_update");
 });
});

const expenseCancelMigration=fs.readFileSync(
  new URL("../supabase/migrations/20261202121200_expense_cancellation_after_approval.sql", import.meta.url),
  "utf8"
);
describe("V14 expense cancellation RLS alignment",()=>{
 it("allows cancellation of approved unpaid expenses only with authenticated actor fields",()=>{
  expect(expenseCancelMigration).toContain("'Approved'");
  expect(expenseCancelMigration).toContain("finance.manage");
  expect(expenseCancelMigration).toContain("cancelled_by=auth.uid()");
  expect(expenseCancelMigration).toContain("updated_by=auth.uid()");
 });
});

describe("V14 payroll preparer leave read policy",()=>{
 it("grants SELECT for payroll proration without adding a leave write policy",()=>{
  expect(payrollLeaveReadMigration).toContain("FOR SELECT TO authenticated");
  expect(payrollLeaveReadMigration).toContain("payroll.prepare");
  expect(payrollLeaveReadMigration).not.toMatch(/FOR (INSERT|UPDATE|DELETE)/i);
 });
});

const invoiceLineSyncMigration=fs.readFileSync(
  new URL("../supabase/migrations/20261202122000_sync_draft_invoice_lines.sql", import.meta.url),
  "utf8"
);
describe("V14 atomic draft invoice line replacement",()=>{
 it("uses SECURITY INVOKER, finance.manage and expected-version checks",()=>{
  expect(invoiceLineSyncMigration).toContain("SECURITY INVOKER");
  expect(invoiceLineSyncMigration).toContain("finance.manage");
  expect(invoiceLineSyncMigration).toContain("v_invoice.version<>p_expected_version");
  expect(invoiceLineSyncMigration).toContain("status<>'Draft'");
 });
 it("validates line counts, quantities, discounts and tax before replacing lines",()=>{
  expect(invoiceLineSyncMigration).toContain("jsonb_array_length(p_lines)>100");
  expect(invoiceLineSyncMigration).toContain("v_quantity<=0");
  expect(invoiceLineSyncMigration).toContain("v_discount>v_gross");
  expect(invoiceLineSyncMigration).toContain("v_tax_rate>100");
 });
});

const payrollApprovalPermissionMigration=fs.readFileSync(
  new URL("../supabase/migrations/20261202140000_payroll_access_guards.sql", import.meta.url),
  "utf8"
);
describe("V14 payroll first-level approval permission parity",()=>{
 it("allows payroll.approve or payroll.approve_l1 for level one, but payroll.approve for final level",()=>{
  expect(payrollApprovalPermissionMigration).toContain("v_required_permission:=case when v.required_approvals=2 and v_level=1 then");
  expect(payrollApprovalPermissionMigration).toContain("'payroll.approve_l1'");
  expect(payrollApprovalPermissionMigration).toContain("AND NOT public.elitext_has_permission(p_organization_id,'payroll.approve')");
  expect(payrollApprovalPermissionMigration).toContain("ELSIF NOT public.elitext_has_permission(p_organization_id,'payroll.approve')");
  expect(payrollApprovalPermissionMigration).toContain("SECURITY INVOKER");
 });
});

const consentTriggerAclMigration=fs.readFileSync(
  new URL("../supabase/migrations/20261202123000_revoke_consent_trigger_function_execute.sql", import.meta.url),
  "utf8"
);
describe("V14 consent audit trigger execution boundary",()=>{
 it("revokes direct API execution while leaving PostgreSQL trigger invocation intact",()=>{
  expect(consentTriggerAclMigration).toContain("FROM PUBLIC,anon,authenticated");
 });
});
