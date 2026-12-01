import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const entities:Record<string,string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: unknown) => clean(value, 1000).replace(/[&<>"']/g, (c) => entities[c] || c);
const interpolate = (template: string, client: any) => template.replace(/{{\s*(name|company|email|city|country)\s*}}/g,
  (_match, key) => escapeHtml(client[key] || ""));
const interpolateJson = (value: any, client: any): any => {
  if (typeof value === "string") return value.replace(/{{\s*(name|company|email|city|country)\s*}}/g,
    (_match, key) => clean(client[key], 1000));
  if (Array.isArray(value)) return value.map((item) => interpolateJson(item, client));
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, interpolateJson(item, client)]));
  return value;
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return respond({ error: "Server configuration is incomplete." }, 500);
  const jwt = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return respond({ error: "Authentication is required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: "Bearer " + jwt } } });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return respond({ error: "Invalid or expired session." }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: memberships, error: membershipError } = await admin.from("elitext_memberships")
    .select("organization_id,role").eq("user_id", authData.user.id).eq("active", true).in("role", ["owner", "admin"]);
  if (membershipError) return respond({ error: "Could not verify organisation access." }, 500);

  let body: { campaign_id?: string; dry_run?: boolean };
  try { body = await request.json(); } catch { return respond({ error: "A JSON body is required." }, 400); }
  if (!body.campaign_id || !/^[0-9a-f-]{36}$/i.test(body.campaign_id)) return respond({ error: "A valid campaign_id is required." }, 400);
  const { data: campaign, error: campaignError } = await admin.from("elitext_campaigns")
    .select("*").eq("id", body.campaign_id).maybeSingle();
  if (campaignError) return respond({ error: "Could not load campaign." }, 500);
  if (!campaign || !memberships?.some((m) => m.organization_id === campaign.organization_id)) {
    return respond({ error: "Campaign not found in an organisation you administer." }, 404);
  }
  if (!["draft", "scheduled"].includes(campaign.status)) return respond({ error: "Only draft or scheduled campaigns can be queued." }, 409);
  if (campaign.channel === "email" && (!campaign.subject || !campaign.body_template)) {
    return respond({ error: "Email campaigns require a subject and body template." }, 400);
  }
  if (campaign.channel === "whatsapp" && !campaign.whatsapp_template_name) {
    return respond({ error: "WhatsApp campaigns require an approved template name." }, 400);
  }

  const rules = campaign.segment_rules && typeof campaign.segment_rules === "object" ? campaign.segment_rules : {};
  const allowed = ["country", "city", "status", "client_type"];
  for (const key of Object.keys(rules)) {
    if (!allowed.includes(key) && key !== "client_ids") return respond({ error: "Unsupported segment filter: " + key }, 400);
  }
  if (rules.client_ids !== undefined) {
    if (!Array.isArray(rules.client_ids) || rules.client_ids.length > 500 || rules.client_ids.some((id: unknown) => typeof id !== "string")) {
      return respond({ error: "client_ids must be an array of at most 500 cloud client IDs." }, 400);
    }
  }

  // PostgREST applies a row cap to each response. Page through every matching
  // client so campaigns do not silently omit recipients beyond the first page.
  const pageSize = 500;
  const clients: any[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let clientsQuery = admin.from("elitext_clients")
      .select("id,name,company,email,whatsapp,country,city,client_type,status")
      .eq("organization_id", campaign.organization_id).is("deleted_at", null);
    for (const key of allowed) {
      if (typeof rules[key] === "string" && rules[key].trim()) clientsQuery = clientsQuery.eq(key, rules[key].trim());
    }
    if (rules.client_ids !== undefined) clientsQuery = clientsQuery.in("id", rules.client_ids);
    const { data: page, error: clientsError } = await clientsQuery
      .order("id", { ascending: true }).range(offset, offset + pageSize - 1);
    if (clientsError) return respond({ error: "Could not load campaign recipients." }, 500);
    clients.push(...(page || []));
    if (!page || page.length < pageSize) break;
  }
  if (!clients.length) return respond({ eligible: 0, queued: 0, dry_run: !!body.dry_run });

  const channel = campaign.channel as "email" | "whatsapp";
  const consentSet = new Set<string>();
  // Keep each IN filter small and page consent rows as well. A client may have
  // more than one historical contact value, so do not assume one row per client.
  for (let start = 0; start < clients.length; start += pageSize) {
    const clientIds = clients.slice(start, start + pageSize).map((client) => client.id);
    for (let offset = 0; ; offset += pageSize) {
      const { data: consentPage, error: consentError } = await admin.from("elitext_contact_consents")
        .select("client_id,contact_value")
        .eq("organization_id", campaign.organization_id).eq("channel", channel)
        .eq("consent_status", "opted_in").is("opted_out_at", null)
        .in("client_id", clientIds).order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (consentError) return respond({ error: "Could not verify campaign consent." }, 500);
      for (const consent of consentPage || []) consentSet.add(consent.client_id + "|" + consent.contact_value);
      if (!consentPage || consentPage.length < pageSize) break;
    }
  }
  const scheduledAt = campaign.scheduled_at || new Date().toISOString();
  const rows = [];
  for (const client of clients) {
    const recipient = clean(channel === "email" ? client.email : client.whatsapp, 254);
    if (!recipient || !consentSet.has(client.id + "|" + recipient)) continue;
    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) continue;
    if (channel === "whatsapp" && !/^\+[1-9]\d{7,14}$/.test(recipient)) continue;
    rows.push({
      organization_id: campaign.organization_id, campaign_id: campaign.id, client_id: client.id,
      channel, purpose: "marketing", recipient,
      subject: channel === "email" ? interpolate(campaign.subject, client) : null,
      html_content: channel === "email" ? interpolate(campaign.body_template, client) : null,
      whatsapp_template_name: channel === "whatsapp" ? campaign.whatsapp_template_name : null,
      whatsapp_template_language: campaign.whatsapp_template_language || "en",
      whatsapp_template_components: channel === "whatsapp" ? interpolateJson(campaign.whatsapp_template_components || [], client) : [],
      status: "queued", scheduled_at: scheduledAt, idempotency_key: campaign.id + ":" + client.id + ":" + channel,
      created_by: authData.user.id,
    });
  }
  if (body.dry_run) return respond({ eligible: rows.length, queued: 0, dry_run: true });
  if (!rows.length) return respond({ eligible: 0, queued: 0, message: "No recipients have matching active consent." });
  // Insert in bounded batches to avoid request-size limits on large campaigns.
  let queuedCount = 0;
  for (let start = 0; start < rows.length; start += pageSize) {
    const batch = rows.slice(start, start + pageSize);
    const { data: queued, error: queueError } = await admin.from("elitext_message_queue")
      .upsert(batch, { onConflict: "organization_id,idempotency_key", ignoreDuplicates: true })
      .select("id");
    if (queueError) return respond({ error: "Could not queue campaign messages." }, 500);
    queuedCount += queued?.length || 0;
  }
  const { error: campaignUpdateError } = await admin.from("elitext_campaigns")
    .update({ status: "scheduled", updated_at: new Date().toISOString() })
    .eq("id", campaign.id).eq("organization_id", campaign.organization_id);
  if (campaignUpdateError) return respond({ error: "Messages were queued, but the campaign status could not be updated. Review the queue before retrying." }, 500);
  return respond({ eligible: rows.length, queued: queuedCount, dry_run: false });
});
