import {describe,it,expect} from "vitest";
import fs from "node:fs";

const migrations=fs.readFileSync(new URL("./v311-migrations.ts",import.meta.url),"utf8");
const backup=fs.readFileSync(new URL("./migrate.ts",import.meta.url),"utf8");

describe("V3.11 durable cloud mapping migration",()=>{
 it("adds a stable installation identity after sync metadata exists",()=>{
  expect(migrations).toContain("version:3016");
  expect(migrations).toContain("cloud_device_id");
  expect(migrations).toContain("INSERT OR IGNORE INTO sync_metadata");
 });
 it("stores organisation, device, entity, local and cloud identities with version state",()=>{
  for(const field of ["organization_id TEXT NOT NULL","device_id TEXT NOT NULL","entity_type TEXT NOT NULL","local_id INTEGER NOT NULL","cloud_id TEXT NOT NULL","base_remote_version INTEGER NOT NULL","last_synced_fingerprint TEXT NOT NULL","local_version INTEGER NOT NULL","sync_state TEXT NOT NULL"])
   expect(migrations).toContain(field);
  expect(migrations).toContain("PRIMARY KEY(organization_id,device_id,entity_type,local_id)");
 });
 it("limits mapping entity types to the approved first tranche",()=>{
  expect(migrations).toContain("entity_type IN('client','service','lead','order')");
 });
 it("includes mappings in local backup and restore",()=>{
  expect(backup).toContain('"sync_record_map"');
 });
});
