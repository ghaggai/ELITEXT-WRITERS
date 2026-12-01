import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchQueuedMessage } from "../_shared/dispatch.ts";

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (request) => {
  if (request.method !== "POST") return respond({ error: "Method not allowed." }, 405);
  const cronSecret = Deno.env.get("ELITEXT_CRON_SECRET");
  const supplied = request.headers.get("x-elitext-cron-secret");
  if (!cronSecret || !supplied || supplied !== cronSecret) return respond({ error: "Forbidden." }, 403);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return respond({ error: "Server configuration is incomplete." }, 500);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: due, error } = await admin.from("elitext_message_queue")
    .select("id").eq("status", "queued").lte("scheduled_at", new Date().toISOString())
    .order("scheduled_at", { ascending: true }).limit(50);
  if (error) return respond({ error: "Could not load scheduled messages." }, 500);
  const results = [];
  for (const item of due || []) {
    // One broken record must not stop the rest of the batch.
    try {
      const result = await dispatchQueuedMessage(admin, item.id);
      results.push({ id: item.id, status: result.body.status || result.body.error || "unknown" });
    } catch (dispatchError) {
      results.push({ id: item.id, status: String((dispatchError as Error)?.message || dispatchError) });
    }
  }
  return respond({ processed: results.length, results });
});
