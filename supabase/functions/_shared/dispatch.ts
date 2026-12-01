import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

type QueueMessage = {
  id: string; organization_id: string; client_id: string; campaign_id: string | null;
  channel: "email" | "whatsapp"; purpose: "marketing" | "transactional";
  recipient: string; subject: string | null; html_content: string | null;
  whatsapp_template_name: string | null; whatsapp_template_language: string;
  whatsapp_template_components: unknown[]; status: string;
  scheduled_at: string; attempt_count: number;
};
const text = (value: unknown, max = 500): string => String(value ?? "").trim().slice(0, max);

export async function dispatchQueuedMessage(admin: SupabaseClient, messageId: string) {
  const { data: existing, error: readError } = await admin.from("elitext_message_queue")
    .select("*").eq("id", messageId).maybeSingle();
  if (readError) throw new Error("Could not read the queued message: " + readError.message);
  if (!existing) return { status: 404, body: { error: "Message not found." } };
  const message = existing as QueueMessage;
  if (message.status !== "queued") return { status: 409, body: { error: "Message is not queued.", current_status: message.status } };
  if (new Date(message.scheduled_at).getTime() > Date.now()) return { status: 409, body: { error: "Message is not due yet." } };
  if (message.campaign_id) {
    const { data: campaign, error: campaignError } = await admin.from("elitext_campaigns")
      .select("status").eq("id", message.campaign_id).eq("organization_id", message.organization_id).maybeSingle();
    if (campaignError) throw new Error("Could not verify campaign status: " + campaignError.message);
    if (!campaign || campaign.status === "paused" || campaign.status === "completed" || campaign.status === "draft") {
      return { status: 409, body: { error: "The linked campaign is not active for dispatch." } };
    }
  }
  if (message.channel === "email") {
    if (!Deno.env.get("BREVO_API_KEY") || !Deno.env.get("BREVO_SENDER_EMAIL")) {
      return { status: 503, body: { error: "Brevo server secrets are not configured." } };
    }
  } else if (!Deno.env.get("META_WHATSAPP_TOKEN") || !Deno.env.get("META_WHATSAPP_PHONE_NUMBER_ID")) {
    return { status: 503, body: { error: "Meta WhatsApp server secrets are not configured." } };
  }

  const { data: claimed, error: claimError } = await admin.from("elitext_message_queue")
    .update({ status: "sending", attempt_count: Number(message.attempt_count || 0) + 1, last_error: null })
    .eq("id", message.id).eq("status", "queued").select("*").maybeSingle();
  if (claimError) throw new Error("Could not claim the queued message: " + claimError.message);
  if (!claimed) return { status: 409, body: { error: "Another worker already claimed this message." } };

  const { data: consent, error: consentError } = await admin.from("elitext_contact_consents")
    .select("consent_status,opted_out_at").eq("organization_id", message.organization_id)
    .eq("client_id", message.client_id).eq("channel", message.channel)
    .eq("contact_value", message.recipient).maybeSingle();

  if (consentError) {
    await admin.from("elitext_message_queue").update({ status: "failed", last_error: text(consentError.message) })
      .eq("id", message.id).eq("status", "sending");
    return { status: 500, body: { error: "Could not verify recipient consent." } };
  }
  if (!consent || consent.consent_status !== "opted_in" || consent.opted_out_at) {
    await admin.from("elitext_message_queue").update({
      status: "cancelled", last_error: "No active recorded opt-in for this exact recipient and channel.",
    }).eq("id", message.id).eq("status", "sending");
    return { status: 403, body: { error: "Sending blocked: explicit channel consent is required." } };
  }

  try {
    let providerId = "";
    if (message.channel === "email") {
      const apiKey = Deno.env.get("BREVO_API_KEY");
      const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL");
      const senderName = Deno.env.get("BREVO_SENDER_NAME") || "Elitext Writers";
      if (!apiKey || !senderEmail) throw new Error("Brevo server secrets are not configured.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.recipient)) throw new Error("The recipient email address is invalid.");
      if (!message.subject || !message.html_content) throw new Error("Email subject and HTML content are required.");
      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": apiKey, "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail }, to: [{ email: message.recipient }],
          subject: message.subject, htmlContent: message.html_content,
          tags: ["elitext:" + message.id],
          headers: { "X-Elitext-Message-ID": message.id },
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const reason = text(result.message || result.code || "Brevo rejected the message.");
        await admin.from("elitext_message_queue").update({
          status: response.status >= 500 ? "unknown" : "failed", last_error: reason,
        }).eq("id", message.id).eq("status", "sending");
        return { status: 502, body: { error: reason } };
      }
      providerId = text(result.messageId || result.message_id);
    } else {
      const token = Deno.env.get("META_WHATSAPP_TOKEN");
      const phoneId = Deno.env.get("META_WHATSAPP_PHONE_NUMBER_ID");
      const version = Deno.env.get("META_GRAPH_API_VERSION") || "v26.0";
      if (!token || !phoneId) throw new Error("Meta WhatsApp server secrets are not configured.");
      if (!/^\+[1-9]\d{7,14}$/.test(message.recipient)) throw new Error("The WhatsApp recipient must use E.164 format.");
      if (!message.whatsapp_template_name) throw new Error("WhatsApp messages must use an approved template.");
      const response = await fetch("https://graph.facebook.com/" + version + "/" + phoneId + "/messages", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp", to: message.recipient.replace("+", ""), type: "template",
          template: {
            name: message.whatsapp_template_name,
            language: { code: message.whatsapp_template_language || "en" },
            components: Array.isArray(message.whatsapp_template_components) ? message.whatsapp_template_components : [],
          },
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const reason = text(result.error?.message || "Meta rejected the WhatsApp message.");
        await admin.from("elitext_message_queue").update({
          status: response.status >= 500 ? "unknown" : "failed", last_error: reason,
        }).eq("id", message.id).eq("status", "sending");
        return { status: 502, body: { error: reason } };
      }
      providerId = text(result.messages?.[0]?.id);
    }
    const { error: saveError } = await admin.from("elitext_message_queue").update({
      status: "sent", provider_message_id: providerId || null, sent_at: new Date().toISOString(), last_error: null,
    }).eq("id", message.id).eq("status", "sending");
    if (saveError) throw new Error("Provider accepted the message but its status could not be saved. It remains sending and will not be retried automatically.");
    return { status: 200, body: { id: message.id, status: "sent", provider_message_id: providerId || null } };
  } catch (error) {
    const reason = text((error as Error)?.message || error);
    await admin.from("elitext_message_queue").update({ status: "unknown", last_error: reason })
      .eq("id", message.id).eq("status", "sending");
    return { status: 502, body: { error: reason, status: "unknown" } };
  }
}
