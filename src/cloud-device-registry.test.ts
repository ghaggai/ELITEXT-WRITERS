import {describe,it,expect} from "vitest";
import fs from "node:fs";

const desktop=fs.readFileSync(new URL("./cloud.ts",import.meta.url),"utf8");
const desktopApp=fs.readFileSync(new URL("./App.tsx",import.meta.url),"utf8");
const web=fs.readFileSync(new URL("./web/cloud.ts",import.meta.url),"utf8");
const webApp=fs.readFileSync(new URL("./web/App.tsx",import.meta.url),"utf8");
const migration=fs.readFileSync(new URL("../supabase/migrations/20261202084004_shared_device_registry.sql",import.meta.url),"utf8");
const orderAudit=fs.readFileSync(new URL("../supabase/migrations/20261201000900_order_lifecycle_audit.sql",import.meta.url),"utf8");
const staffAccess=fs.readFileSync(new URL("../supabase/migrations/20261201001000_staff_read_only_web_access.sql",import.meta.url),"utf8");
const teamWorkflow=fs.readFileSync(new URL("../supabase/migrations/20261201001100_team_permissions_order_workflow.sql",import.meta.url),"utf8");
const desktopAuth=fs.readFileSync(new URL("./shared/cloud-auth.ts",import.meta.url),"utf8");
const webAuth=fs.readFileSync(new URL("./shared/cloud-auth.ts",import.meta.url),"utf8");

describe("V14.0 shared desktop and browser identity",()=>{
 it("routes desktop and web sign-in, refresh and sign-out through one shared Supabase auth module",()=>{
  expect(desktop).toContain('from "./shared/cloud-auth"');
  expect(web).toContain('from "../shared/cloud-auth"');
  expect(desktopAuth).toContain("export async function authenticateSupabase");
  expect(webAuth).toContain("export async function authenticateSupabase");
  expect(desktopAuth).toContain("export async function refreshSupabaseSession");
  expect(desktopAuth).toContain("export async function signOutSupabase");
 });
 it("registers desktop and browser installations against the same organisation and authenticated user",()=>{
  expect(desktop).toContain('platform:"desktop"');
  expect(desktop).toContain('organization_id:membership.organization_id');
  expect(desktop).toContain('user_id:session.user.id');
  expect(web).toContain('platform:"web"');
  expect(web).toContain('organization_id:session.organizationId');
  expect(web).toContain('user_id:session.user.id');
 });
 it("uses a stable browser installation ID and the existing durable desktop device ID",()=>{
  expect(web).toContain('localStorage.getItem("elitext.web.device-id.v1")');
  expect(web).toContain('localStorage.setItem("elitext.web.device-id.v1",created)');
  expect(desktop).toContain('export async function cloudDeviceId()');
  expect(desktop).toContain("sync_metadata WHERE key='cloud_device_id'");
 });
 it("keeps desktop sync active while signed in and resumes after network recovery",()=>{
  expect(desktopApp).toContain("window.setInterval(sync,30000)");
  expect(desktopApp).toContain('window.addEventListener("online",onOnline)');
  expect(desktopApp).toContain("Cloud.syncOperationalRecords(250)");
 });
 it("refreshes browser cloud data periodically without replacing an open edit form",()=>{
  const master=fs.readFileSync(new URL("./web/MasterDataWorkspace.tsx",import.meta.url),"utf8");
  const sales=fs.readFileSync(new URL("./web/SalesWorkspace.tsx",import.meta.url),"utf8");
  expect(master).toContain("window.setInterval(()=>{void load()},15000)");
  expect(sales).toContain("window.setInterval(()=>{void load()},15000)");
  expect(master).toContain("if(showForm)return");
  expect(sales).toContain("if(showForm)return");
 });
 it("shows organisation identity and the last desktop check-in in the browser",()=>{
  expect(web).toContain("webOrganizationSummary");
  expect(web).toContain("webDeviceRows");
  expect(webApp).toContain("organizationName");
  expect(webApp).toContain("Desktop last active");
 });
 it("restricts device visibility and writes to authenticated active organisation members",()=>{
  expect(migration).toContain("alter table public.elitext_devices enable row level security");
  expect(migration).toContain("user_id = auth.uid()");
  expect(migration).toContain("m.active");
  expect(migration).toContain("primary key (organization_id, device_id)");
  expect(migration).not.toMatch(/grant .* to anon/i);
 });
 it("supports first-time shared workflow creation with version zero and later optimistic updates",()=>{
  expect(desktop).toContain("Number.isSafeInteger(expectedVersion)||expectedVersion<0");
  expect(desktop).toContain("Synchronise the order and its client first");
  expect(desktop).toContain("export type CloudOrderWorkflowEvent={id:string");
  expect(desktopApp).toContain("workflow||{notCreated:true}");
  expect(desktopApp).toContain("data.notCreated?0:data.version");
  expect(desktopApp).toContain("permissions.includes(\"orders.view_all\")");
  expect(desktopApp).toContain("data.assigned_to===ownCloudUser");
  expect(desktopApp).toContain("!data.notCreated");
 });
 it("integrates desktop order detail with the shared cloud staff workflow without replacing local writer assignment",()=>{
  expect(desktop).toContain("export async function cloudOrderWorkflow(");
  expect(desktop).toContain("localCloudRecordMap(\"order\",localOrderId)");
  expect(desktop).toContain("/rpc/elitext_assign_order");
  expect(desktop).toContain("/rpc/elitext_update_order_stage");
  expect(desktop).toContain("expectedVersion");
  expect(desktopApp).toContain("function SharedCloudWorkflow({orderId}:{orderId:number})");
  expect(desktopApp).toContain("<SharedCloudWorkflow orderId={id}/>");
  expect(desktopApp).toContain("Local writer assignment remains separate");
  expect(desktop).toContain("Synchronise the order and its client first");
 });
 it("surfaces the same connected-device list in desktop cloud settings",()=>{
  expect(desktop).toContain("export async function listCloudDevices()");
  expect(desktopApp).toContain("Cloud.listCloudDevices()");
  expect(desktopApp).toContain("Connected Elitext devices");
 });

 it("records order creation, status changes and edits in a server-generated append-only audit trail",()=>{
  const audit=fs.readFileSync(new URL("../supabase/migrations/20261201000900_order_lifecycle_audit.sql",import.meta.url),"utf8");
  expect(audit).toContain("create table if not exists public.elitext_order_events");
  expect(audit).toContain("security definer");
  expect(audit).toContain("revoke all on function public.elitext_record_order_event() from public, anon, authenticated");
  expect(audit).toContain("after insert or update on public.elitext_orders");
  expect(audit).toContain("auth.uid()");
  expect(audit).toContain("grant select on public.elitext_order_events to authenticated");
  expect(audit).not.toMatch(/grant .* (insert|update|delete).*elitext_order_events/i);
  expect(audit).toContain("m.role in ('owner','admin')");
 });
 it("grants staff read-only access to operational tables without write or audit access",()=>{
  expect(staffAccess).toContain("v_table || '_staff_select'");
  for(const table of ["elitext_clients","elitext_services","elitext_leads","elitext_orders"])expect(staffAccess).toContain("'"+table+"'");
  expect(staffAccess).toContain("m.role = ''staff''");
  expect(staffAccess).toContain("m.active = true");
  expect(staffAccess).toContain("grant select on public.elitext_clients");
  expect(staffAccess).not.toMatch(/grant .* (insert|update|delete).*elitext_(clients|services|leads|orders)/i);
  expect(staffAccess).not.toContain("elitext_order_events");
 });
 it("enables staff sign-in but keeps browser management controls hidden",()=>{
  const master=fs.readFileSync(new URL("./web/MasterDataWorkspace.tsx",import.meta.url),"utf8");
  const sales=fs.readFileSync(new URL("./web/SalesWorkspace.tsx",import.meta.url),"utf8");
  expect(web).toContain('["owner","admin","staff"]');
  expect(webApp).toContain("visibleWebGroups(session,permissions)");
  expect(webApp).toContain("WEB_SECTIONS");
  expect(master).toContain('permissions.includes("clients.edit")');
  expect(sales).toContain('permissions.includes("sales.edit")');
  expect(sales).toContain('permissions.includes("orders.edit")');
 });
 it("enforces per-member order capabilities in the database",()=>{
  expect(teamWorkflow).toContain("create table if not exists public.elitext_member_permissions");
  expect(teamWorkflow).toContain("orders.view_all");
  expect(teamWorkflow).toContain("orders.assign");
  expect(teamWorkflow).toContain("orders.update_stage");
  expect(teamWorkflow).toContain("public.elitext_has_permission");
  expect(teamWorkflow).toContain("admins and order assigners read organisation memberships");
  expect(teamWorkflow).toContain("public.elitext_is_org_admin(organization_id)");
  expect(teamWorkflow).toContain("p_expected_version is null");
  expect(teamWorkflow).toContain("The order is already at this production stage");
  expect(teamWorkflow).toContain("as $");
  expect(teamWorkflow).toContain("granted_by=auth.uid()");
  expect(teamWorkflow).toContain("revoke all on public.elitext_member_permissions from anon,authenticated");
 });
 it("keeps production assignment tenant scoped and limits staff to their own assignments",()=>{
  expect(teamWorkflow).toContain("foreign key (organization_id,assigned_to)");
  expect(teamWorkflow).toContain("You may only assign orders already assigned to you");
  expect(teamWorkflow).toContain("assigned_to=auth.uid()");
  expect(teamWorkflow).toContain("orders.view_all");
  expect(teamWorkflow).toContain("elitext_assign_order");
  expect(teamWorkflow).toContain("elitext_update_order_stage");
 });
 it("enforces legal production transitions, pause/resume and optimistic workflow versions",()=>{
  expect(teamWorkflow).toContain("Invalid production-stage transition");
  expect(teamWorkflow).toContain("Resume a paused order at its previous production stage");
  expect(teamWorkflow).toContain("v_old.version<>p_expected_version");
  expect(teamWorkflow).toContain("Delivered orders cannot be moved back into production");
  expect(teamWorkflow).toContain("elitext_order_workflow_events");
 });
 it("exposes team capability administration and workflow actions in the browser",()=>{
  const team=fs.readFileSync(new URL("./web/TeamAccess.tsx",import.meta.url),"utf8");
  const sales=fs.readFileSync(new URL("./web/SalesWorkspace.tsx",import.meta.url),"utf8");
  const cloud=fs.readFileSync(new URL("./web/cloud.ts",import.meta.url),"utf8");
  const app=fs.readFileSync(new URL("./web/App.tsx",import.meta.url),"utf8");
  expect(team).toContain("webSetMemberPermission");
  expect(team).toContain("const options=PERMS.map");
  expect(team).toContain("webSetMemberPermission");
  expect(app).toContain("<TeamAccess session={session}/>");
  expect(sales).toContain("webAssignOrder");
  expect(sales).toContain("webUpdateOrderStage");
  expect(sales).toContain("webOrderWorkflowEvents");
  expect(cloud).toContain("/rpc/elitext_assign_order");
  expect(cloud).toContain("/rpc/elitext_update_order_stage");
 });
 it("lets the browser inspect shared order history without exposing order instructions",()=>{
  const webCloud=fs.readFileSync(new URL("./web/cloud.ts",import.meta.url),"utf8");
  const sales=fs.readFileSync(new URL("./web/SalesWorkspace.tsx",import.meta.url),"utf8");
  expect(webCloud).toContain("export async function webOrderEvents");
  expect(webCloud).toContain("elitext_order_events");
  expect(sales).toContain("Order history");
  expect(sales).toContain("Append-only cloud audit trail");
 });
});
