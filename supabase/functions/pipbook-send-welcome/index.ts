import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function welcomeHtml(name: string) {
  const greeting = name ? ", " + name : "";
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
  '<body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif;color:#171717;padding:32px 14px">' +
  '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e8e5de">' +
  '<tr><td style="background:#101010;padding:28px 34px;border-bottom:3px solid #c8a45d"><div style="font-size:25px;font-weight:800;letter-spacing:3px;color:#fff">PIPBOOK<span style="color:#c8a45d">.</span></div><div style="font-size:10px;letter-spacing:2px;color:#b8b8b8;margin-top:7px">TRADING JOURNAL</div></td></tr>' +
  '<tr><td style="padding:38px 34px 34px"><p style="font-size:12px;letter-spacing:1.5px;color:#9b7a3e;font-weight:700;margin:0 0 14px">WELCOME ABOARD</p>' +
  '<h1 style="font-size:27px;line-height:1.25;margin:0 0 18px;color:#171717">Your trading journey starts here' + greeting + '.</h1>' +
  '<p style="font-size:15px;line-height:1.75;color:#555;margin:0 0 18px">PIPBOOK is your space to document trades, review decisions, and build the discipline behind consistent trading.</p>' +
  '<p style="font-size:15px;line-height:1.75;color:#555;margin:0 0 24px">Every trade has a lesson. Record it, learn from it, and keep moving forward.</p>' +
  '<div style="border-left:3px solid #c8a45d;padding:13px 17px;background:#faf8f3;color:#292929;font-size:14px;line-height:1.6;font-weight:600">The goal isn’t to take more trades. It’s to make better decisions.</div>' +
  '<p style="font-size:14px;line-height:1.7;color:#666;margin:25px 0 0">Thank you for being part of the early PIPBOOK community. Your feedback will help shape what we build next.</p><p style="font-size:14px;color:#222;margin:25px 0 0">— The PIPBOOK Team</p></td></tr>' +
  '<tr><td style="background:#101010;padding:20px 34px"><div style="font-size:10px;letter-spacing:1.5px;color:#c8a45d;font-weight:700">EVERY TRADE. EVERY LESSON. EVERY STEP FORWARD.</div><div style="font-size:11px;color:#888;margin-top:9px">You’re receiving this because you created a PIPBOOK account.</div></td></tr></table></body></html>';
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) return json({ error: "Sign in is required." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const keyMap = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
    const publishableKey = keyMap.default || Deno.env.get("SUPABASE_ANON_KEY");
    const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const serviceKey = secretMap.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !publishableKey || !serviceKey) throw new Error("Supabase server configuration is incomplete.");

    const supabase = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: userError } = await supabase.auth.getUser(token);
    if (userError || !user || !user.email) return json({ error: "A valid signed-in account is required." }, 401);

    if (user.user_metadata?.pipbook_welcome_pending !== true) {
      return json({ success: true, skipped: true, reason: "This account was not created through the PIPBOOK welcome flow." });
    }
    if (user.app_metadata?.pipbook_welcome_email_sent_at) {
      return json({ success: true, skipped: true, reason: "Welcome email was already sent." });
    }
    if (!user.email_confirmed_at) {
      return json({ success: true, pending: true, reason: "Email confirmation is still pending." });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const mailUrl = Deno.env.get("PIPBOOK_MAIL_URL");
    const mailToken = Deno.env.get("PIPBOOK_MAIL_TOKEN");
    if (!mailUrl || !mailToken) throw new Error("PIPBOOK_MAIL_URL or PIPBOOK_MAIL_TOKEN is missing from Edge Function secrets.");

    const displayName = typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.slice(0, 80) : "";
    const response = await fetch(mailUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: mailToken,
        to: user.email,
        subject: "Welcome to PIPBOOK — Your Trading Journey Starts Here",
        html: welcomeHtml(displayName),
      }),
      redirect: "follow",
    });

    const rawResult = await response.text();
    let result: Record<string, unknown> = {};
    try { result = JSON.parse(rawResult); } catch { /* handled below */ }
    if (!response.ok || result.success !== true) {
      console.error("PIPBOOK Google mail service rejected request:", response.status, rawResult.slice(0, 1000));
      return json({ error: "Google mail service could not send the email.", provider_status: response.status, details: result }, 502);
    }

    const { data: latest, error: lookupError } = await admin.auth.admin.getUserById(user.id);
    if (lookupError || !latest.user) throw new Error("Email was accepted, but the welcome status could not be recorded.");
    const nextAppMetadata = { ...(latest.user.app_metadata || {}), pipbook_welcome_email_sent_at: new Date().toISOString() };
    const { error: updateError } = await admin.auth.admin.updateUserById(user.id, { app_metadata: nextAppMetadata });
    if (updateError) throw new Error("Email was accepted, but the welcome status could not be recorded.");

    return json({ success: true, message: "Welcome email accepted by Google MailApp.", recipient: user.email });
  } catch (error) {
    console.error("PIPBOOK welcome email error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected error." }, 500);
  }
});