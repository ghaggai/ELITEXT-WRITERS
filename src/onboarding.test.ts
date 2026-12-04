import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const migration=read("../supabase/migrations/20261201000500_client_onboarding.sql");
const createLink=read("../supabase/functions/create-onboarding-link/index.ts");
const form=read("../supabase/functions/onboarding-form/index.ts");
const submit=read("../supabase/functions/submit-onboarding/index.ts");
const document=read("../supabase/functions/onboarding-document/index.ts");
const page=read("./web/onboard.tsx");
const html=read("../onboard.html");
const manager=read("./web/OnboardingManager.tsx");
const vite=read("../vite.config.ts");

describe("V3.11 secure client onboarding",()=>{
 it("uses hashed one-time tokens, expiry and organisation-scoped RLS",()=>{
  expect(migration).toContain("token_hash text not null unique");
  expect(migration).toContain("expires_at");
  expect(migration).toContain("status in ('open','processing','used','revoked')");
  expect(migration).toContain("enable row level security");
  expect(migration).toContain("public=false");
  expect(createLink).toContain("crypto.getRandomValues");
  expect(createLink).toContain('role",["owner","admin"]');
  expect(createLink).toContain("ELITEXT_WEB_BASE_URL");
 });
 it("exposes only minimal public form details and consumes the token once",()=>{
  expect(form).toContain("token_hash");
  expect(form).toContain('form.status!=="open"');
  expect(form).toContain("client_name:client.name");
  expect(submit).toContain('status:"processing"');
  expect(submit).toContain('status:"used"');
  expect(submit).toContain("15*60*1000");
  expect(submit).toContain('.lt("processing_at",staleBefore)');
  expect(submit).toContain("Cache-Control");
  expect(submit).toContain("preferred_contact===\"email\"");
  expect(submit).toContain("Number.isNaN(Date.parse");
 });
 it("validates uploads and stores documents in private organisation storage",()=>{
  expect(submit).toContain("files.length>5");
  expect(submit).toContain("10485760");
  expect(submit).toContain("26214400");
  expect(submit).toContain("elitext-client-documents");
  expect(submit).toContain("application/pdf");
  expect(submit).toContain("image/png");
  expect(submit).toContain("item.slice(0,8)");
  expect(submit).toContain("fileSignatures[item.type]");
  expect(submit).toContain("storage_path");
  expect(submit).not.toContain('.from("elitext_clients").update');
 });
 it("limits document downloads to owner/admin and short-lived signed URLs",()=>{
  expect(document).toContain('.in("role",["owner","admin"])');
  expect(document).toContain("createSignedUrl(document.storage_path,60)");
  expect(document).toContain("expires_in_seconds:60");
 });
 it("builds a standalone public onboarding page and owner/admin review workspace",()=>{
  expect(page).toContain("/functions/v1/onboarding-form");
  expect(page).toContain("/functions/v1/submit-onboarding");
  expect(html).toContain("no-referrer");
  expect(page).toContain('data.append("documents"');
  expect(manager).toContain("Create secure link");
  expect(manager).toContain("Approve");
  expect(manager).toContain("Get download link");
  expect(manager).toContain("Revoke");
  expect(manager).toContain("webRevokeOnboardingForm");
  expect(vite).toContain('onboarding:page("onboard.html")');
 });
});
