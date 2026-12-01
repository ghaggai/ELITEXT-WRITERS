import {describe,it,expect} from "vitest";
import {decideSync,cloudRecordPayload,validateCloudId} from "./cloud-sync-core";
describe("offline-first cloud sync conflict policy",()=>{
 it("creates without a mapping",()=>expect(decideSync({cloudId:null,localVersion:1,baseRemoteVersion:null,remoteVersion:null,localChanged:true})).toEqual({action:"create",reason:"no-cloud-mapping"}));
 it("pushes only if cloud version is unchanged",()=>expect(decideSync({cloudId:"x",localVersion:2,baseRemoteVersion:3,remoteVersion:3,localChanged:true})).toEqual({action:"push",reason:"remote-unchanged",expectedRemoteVersion:3}));
 it("pulls if local is unchanged",()=>expect(decideSync({cloudId:"x",localVersion:2,baseRemoteVersion:3,remoteVersion:4,localChanged:false})).toEqual({action:"pull",reason:"local-unchanged",remoteVersion:4}));
 it("surfaces simultaneous edits instead of last-write-wins",()=>expect(decideSync({cloudId:"x",localVersion:3,baseRemoteVersion:3,remoteVersion:4,localChanged:true})).toMatchObject({action:"conflict"}));
 it("recognises no changes",()=>expect(decideSync({cloudId:"x",localVersion:1,baseRemoteVersion:2,remoteVersion:2,localChanged:false})).toMatchObject({action:"noop"}));
 it("rejects missing versions for mapped records",()=>expect(()=>decideSync({cloudId:"x",localVersion:1,baseRemoteVersion:null,remoteVersion:null,localChanged:false})).toThrow());
 it("validates cloud UUIDs",()=>{expect(validateCloudId("a4b3d2c1-1234-4234-8234-123456789abc")).toBe(true);expect(validateCloudId("bad")).toBe(false)});
 it("normalises SQLite service active flags to cloud booleans",()=>{expect(cloudRecordPayload("service",{name:"Editing",unit:"page",active:1},"org","user").active).toBe(true);expect(cloudRecordPayload("service",{name:"Editing",unit:"page",active:0},"org","user").active).toBe(false)});
 it("normalises blank onboarding dates and keeps archived client tombstones stable",()=>{expect(cloudRecordPayload("client",{name:"A",onboarded:"",archived:1,created_at:"2026-01-02 10:00:00"},"org","user")).toMatchObject({onboarded_on:null,deleted_at:"2026-01-02 10:00:00"})});
 it("builds an allowlisted lead payload with mapped service and converted-client references",()=>{
  const p=cloudRecordPayload("lead",{number:"LD-01",name:"Prospect",est_value_cents:25000,stage:"Qualified",owner:"Sales",service_cloud_id:"svc-uuid",client_cloud_id:"client-uuid",writer_id:8}, "org","user");
  expect(p).toMatchObject({lead_number:"LD-01",estimated_value_cents:25000,owner_label:"Sales",service_id:"svc-uuid",converted_client_id:"client-uuid"});
  expect(p).not.toHaveProperty("writer_id");
 });
 it("excludes writer and financial fields from order payloads",()=>{const p=cloudRecordPayload("order",{number:"ELX-1",title:"Essay",pages:3,deadline:"2026-12-10",writer_id:9,rate_cents:5000,invoice_id:12},"org","user");expect(p).toMatchObject({organization_id:"org",updated_by:"user",order_number:"ELX-1"});expect(p).not.toHaveProperty("writer_id");expect(p).not.toHaveProperty("rate_cents");expect(p).not.toHaveProperty("invoice_id")});
});