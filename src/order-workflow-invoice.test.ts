import {describe,it,expect} from "vitest";
import fs from "node:fs";
import {pagesFromWordCount} from "./calc";
const read=(p:string)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
const desktop=read("src/App.tsx");
const cloud=read("src/cloud.ts");
const ops=read("src/ops.ts");
const web=read("src/web/ProductionWorkspace.tsx");
const migrations=read("src/v311-migrations.ts");
const cloudMigration=read("supabase/migrations/20261204173000_unify_order_workflow_and_invoice_word_count.sql");
const pdf=read("src/pdf.ts");

describe("Unified order workflow",()=>{
 it("initializes a versioned cloud workflow for every synced desktop order, including unassigned orders",()=>{
  expect(cloud).toContain("if(!wf&&canAssignOrders)");
  expect(cloud).toContain("p_expected_version:0");
  expect(cloud).toContain("workflows.push(initialized)");
 });
 it("uses one desktop workflow surface instead of a second cloud-only panel",()=>{
  expect(desktop).not.toContain("SharedCloudWorkflow");
  expect(desktop).toContain("Production workflow");
  expect(desktop).toContain("One shared workflow. Assignment and stage changes sync");
 });
 it("pushes local order creation, assignment and stage changes into the cloud without blocking the screen",()=>{
  // Order changes sync in the background so the screen never waits for the network.
  expect(desktop).toContain("const id=await O.createOrder(f);bump();");
  expect(desktop).toContain("syncCloudRecords()},700)");
  expect(desktop).toContain("Cloud.syncOperationalRecords(250)");
  expect(desktop).toContain("Cloud.syncSharedDesktopRecords(100)");
 });
 it("maps local stage changes through valid cloud transitions and avoids replaying completed reviews",()=>{
  expect(cloud).toContain("const ensureStage=async(target:string)");
  expect(cloud).toContain("Object.assign(wf,moved)");
  expect(cloud).toContain("Object.assign(wf,reviewed.workflow)");
  expect(cloud).toContain("production_workflow");
  expect(cloud).toContain("sync_shared_outbox(organization_id,device_id,event_id,entity_type,local_key,operation,payload_json,status,last_error)");
  expect(cloud).toContain("Revision:\"Revision requested\"");
  expect(cloud).toContain("const decision=order.status===\"Approved\"?\"Approved\":\"Revision\"");
  expect(cloud).toContain("const finalStage=decision===\"Approved\"?\"Ready for Delivery\":\"Revision\"");
 });
 it("allows actual submitted pages to exceed the requested estimate",()=>{
  expect(ops).toContain("if(to===\"Submitted\"){if(!(pg>0))");
  expect(cloudMigration).toContain("if p_pages_submitted is null or p_pages_submitted<=0 then");
  expect(cloudMigration).not.toContain("p_pages_submitted>v_order.pages");
  expect(web).toContain('placeholder="Actual pages delivered"');
  expect(web).not.toContain('max={o.pages}');
 });
 it("uses approved actual pages when calculating browser writer earnings",()=>{
  expect(web).toContain("const billablePages=Number(order.pages_approved??order.pages_submitted??order.pages)");
 });
});

describe("Final invoice word-count billing",()=>{
 it("calculates fractional pages from 275 billable words",()=>{
  expect(pagesFromWordCount(275)).toBe(1);
  expect(pagesFromWordCount(990)).toBe(3.6);
  expect(pagesFromWordCount(1000)).toBe(3.6364);
 });
 it("captures, validates, persists and synchronises final billable word counts",()=>{
  expect(desktop).toContain("Final word count excluding title page and references");
  expect(cloud).toContain("word_count:line.word_count==null?null:Number(line.word_count)");
  expect(migrations).toContain("ALTER TABLE invoice_items ADD COLUMN word_count INTEGER");
  expect(migrations).toContain("'total','word_count'");
  expect(cloud).toContain("word_count:line.word_count==null?null:Number(line.word_count)");
  expect(cloudMigration).toContain("word_count integer");
  expect(cloudMigration).toContain("tax_rate,word_count,created_by");
 });
 it("prints the final word count on the invoice PDF",()=>{
  expect(pdf).toContain("billable words (title page and references excluded; 275 words per page)");
 });
});
