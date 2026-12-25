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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeadersFor(req) });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405, req);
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
    const userClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return reply({ error: "Your session is invalid. Sign in again." }, 401, req);
    if (user.id !== "d5fe628e-7c25-4320-9ee7-0061cdc39c3e" ||
        user.app_metadata?.pipbook_role !== "admin" ||
        user.email?.toLowerCase() !== "maxitrades1@gmail.com") {
      return reply({ error: "You are not authorized to access PIPBOOK administration." }, 403, req);
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const [usersResult, tradesResult, accountsResult, recentResult] = await Promise.all([
      admin.from("profiles").select("id", { count: "exact", head: true }),
      admin.from("trades").select("id", { count: "exact", head: true }),
      admin.from("trading_accounts").select("id", { count: "exact", head: true }),
      admin.auth.admin.listUsers({ page: 1, perPage: 100 }),
    ]);
    if (usersResult.error) throw usersResult.error;
    if (tradesResult.error) throw tradesResult.error;
    if (accountsResult.error) throw accountsResult.error;
    if (recentResult.error) throw recentResult.error;
    const recentUsers = (recentResult.data?.users || [])
      .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 8)
      .map((u: any) => ({ email: u.email || "No email", createdAt: u.created_at, confirmed: !!u.email_confirmed_at }));
    return reply({
      success: true,
      metrics: { totalUsers: usersResult.count || 0, totalTrades: tradesResult.count || 0, totalAccounts: accountsResult.count || 0 },
      recentUsers,
      generatedAt: new Date().toISOString(),
    }, req);
  } catch (error) {
    console.error("[PIPBOOK admin overview]", error);
    return reply({ error: "Could not load admin overview." }, 500, req);
  }
});