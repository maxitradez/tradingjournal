import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0";

const corsHeaders = {
  "Content-Type": "application/json",
};

const PIPBOOK_APP_URL = "https://tradingjournal-a2a.pages.dev/";

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] as string);
}

function safeRedirectTo(candidate: unknown): string {
  const fallback = new URL(PIPBOOK_APP_URL);
  const allowedOrigins = new Set(["https://tradingjournal-a2a.pages.dev", "https://maxitradez.github.io", "https://journal-818.pages.dev"]);
  if (typeof candidate !== "string" || !candidate.trim()) return fallback.toString();
  try {
    const requested = new URL(candidate);
    if (
      requested.protocol === "https:" &&
      allowedOrigins.has(requested.origin) &&
      (requested.origin === "https://tradingjournal-a2a.pages.dev" || requested.origin === "https://journal-818.pages.dev"
        ? (requested.pathname === "/" || requested.pathname === "/index.html")
        : (requested.pathname === "/tradingjournal" || requested.pathname.startsWith("/tradingjournal/")))
    ) {
      return requested.toString();
    }
  } catch {
    // Use the fixed PIPBOOK destination for malformed or untrusted values.
  }
  return fallback.toString();
}

function buildEmail(action: string, user: any, emailData: any, supabaseUrl: string) {
  const email = escapeHtml(user?.email || "");
  const token = escapeHtml(emailData?.token || "");
  const verifyUrl = new URL("/auth/v1/verify", supabaseUrl);
  verifyUrl.searchParams.set("token", String(emailData?.token_hash || ""));
  verifyUrl.searchParams.set("type", String(action || ""));
  const redirectTo = safeRedirectTo(emailData?.redirect_to || emailData?.site_url);
  verifyUrl.searchParams.set("redirect_to", redirectTo);

  const copy: Record<string, { subject: string; heading: string; message: string; button: string }> = {
    signup: { subject: "Confirm your email — PIPBOOK", heading: "Welcome to PIPBOOK", message: "Confirm your email address to activate your PIPBOOK account and access your private trading journal.", button: "Confirm email address" },
    recovery: { subject: "Reset your PIPBOOK password", heading: "Reset your password", message: "We received a request to reset your PIPBOOK password. Use the secure link below to continue.", button: "Reset password" },
    magiclink: { subject: "Your PIPBOOK sign-in link", heading: "Sign in to PIPBOOK", message: "Use the secure link below to sign in to your PIPBOOK account.", button: "Sign in" },
    invite: { subject: "You're invited to PIPBOOK", heading: "You're invited", message: "You've been invited to join PIPBOOK. Use the secure link below to accept your invitation.", button: "Accept invitation" },
    email_change: { subject: "Confirm your new email — PIPBOOK", heading: "Confirm your email change", message: "Use the secure link below to confirm your email address change.", button: "Confirm email change" },
    email_change_new: { subject: "Confirm your new email — PIPBOOK", heading: "Confirm your new email", message: "Use the secure link below to confirm this email address.", button: "Confirm new email" },
    reauthentication: { subject: "Your PIPBOOK verification code", heading: "Verify it's you", message: "Use this verification code to continue:", button: "" },
  };
  const selected = copy[action] || copy.signup;
  const content = action === "reauthentication"
    ? `<p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#c9a45c">${token}</p>`
    : `<p style="margin:28px 0"><a href="${escapeHtml(verifyUrl.toString())}" style="display:inline-block;padding:14px 22px;background:#c9a45c;color:#101010;text-decoration:none;font-weight:700;border-radius:6px">${selected.button}</a></p><p style="font-size:12px;color:#999;word-break:break-all">If the button doesn't work, copy this link:<br>${escapeHtml(verifyUrl.toString())}</p>`;
  const html = `<!doctype html><html><body style="margin:0;background:#090909;color:#f5f5f5;font-family:Arial,sans-serif;padding:32px 16px"><div style="max-width:560px;margin:0 auto;background:#141414;border:1px solid #292929;border-radius:12px;padding:32px"><div style="font-size:13px;letter-spacing:4px;color:#c9a45c;font-weight:700">PIPBOOK</div><h2 style="margin:28px 0 12px;color:#fff">${selected.heading}</h2><p style="color:#c7c7c7;line-height:1.7">${selected.message}</p>${content}<p style="color:#777;font-size:12px;line-height:1.6;margin-top:30px">This email was sent to ${email}. If you didn't request this, you can safely ignore it.</p></div></body></html>`;
  return { subject: selected.subject, html, redirectTo };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const hookSecret = Deno.env.get("SEND_EMAIL_HOOK_SECRET");
  const mailUrl = Deno.env.get("PIPBOOK_MAIL_URL");
  const mailToken = Deno.env.get("PIPBOOK_MAIL_TOKEN");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!hookSecret || !mailUrl || !mailToken || !supabaseUrl) {
    return new Response(JSON.stringify({ error: "Email hook is not fully configured." }), { status: 500, headers: corsHeaders });
  }

  try {
    const payload = await req.text();
    const headers = Object.fromEntries(req.headers);
    const secret = hookSecret.replace(/^v1,whsec_/, "");
    const webhook = new Webhook(secret);
    const verified = webhook.verify(payload, headers) as { user: any; email_data: any };
    const user = verified.user;
    const emailData = verified.email_data;
    if (!user?.email || !emailData?.email_action_type || !emailData?.token_hash) {
      throw new Error("The Auth email payload is missing required fields.");
    }

    const { subject, html, redirectTo } = buildEmail(emailData.email_action_type, user, emailData, supabaseUrl);
    console.info("[PIPBOOK Auth email hook] redirect destination selected", {
      action: emailData.email_action_type,
      requestedRedirect: emailData.redirect_to || emailData.site_url || null,
      finalRedirect: redirectTo,
    });
    const response = await fetch(mailUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: mailToken, to: user.email, subject, html }),
      redirect: "follow",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true) {
      throw new Error(result.error || `PIPBOOK mail service returned HTTP ${response.status}.`);
    }

    return new Response(JSON.stringify({}), { status: 200, headers: corsHeaders });
  } catch (error) {
    console.error("[PIPBOOK Auth email hook]", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Email delivery failed." }), { status: 500, headers: corsHeaders });
  }
});
