import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const app=read("./web/App.tsx");
const navigation=read("./web/navigation.ts");
const cloud=read("./web/cloud.ts");
const workspace=read("./web/AdminWorkspace.tsx");
const migration=read("../supabase/migrations/20261202093026_web_finance_hr.sql");
const paymentFix=read("../supabase/migrations/20261202093440_finance_payment_audit_trigger.sql");
const team=read("./web/TeamAccess.tsx");
const sales=read("./web/SalesWorkspace.tsx");
const security=read("./security.ts");
const instructions=read("../supabase/migrations/20261202094233_order_instructions.sql");
const instructionGuard=read("../supabase/migrations/20261202094329_order_instruction_membership_guard.sql");
const financeHrAudit=read("../supabase/migrations/20261202094613_finance_hr_decision_audit.sql");

describe("V14 browser finance and people operations",()=>{
 it("routes finance and HR through permission-aware browser sections",()=>{
  expect(app).toContain('area="finance"');
  expect(app).toContain('area="people"');
  expect(navigation).toContain('"invoices.view"');
  expect(navigation).toContain('"payments.view"');
  expect(navigation).toContain('"hr.view"');
 });
 it("uses allow-listed organisation-scoped cloud tables and server-side row policies",()=>{
  expect(cloud).toContain('export type AdminTable=');
  expect(cloud).toContain('organization_id=eq.');
  expect(migration).toContain("enable row level security");
  expect(migration).toContain("elitext_has_permission(organization_id,'finance.manage')");
  expect(migration).toContain("elitext_has_permission(organization_id,'hr.manage')");
  expect(migration).not.toContain("service_role");
 });
 it("keeps invoice payments append-only and prevents currency mismatch and overpayment",()=>{
  expect(migration).toContain("Payment currency must match the invoice currency");
  expect(migration).toContain("Payment exceeds the outstanding invoice balance");
  expect(migration).toContain("grant select,insert on public.elitext_finance_payments");
  expect(paymentFix).toContain("security definer");
  expect(paymentFix).toContain("revoke all on function");
  expect(financeHrAudit).toContain("version bigint not null default 1");
  expect(financeHrAudit).toContain("reviewed_by=auth.uid()");
  expect(financeHrAudit).toContain("decided_by=auth.uid()");
 });
 it("provides invoices, payments, expenses, suppliers, employees and leave workflows",()=>{
  for(const name of ["elitext_finance_invoices","elitext_finance_payments","elitext_finance_expenses","elitext_finance_suppliers","elitext_hr_employees","elitext_hr_leave_requests"])expect(cloud).toContain(name);
  for(const label of ["Invoices","Payments","Expenses","Suppliers","Employees","Leave requests"])expect(workspace).toContain(label);
  expect(workspace).toContain("webAdminCreate(session,\"elitext_finance_payments\"");
  expect(workspace).toContain('decideLeave(row,"Approved")');
 });
 it("exposes finance and HR capabilities only through explicit staff permission grants",()=>{
  for(const permission of ['"invoices.view"','"payments.view"','"expenses.view"','"hr.view"','"hr.edit"'])expect(security).toContain(permission);
  expect(team).toContain("const options=PERMS.map");
  expect(cloud).toContain("elitext_member_profiles");
  expect(sales).toContain("m.display_name");
 });
 it("provides private order instructions only to owners and the active assigned staff member",()=>{
  expect(sales).toContain("webOrderInstructions");
  expect(sales).toContain("webSaveOrderInstructions");
  expect(instructions).toContain("order_instructions_read");
  expect(instructions).toContain("w.assigned_to=auth.uid()");
  expect(instructionGuard).toContain("m.active");
  expect(instructionGuard).toContain("char_length(instructions)<=12000");
 });
 it("registers Owner's Pay once and clears its browser state on sign-out",()=>{
  expect((app.match(/import OwnerPayWorkspace/g)||[])).toHaveLength(1);
  expect(app).toContain("owner:[]");
  expect(app).toContain('active!=="owner"');
 });
 it("limits finance summary totals to staff with the complete read permissions",()=>{
  for(const permission of ['permissions.includes("invoices.view")','permissions.includes("payments.view")','permissions.includes("expenses.view")'])expect(workspace).toContain(permission);
  expect(workspace).toContain("financeSummary");
 });
 it("does not let assigned staff fetch the admin-only order lifecycle event feed",()=>{
  expect(sales).toContain('canViewHistory?webOrderEvents(session,row.id):Promise.resolve([])');
 });
});
