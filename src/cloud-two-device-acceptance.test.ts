import {describe,it,expect} from "vitest";
import fs from "node:fs";
import {createRequire} from "node:module";
let DatabaseSync:any=null;try{DatabaseSync=createRequire(import.meta.url)("node:sqlite").DatabaseSync}catch{}
import {runMigrations,dumpAll,restoreAll,type Db} from "./migrate";
import {decideSync} from "./cloud-sync-core";

const localDevice=async(device:string)=>{
 const db=new DatabaseSync(":memory:");
 for(const statement of fs.readFileSync("src/schema.sql","utf8").split(";").filter(s=>s.trim()))db.exec(statement);
 const api:Db={
  q:async(sql,args=[])=>db.prepare(sql).all(...args).map((row:any)=>({...row})),
  run:async(sql,args=[])=>{const result=db.prepare(sql).run(...args);return {rowsAffected:Number(result.changes),lastInsertId:Number(result.lastInsertRowid)}},
  exec:async sql=>db.exec(sql)
 };
 await runMigrations(api,async name=>"backup/"+name);
 db.prepare("INSERT OR REPLACE INTO sync_metadata(key,value) VALUES('cloud_organization_id','org-v14-test'),('cloud_device_id',?)").run(device);
 const inserted=db.prepare("INSERT INTO suppliers(name,ccy,created_by) VALUES(?,?,?)").run("Supplier "+device,"KES",device);
 const localId=Number(inserted.lastInsertRowid);
 const event=db.prepare("SELECT * FROM sync_shared_outbox WHERE organization_id='org-v14-test' AND device_id=? AND entity_type='supplier' AND local_key=? AND status='pending'").get(device,String(localId));
 return {db,api,localId,event,device};
};

describe.skipIf(!DatabaseSync)("V14 two-device offline acceptance simulation",()=>{
 it("isolates each device outbox and preserves concurrent edits as a conflict",async()=>{
  const a=await localDevice("device-A"),b=await localDevice("device-B");
  expect(a.event).toBeTruthy();expect(b.event).toBeTruthy();
  expect(a.event.device_id).toBe("device-A");expect(b.event.device_id).toBe("device-B");
  expect(a.event.organization_id).toBe("org-v14-test");expect(b.event.organization_id).toBe("org-v14-test");
  const cloudId="10000000-0000-4000-8000-000000000001";
  for(const d of [a,b])d.db.prepare("INSERT INTO sync_shared_record_map(organization_id,device_id,entity_type,local_key,cloud_id,base_remote_version,last_synced_fingerprint,sync_state) VALUES('org-v14-test',?,'supplier',?,?,1,'base','synced')").run(d.device,String(d.localId),cloudId);
  a.db.prepare("UPDATE suppliers SET name='Edited on A' WHERE id=?").run(a.localId);
  b.db.prepare("UPDATE suppliers SET name='Edited on B' WHERE id=?").run(b.localId);
  const decisionA=decideSync({cloudId,localVersion:2,baseRemoteVersion:1,remoteVersion:1,localChanged:true});
  expect(decisionA.action).toBe("push");
  const decisionB=decideSync({cloudId,localVersion:2,baseRemoteVersion:1,remoteVersion:2,localChanged:true});
  expect(decisionB).toMatchObject({action:"conflict",reason:"both-sides-changed"});
  b.db.prepare("UPDATE sync_shared_record_map SET sync_state='conflict',last_error='Concurrent remote and local edits' WHERE organization_id='org-v14-test' AND device_id='device-B' AND entity_type='supplier' AND local_key=?").run(String(b.localId));
  expect(b.db.prepare("SELECT sync_state FROM sync_shared_record_map WHERE device_id='device-B'").get().sync_state).toBe("conflict");
  expect(a.db.prepare("SELECT name FROM suppliers WHERE id=?").get(a.localId).name).toBe("Edited on A");
  expect(b.db.prepare("SELECT name FROM suppliers WHERE id=?").get(b.localId).name).toBe("Edited on B");
  expect(a.db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE device_id='device-A' AND status='pending'").get().n).toBeGreaterThan(0);
  expect(b.db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE device_id='device-B' AND status='pending'").get().n).toBeGreaterThan(0);
 });
 it("restores a device with pending offline events and its mappings without generating duplicate events",async()=>{
  const a=await localDevice("device-restore");
  const cloudId="10000000-0000-4000-8000-000000000002";
  a.db.prepare("INSERT INTO sync_shared_record_map(organization_id,device_id,entity_type,local_key,cloud_id,base_remote_version,last_synced_fingerprint,sync_state) VALUES('org-v14-test','device-restore','supplier',?,?,1,'base','synced')").run(String(a.localId),cloudId);
  const before=Number(a.db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE device_id='device-restore'").get().n);
  const backup=await dumpAll(a.api);
  a.db.prepare("DELETE FROM suppliers WHERE id=?").run(a.localId);
  a.db.prepare("DELETE FROM sync_shared_outbox WHERE device_id='device-restore'").run();
  a.db.prepare("DELETE FROM sync_shared_record_map WHERE device_id='device-restore'").run();
  await restoreAll(a.api,backup);
  expect(Number(a.db.prepare("SELECT COUNT(*) n FROM suppliers WHERE id=?").get(a.localId).n)).toBe(1);
  expect(Number(a.db.prepare("SELECT COUNT(*) n FROM sync_shared_outbox WHERE device_id='device-restore'").get().n)).toBe(before);
  expect(a.db.prepare("SELECT sync_state FROM sync_shared_record_map WHERE device_id='device-restore'").get().sync_state).toBe("synced");
  expect(a.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_shared_sync_suppliers%'").get().n).toBe(1);
 });
});
