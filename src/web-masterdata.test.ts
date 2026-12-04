import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const cloud=read("./web/cloud.ts");
const workspace=read("./web/MasterDataWorkspace.tsx");
const app=read("./web/App.tsx");
const schema=read("../supabase/migrations/20261202083920_core_cloud_data.sql");

describe("V3.11 browser client and service master data",()=>{
 it("loads versioned, non-financial client and service fields",()=>{
  expect(cloud).toContain("onboarded_on,notes,version,updated_at");
  expect(cloud).toContain("active,version,updated_at");
  expect(schema).toContain("client_type in ('Individual','Business','Institution','Other')");
  expect(schema).toContain("unit in ('page','word','project','fixed','hour')");
 });
 it("creates and updates client/service records with optimistic concurrency",()=>{
  expect(cloud).toContain("webCreateClient");
  expect(cloud).toContain("webUpdateClient");
  expect(cloud).toContain("webCreateService");
  expect(cloud).toContain("webUpdateService");
  expect(cloud).toContain("version=eq.");
  expect(cloud).toContain("Number(rows[0].version)!==version+1");
  expect(cloud).toContain("Another client in this organisation already uses that email address");
  expect(cloud).toContain("A service with that name already exists in this organisation");
 });
 it("keeps billing details and service rates out of the browser forms",()=>{
  expect(workspace).not.toContain("billing_address");
  expect(workspace).not.toContain("tax_id");
  expect(workspace).not.toContain("rate_usd");
  expect(workspace).toContain("service/custom rates are intentionally excluded from browser editing");
 });
 it("connects master data editor to the browser app",()=>{
  expect(app).toContain("<MasterDataWorkspace key={active} session={session} section={active}/>");
  expect(workspace).toContain("webCreateClient(session,payload)");
  expect(workspace).toContain("webCreateService(session,payload)");
 });
});
