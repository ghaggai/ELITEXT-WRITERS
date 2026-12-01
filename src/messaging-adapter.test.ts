import {describe,it,expect} from "vitest";
import fs from "node:fs";

const read=(path:string)=>fs.readFileSync(new URL(path,import.meta.url),"utf8");
const migration=read("../supabase/migrations/20261201000300_messaging_campaigns.sql");
const dispatch=read("../supabase/functions/_shared/dispatch.ts");
const userFunction=read("../supabase/functions/dispatch-message/index.ts");
const scheduled=read("../supabase/functions/scheduled-dispatch/index.ts");
const queueCampaign=read("../supabase/functions/queue-campaign/index.ts");
const webCampaigns=read("./web/Campaigns.tsx");
const webConsent=read("./web/Consent.tsx");
const webCloud=read("./web/cloud.ts");
const config=read("../supabase/config.toml");
const webhookMigration=read("../supabase/migrations/20261201000400_messaging_webhooks.sql");
const metaWebhook=read("../supabase/functions/meta-webhook/index.ts");
const brevoWebhook=read("../supabase/functions/brevo-webhook/index.ts");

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
  expect(dispatch).toContain("will not be retried automatically");
  expect(dispatch).toContain("api-key");
  expect(dispatch).toContain("graph.facebook.com/");
 });
 it("queues campaigns only for segmented contacts with exact active channel consent",()=>{
  expect(queueCampaign).toContain("client_ids");
  expect(queueCampaign).toContain("country");
  expect(queueCampaign).toContain("consent_status");
  expect(queueCampaign).toContain("opted_out_at");
  expect(queueCampaign).toContain("idempotency_key");
  expect(queueCampaign).toContain("dry_run");
  expect(queueCampaign).toContain(".range(offset, offset + pageSize - 1)");
  expect(queueCampaign).toContain("consentPage");
  expect(queueCampaign).toContain("queuedCount");
  expect(queueCampaign).toContain("Access-Control-Allow-Origin");
 });
 it("provides browser campaign preview/queue controls and an auditable consent register",()=>{
  expect(webCampaigns).toContain("Preview audience");
  expect(webCampaigns).toContain("Queue campaign");
  expect(webConsent).toContain("Evidence reference");
  expect(webConsent).toContain("opted_out");
  expect(webCloud).toContain("webQueueCampaign");
  expect(webCloud).toContain("webSaveConsent");
  expect(webCloud).toContain("async function allRows");
  expect(webCloud).toContain("offset="+ "offset");
 });
 it("configures authenticated campaign functions and cron-only scheduled dispatch",()=>{
  expect(config).toContain("[functions.queue-campaign]");
  expect(config).toContain("verify_jwt = true");
  expect(config).toContain("[functions.scheduled-dispatch]");
  expect(config).toContain("verify_jwt = false");
 });
 it("verifies Meta webhook signatures and processes WhatsApp STOP and delivery statuses",()=>{
  expect(metaWebhook).toContain("META_APP_SECRET");
  expect(metaWebhook).toContain("x-hub-signature-256");
  expect(metaWebhook).toContain("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  expect(metaWebhook).toContain("stopWords");
  expect(metaWebhook).toContain('consent_status: "opted_out"');
  expect(metaWebhook).toContain("provider_status: providerStatus");
  expect(webhookMigration).toContain("provider_status_at");
  expect(webhookMigration).toContain("elitext_consent_events");
  expect(webhookMigration).toContain("trg_elitext_log_consent_event");
  expect(webhookMigration).toContain("elitext_log_consent_event");
  expect(webhookMigration).toContain("alter column updated_by drop not null");
 });
 it("authenticates Brevo callbacks with a secret and records unsubscribes and delivery states",()=>{
  expect(brevoWebhook).toContain("BREVO_WEBHOOK_SECRET");
  expect(brevoWebhook).toContain("unsubscribed");
  expect(brevoWebhook).toContain("hardbounce");
  // Brevo transactional events use underscores (hard_bounce), so names are normalised first.
  expect(brevoWebhook).toContain('.replace(/_/g, "")');
  expect(brevoWebhook).toContain("provider_status: providerStatus");
  expect(brevoWebhook).toContain('consent_source: "brevo_" + kind');
  expect(dispatch).toContain('tags: ["elitext:" + message.id]');
  expect(config).toContain("[functions.meta-webhook]");
  expect(config).toContain("[functions.brevo-webhook]");
 });
 it("protects scheduled dispatch with a server-only cron secret and bounded batches",()=>{
  expect(scheduled).toContain("ELITEXT_CRON_SECRET");
  expect(scheduled).toContain("x-elitext-cron-secret");
  expect(scheduled).toContain(".limit(50)");
 });
});
