import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function constantEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const statusMap: Record<string, string> = {
  delivered: "delivered", opened: "opened", click: "clicked", hardbounce: "hard_bounce",
  softbounce: "soft_bounce", blocked: "blocked", spam: "spam", unsubscribed: "unsubscribed",
  uniqueopened: "opened", invalidemail: "invalid_email", error: "error",
};
// ts_event is UTC epoch seconds. The "date" string has no timezone, so it is only a fallback.
function eventTime(event: any): string {
  const fromEpoch = new Date(Number(event.ts_event) * 1000);
  if (Number(event.ts_event) > 0 && !Number.isNaN(fromEpoch.getTime())) return fromEpoch.toISOString();
  const fromDate = new Date(event.date || Date.now());
  return Number.isNaN(fromDate.getTime()) ? new Date().toISOString() : fromDate.toISOString();
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const expected = Deno.env.get("BREVO_WEBHOOK_SECRET");
  const supplied = new URL(request.url).searchParams.get("secret") || "";
  if (!expected || !constantEqual(expected, supplied)) return json({ error: "Forbidden." }, 403);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Server configuration is incomplete." }, 500);
  let events: any[];
  try {
    const payload = await request.json();
    events = Array.isArray(payload) ? payload : [payload];
  } catch { return json({ error: "Invalid JSON payload." }, 400); }
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  let updated = 0, optOuts = 0;
  for (const event of events) {
    // Transactional webhooks send "hard_bounce"; marketing webhooks send "hardBounce".
    const kind = String(event.event || "").toLowerCase().replace(/_/g, "");
    const providerStatus = statusMap[kind];
    // Some events carry a "tags" array, others a "tag" string that may itself be JSON.
    const tagText = JSON.stringify([event.tags ?? null, event.tag ?? null]);
    const messageId = tagText.match(/elitext:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)?.[1] || "";
    const at = eventTime(event);
    if (providerStatus && messageId) {
      const { error } = await admin.from("elitext_message_queue").update({
        provider_status: providerStatus, provider_status_at: at,
        ...(kind === "hardbounce" || kind === "blocked" || kind === "spam" || kind === "invalidemail" || kind === "error" ? { last_error: String(event.reason || kind).slice(0, 500) } : {}),
      }).eq("id", messageId);
      if (error) return json({ error: "Could not save Brevo delivery status." }, 500);
      updated++;
    }
    if (["unsubscribed", "spam", "hardbounce"].includes(kind)) {
      const email = String(event.email || "").trim();
      if (!email) continue;
      const { data: consents, error } = await admin.from("elitext_contact_consents")
        .select("id,organization_id,client_id,contact_value")
        .eq("channel", "email").ilike("contact_value", email.replace(/[\\%_]/g, "\\$&")).eq("consent_status", "opted_in");
      if (error) return json({ error: "Could not load email consent records." }, 500);
      for (const consent of consents || []) {
        const { error: updateError } = await admin.from("elitext_contact_consents").update({
          consent_status: "opted_out", opted_out_at: at, updated_by: null, updated_at: at,
          consent_source: "brevo_" + kind, evidence_reference: String(event["message-id"] || event.id || "").slice(0, 500) || null,
        }).eq("id", consent.id);
        if (updateError) return json({ error: "Could not apply email opt-out." }, 500);
        optOuts++;
      }
    }
  }
  return json({ received: true, delivery_status_updates: updated, opt_outs_applied: optOuts });
});
