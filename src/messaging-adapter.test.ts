import {describe,it,expect} from "vitest";
import fs from "node:fs";

const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const migration=read("../supabase/migrations/20261201000300_messaging_campaigns.sql");
const dispatch=read("../supabase/functions/_shared/dispatch.ts");
const userFunction=read("../supabase/functions/dispatch-message/index.ts");
const scheduled=read("../supabase/functions/scheduled-dispatch/index.ts");

describe("V3.11 server-side messaging safety",()=>{
 it("creates tenant-scoped campaigns, exact-recipient consent and a durable queue",()=>{
  expect(migration).toContain("public.elitext_campaigns");
  expect(migration).toContain("public.elitext_contact_consents");
  expect(migration).toContain("public.elitext_message_queue");
  expect(migration).toContain("unique (organization_id,idempotency_key)");
  expect(migration).toContain("enable row level security");
  expect(migration).toContain("grant select,insert on public.elitext_message_queue to authenticated");
  expect(migration).not.toContain("grant update on public.elitext_message_queue");
 });
 it("authenticates user-triggered dispatch and checks organisation owner/admin membership",()=>{
  expect(userFunction).toContain("auth.getUser()");
  expect(userFunction).toContain('.in("role", ["owner", "admin"])');
  expect(userFunction).toContain("memberships.some");
  expect(userFunction).toContain("SUPABASE_SERVICE_ROLE_KEY");
 });
 it("requires exact channel consent and approved WhatsApp templates",()=>{
  expect(dispatch).toContain('.eq("contact_value", message.recipient)');
  expect(dispatch).toContain('consent.consent_status !== "opted_in"');
  expect(dispatch).toContain("opted_out_at");
  expect(dispatch).toContain("approved template");
  expect(dispatch).toContain('type: "template"');
 });
 it("claims queue rows before sending and never auto-retries uncertain provider outcomes",()=>{
  expect(dispatch).toContain('.eq("status", "queued").select("*").maybeSingle()');
  expect(dispatch).toContain('status: "sending"');
  expect(dispatch).toContain('status: "unknown"');
  expect(dispatch).toContain("avoid accidental duplicate delivery");
  expect(dispatch).toContain("api-key");
  expect(dispatch).toContain("graph.facebook.com/");
 });
 it("protects scheduled dispatch with a server-only cron secret and bounded batches",()=>{
  expect(scheduled).toContain("ELITEXT_CRON_SECRET");
  expect(scheduled).toContain("x-elitext-cron-secret");
  expect(scheduled).toContain(".limit(50)");
 });
});
