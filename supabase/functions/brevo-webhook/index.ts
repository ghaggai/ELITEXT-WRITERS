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
};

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
    const kind = String(event.event || "").toLowerCase();
    const providerStatus = statusMap[kind];
    const tags = Array.isArray(event.tags) ? event.tags : typeof event.tag === "string" ? [event.tag] : [];
    const tag = tags.find((value: unknown) => typeof value === "string" && value.startsWith("elitext:"));
    const messageId = tag ? String(tag).slice("elitext:".length) : "";
    const at = event.date ? new Date(event.date).toISOString() : new Date().toISOString();
    if (providerStatus && messageId) {
      const { error } = await admin.from("elitext_message_queue").update({
        provider_status: providerStatus, provider_status_at: at,
        ...(kind === "hardbounce" || kind === "blocked" || kind === "spam" ? { last_error: String(event.reason || kind).slice(0, 500) } : {}),
      }).eq("id", messageId);
      if (error) return json({ error: "Could not save Brevo delivery status." }, 500);
      updated++;
    }
    if (["unsubscribed", "spam", "hardbounce"].includes(kind)) {
      const email = String(event.email || "").trim();
      if (!email) continue;
      const { data: consents, error } = await admin.from("elitext_contact_consents")
        .select("id,organization_id,client_id,contact_value")
        .eq("channel", "email").eq("contact_value", email).eq("consent_status", "opted_in");
      if (error) return json({ error: "Could not load email consent records." }, 500);
      for (const consent of consents || []) {
        const { error: updateError } = await admin.from("elitext_contact_consents").update({
          consent_status: "opted_out", opted_out_at: at, updated_by: null, updated_at: at,
        }).eq("id", consent.id);
        if (updateError) return json({ error: "Could not apply email opt-out." }, 500);
        const { error: eventError } = await admin.from("elitext_consent_events").insert({
          organization_id: consent.organization_id, client_id: consent.client_id, channel: "email",
          contact_value: consent.contact_value, event_type: "opted_out", event_source: "brevo_" + kind,
          evidence_reference: String(event["message-id"] || event.id || "").slice(0, 500) || null,
          actor_id: null, event_at: at,
        });
        if (eventError) return json({ error: "Consent was updated but the audit event could not be saved." }, 500);
        optOuts++;
      }
    }
  }
  return json({ received: true, delivery_status_updates: updated, opt_outs_applied: optOuts });
});
