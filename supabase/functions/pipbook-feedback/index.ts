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

function reply(body: unknown, statusOrReq: number | Request = 200, request?: Request) {
  const req = statusOrReq instanceof Request ? statusOrReq : request;
  const status = statusOrReq instanceof Request ? 200 : statusOrReq;
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const ADMIN_ID = "d5fe628e-7c25-4320-9ee7-0061cdc39c3e";
const ADMIN_EMAIL = "maxitrades1@gmail.com";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeadersFor(req) });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, req);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return reply({ error: "Sign in required." }, 401, req);

    const url = Deno.env.get("SUPABASE_URL");
    const publishableMap = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    const publishableKey = publishableMap.default || Deno.env.get("SUPABASE_ANON_KEY");
    const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const serviceKey = secretMap.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !publishableKey || !serviceKey) throw new Error("Server configuration incomplete.");

    const token = authHeader.slice(7);
    const userClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return reply({ error: "Your session is invalid. Sign in again." }, 401, req);

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");
    const isAdmin = user.id === ADMIN_ID &&
      user.email?.toLowerCase() === ADMIN_EMAIL &&
      user.app_metadata?.pipbook_role === "admin";

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (action === "submit") {
      const category = String(body?.category || "");
      const area = String(body?.area || "General").trim().slice(0, 80) || "General";
      const title = String(body?.title || "").trim();
      const description = String(body?.description || "").trim();

      if (!["bug", "idea", "other"].includes(category)) return reply({ error: "Choose a valid feedback type." }, 400, req);
      if (title.length < 4 || title.length > 120) return reply({ error: "Title must be between 4 and 120 characters." }, 400, req);
      if (description.length < 10 || description.length > 3000) return reply({ error: "Details must be between 10 and 3,000 characters." }, 400, req);

      const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const { count, error: countError } = await admin
        .from("feedback_reports")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .gte("created_at", cutoff);
      if (countError) throw countError;
      if ((count || 0) >= 5) return reply({ error: "You've reached the feedback limit for this hour. Please try again later." }, 429, req);

      const { data, error } = await admin.from("feedback_reports").insert({
        user_id: user.id,
        user_email: user.email || "Unknown email",
        category,
        area,
        title,
        description,
      }).select("id, created_at, status").single();
      if (error) throw error;
      return reply({ success: true, report: data }, req);
    }

    if (action === "list" || action === "update") {
      if (!isAdmin) return reply({ error: "You are not authorized to manage PIPBOOK feedback." }, 403, req);

      if (action === "list") {
        const { data, error } = await admin
          .from("feedback_reports")
          .select("id, user_email, category, area, title, description, status, admin_note, created_at, updated_at")
          .order("created_at", { ascending: false })
          .limit(100);
        if (error) throw error;
        return reply({ success: true, reports: data || [], generatedAt: new Date().toISOString() }, req);
      }

      const id = String(body?.id || "");
      const status = String(body?.status || "");
      const note = body?.admin_note == null ? null : String(body.admin_note).trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        return reply({ error: "Invalid feedback report." }, 400, req);
      }
      if (!["new", "in_progress", "resolved", "closed"].includes(status)) {
        return reply({ error: "Choose a valid report status." }, 400, req);
      }
      if (note !== null && note.length > 1000) return reply({ error: "Admin note must be 1,000 characters or fewer." }, 400, req);

      const { data, error } = await admin.from("feedback_reports")
        .update({ status, admin_note: note, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("id, status, admin_note, updated_at")
        .single();
      if (error) throw error;
      return reply({ success: true, report: data }, req);
    }

    return reply({ error: "Unknown feedback action." }, 400, req);
  } catch (error) {
    console.error("[PIPBOOK feedback]", error);
    return reply({ error: "The feedback request could not be completed. Please try again." }, 500, req);
  }
});