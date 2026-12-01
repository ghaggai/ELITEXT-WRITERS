import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchQueuedMessage } from "../_shared/dispatch.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return respond({ error: "Server configuration is incomplete." }, 500);

  const authorization = request.headers.get("Authorization") || "";
  const jwt = authorization.replace(/^Bearer\s+/i, "");
  if (!jwt) return respond({ error: "Authentication is required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: "Bearer " + jwt } } });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return respond({ error: "Invalid or expired session." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: memberships, error: membershipError } = await admin.from("elitext_memberships")
    .select("organization_id,role,active").eq("user_id", authData.user.id).eq("active", true)
    .in("role", ["owner", "admin"]);
  if (membershipError) return respond({ error: "Could not verify organisation access." }, 500);
  if (!memberships?.length) return respond({ error: "Owner or administrator access is required." }, 403);

  let body: { message_id?: string };
  try { body = await request.json(); } catch { return respond({ error: "A JSON body is required." }, 400); }
  if (!body.message_id || !/^[0-9a-f-]{36}$/i.test(body.message_id)) return respond({ error: "A valid message_id is required." }, 400);

  const { data: queued, error: queueError } = await admin.from("elitext_message_queue")
    .select("organization_id").eq("id", body.message_id).maybeSingle();
  if (queueError) return respond({ error: "Could not load the message." }, 500);
  if (!queued || !memberships.some((m) => m.organization_id === queued.organization_id)) {
    return respond({ error: "Message not found in an organisation you administer." }, 404);
  }
  const result = await dispatchQueuedMessage(admin, body.message_id);
  return respond(result.body, result.status);
});
