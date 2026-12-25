import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set(["https://tradingjournal-a2a.pages.dev", "https://maxitradez.github.io", "https://journal-818.pages.dev"]);
function corsHeadersFor(req?: Request) {
  const origin = req?.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://tradingjournal-a2a.pages.dev",
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pipbook-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
  };
}

function json(body: unknown, statusOrReq: number | Request = 200, request?: Request) {
  const req = statusOrReq instanceof Request ? statusOrReq : request;
  const status = statusOrReq instanceof Request ? 200 : statusOrReq;
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeadersFor(req) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, req);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Sign in is required." }, 401, req);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const keyMap = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    const publishableKey = keyMap.default || Deno.env.get("SUPABASE_ANON_KEY");
    const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const serviceKey = secretMap.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !publishableKey || !serviceKey) {
      throw new Error("Supabase server configuration is incomplete.");
    }

    const token = authHeader.slice(7);
    const userClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser(token);
    if (userError || !user || user.id !== "d5fe628e-7c25-4320-9ee7-0061cdc39c3e" ||
        user.email?.toLowerCase() !== "maxitrades1@gmail.com" || !user.email_confirmed_at) {
      return json({ error: "This account is not authorized for admin setup." }, 403, req);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: latest, error: lookupError } = await admin.auth.admin.getUserById(user.id);
    if (lookupError || !latest.user) throw new Error("Could not verify the account.");
    if (latest.user.app_metadata?.pipbook_admin_bootstrap_used === true) {
      return json({ success: true, alreadyProcessed: true, message: "Admin setup has already been processed." }, req);
    }

    const nextMetadata = {
      ...(latest.user.app_metadata || {}),
      pipbook_role: "admin",
      pipbook_admin_bootstrap_used: true,
      pipbook_admin_granted_at: new Date().toISOString(),
    };
    const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
      app_metadata: nextMetadata,
    });
    if (updateError) throw updateError;

    return json({ success: true, message: "Admin role assigned. Refresh your PIPBOOK session to load the updated claim." }, req);
  } catch (error) {
    console.error("PIPBOOK admin bootstrap error:", error);
    return json({ error: "Admin setup could not be completed." }, 500, req);
  }
});