import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
function constantEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function validSignature(raw: string, signature: string, secret: string) {
  if (!signature.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  return constantEqual("sha256=" + hex(digest), signature);
}
const stopWords = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit"]);

Deno.serve(async (request) => {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const expected = Deno.env.get("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
    if (mode === "subscribe" && expected && token === expected && challenge) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const secret = Deno.env.get("META_APP_SECRET");
  const signature = request.headers.get("x-hub-signature-256") || "";
  if (!secret) return json({ error: "Webhook verification is not configured." }, 500);
  const raw = await request.text();
  if (!await validSignature(raw, signature, secret)) return json({ error: "Invalid webhook signature." }, 401);

  const urlEnv = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!urlEnv || !service) return json({ error: "Server configuration is incomplete." }, 500);
  const admin = createClient(urlEnv, service, { auth: { persistSession: false, autoRefreshToken: false } });
  let payload: any;
  try { payload = JSON.parse(raw); } catch { return json({ error: "Invalid JSON payload." }, 400); }
  let statusUpdates = 0, optOuts = 0;
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const status of value.statuses || []) {
        const providerStatus = String(status.status || "").toLowerCase();
        const timestamp = status.timestamp ? new Date(Number(status.timestamp) * 1000).toISOString() : new Date().toISOString();
        const reason = status.errors?.[0]?.title || status.errors?.[0]?.message || null;
        const { error } = await admin.from("elitext_message_queue").update({
          provider_status: providerStatus, provider_status_at: timestamp,
          ...(providerStatus === "failed" && reason ? { last_error: String(reason).slice(0, 500) } : {}),
        }).eq("provider_message_id", status.id);
        if (error) return json({ error: "Could not save WhatsApp delivery status." }, 500);
        statusUpdates++;
      }
      for (const message of value.messages || []) {
        if (message.type !== "text") continue;
        const text = String(message.text?.body || "").trim().toLowerCase().replace(/[^a-z]/g, "");
        if (!stopWords.has(text)) continue;
        const digits = String(message.from || value.contacts?.[0]?.wa_id || "").replace(/\D/g, "");
        if (!digits) continue;
        const contact = "+" + digits;
        const { data: consents, error } = await admin.from("elitext_contact_consents")
          .select("id,organization_id,client_id,contact_value")
          .eq("channel", "whatsapp").eq("contact_value", contact).eq("consent_status", "opted_in");
        if (error) return json({ error: "Could not load WhatsApp consent records." }, 500);
        for (const consent of consents || []) {
          const now = new Date().toISOString();
          const { error: updateError } = await admin.from("elitext_contact_consents").update({
            consent_status: "opted_out", opted_out_at: now, updated_by: null, updated_at: now,
          }).eq("id", consent.id);
          if (updateError) return json({ error: "Could not apply WhatsApp opt-out." }, 500);
          const { error: eventError } = await admin.from("elitext_consent_events").insert({
            organization_id: consent.organization_id, client_id: consent.client_id, channel: "whatsapp",
            contact_value: consent.contact_value, event_type: "opted_out", event_source: "meta_whatsapp_stop",
            evidence_reference: message.id || null, actor_id: null, event_at: now,
          });
          if (eventError) return json({ error: "Consent was updated but the audit event could not be saved." }, 500);
          optOuts++;
        }
      }
    }
  }
  return json({ received: true, delivery_status_updates: statusUpdates, opt_outs_applied: optOuts });
});
