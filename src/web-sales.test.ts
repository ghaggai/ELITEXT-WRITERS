import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const cloud=read("./web/cloud.ts");
const workspace=read("./web/SalesWorkspace.tsx");
const app=read("./web/App.tsx");
const schema=read("../supabase/migrations/20261202083920_core_cloud_data.sql");
const desktop=read("./cloud.ts");
const conflictUi=read("./App.tsx");

describe("V3.11 browser sales workspace",()=>{
 it("loads the full safe lead and order fields from the organisation-scoped cloud tables",()=>{
  expect(cloud).toContain("estimated_value_cents,stage,owner_label,next_follow_up,notes,lost_reason,converted_client_id,version");
  expect(cloud).toContain("client_id,title,service_id,service_name_snapshot,pages,deadline,priority,status,pages_submitted,pages_approved,writer_notes,submitted_at,reviewed_at,reviewed_by,version");
  expect(schema).toContain("foreign key (organization_id, client_id)");
  expect(schema).toContain("foreign key (organization_id, service_id)");
 });
 it("creates leads and order headers with the signed-in user identity",()=>{
  expect(cloud).toContain("webCreateLead");
  expect(cloud).toContain("webCreateOrder");
  expect(cloud).toContain("updated_by:session.user.id");
  expect(workspace).toContain("webCreateLead(session,payload)");
  expect(workspace).toContain("webCreateOrder(session,payload)");
 });
 it("uses optimistic versions when editing cloud leads and orders",()=>{
  expect(cloud).toContain('&version=eq.');
  expect(cloud).toContain("Number(rows[0].version)!==version+1");
  expect(workspace).toContain("Number(editing.version)");
  expect(cloud).toContain("changed on another device");
 });
 it("keeps sensitive order instructions, writer assignment, writer rates and invoice values out of the browser",()=>{
  expect(workspace).not.toContain("writer_id");
  expect(workspace).not.toContain("rate_cents");
  expect(workspace).not.toContain("invoice_id");
  expect(workspace).toContain("Production assignments identify an organisation member and track workflow stages only");
  expect(workspace).toContain("Internal instructions, writer compensation, payroll and invoice values remain excluded");
  expect(schema).not.toContain("writer_id");
  expect(schema).not.toContain("writer_rate");
 });
 it("connects the browser editor and desktop cloud conflict resolution",()=>{
  expect(app).toContain('<SalesWorkspace key={active} session={session} section={active==="leads"?"leads":"orders"}/>');
  expect(desktop).toContain("syncSalesEntity");
  expect(desktop).toContain("resolveCloudSyncConflict");
  expect(conflictUi).toContain("CloudSyncConflicts");
  expect(conflictUi).toContain('resolve(row,"local")');
  expect(conflictUi).toContain('resolve(row,"cloud")');
 });
});
