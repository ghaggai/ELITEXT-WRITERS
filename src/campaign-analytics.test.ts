import {describe,it,expect} from "vitest";
import fs from "node:fs";
const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const ui=read("./web/Campaigns.tsx");
const cloud=read("./web/cloud.ts");
const retry=read("../supabase/functions/retry-failed-message/index.ts");
const dispatch=read("../supabase/functions/_shared/dispatch.ts");
const migration=read("../supabase/migrations/20261202083957_message_retry_audit.sql");
const config=read("../supabase/config.toml");
const workflow=read("../.github/workflows/v311-validation.yml");

describe("V3.11 campaign delivery analytics and safe manual retry",()=>{
 it("loads per-campaign queue and provider delivery results",()=>{
  expect(cloud).toContain("webCampaignMessages");
  expect(cloud).toContain("provider_status,provider_status_at");
  expect(ui).toContain("Campaign results:");
  expect(ui).toContain("Opened / read");
  expect(ui).toContain("Failed at provider");
  expect(ui).toContain("provider_status");
 });
 it("allows retry only for confirmed failed records with consent and a bounded attempt count",()=>{
  expect(retry).toContain('message.status!=="failed"');
  expect(retry).toContain("attempt_count||0)>=3");
  expect(retry).toContain('consent.consent_status!=="opted_in"||consent.opted_out_at');
  expect(retry).toContain('status:"queued"');
  expect(retry).toContain("last_retry_by:authData.user.id");
  expect(ui).toContain('message.status==="failed"?');
  expect(ui).toContain('message.status==="unknown"?"Do not retry"');
  expect(dispatch).toContain('status: "unknown"');
 });
 it("records who and when manually retried a message and validates the function in CI",()=>{
  expect(migration).toContain("last_retry_at");
  expect(migration).toContain("last_retry_by");
  expect(cloud).toContain("webRetryFailedMessage");
  expect(config).toContain("[functions.retry-failed-message]");
  expect(workflow).toContain("supabase/functions/retry-failed-message/index.ts");
 });
});
