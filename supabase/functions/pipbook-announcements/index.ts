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
const APP_URL = "https://tradingjournal-a2a.pages.dev/";

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c] as string);
}

function announcementEmailHtml(title: string, message: string) {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, "<br>");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif;color:#171717;padding:32px 14px">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e8e5de">' +
    '<tr><td style="background:#101010;padding:28px 34px;border-bottom:3px solid #c8a45d"><div style="font-size:25px;font-weight:800;letter-spacing:3px;color:#fff">PIPBOOK<span style="color:#c8a45d">.</span></div><div style="font-size:10px;letter-spacing:2px;color:#b8b8b8;margin-top:7px">TRADING JOURNAL</div></td></tr>' +
    '<tr><td style="padding:36px 34px"><p style="font-size:11px;letter-spacing:1.5px;color:#9b7a3e;font-weight:700;margin:0 0 14px">A MESSAGE FROM PIPBOOK</p>' +
    '<h1 style="font-size:25px;line-height:1.3;margin:0 0 20px;color:#171717">' + safeTitle + '</h1>' +
    '<p style="font-size:15px;line-height:1.8;color:#555;margin:0 0 26px">' + safeMessage + '</p>' +
    '<p style="margin:0"><a href="' + APP_URL + '" style="display:inline-block;padding:13px 20px;background:#c8a45d;color:#101010;text-decoration:none;font-weight:700;border-radius:5px">Open PIPBOOK</a></p>' +
    '<p style="font-size:13px;color:#666;margin:28px 0 0">Thank you for being part of PIPBOOK.</p></td></tr>' +
    '<tr><td style="background:#101010;padding:18px 34px;font-size:10px;letter-spacing:1px;color:#c8a45d">EVERY TRADE. EVERY LESSON. EVERY STEP FORWARD.</td></tr>' +
    '</table></body></html>';
}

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
    const userClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return reply({ error: "Your session is invalid. Sign in again." }, 401, req);

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");
    const isAdmin = user.id === ADMIN_ID &&
      user.email?.toLowerCase() === ADMIN_EMAIL &&
      user.app_metadata?.pipbook_role === "admin";

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    if (action === "list_for_user") {
      const [{ data: items, error: itemsError }, { data: reads, error: readsError }] = await Promise.all([
        admin.from("announcements").select("id,title,message,published_at").is("archived_at", null)
          .order("published_at", { ascending: false }).limit(50),
        admin.from("announcement_reads").select("announcement_id,read_at").eq("user_id", user.id),
      ]);
      if (itemsError) throw itemsError;
      if (readsError) throw readsError;
      const readMap = new Map((reads || []).map((r: any) => [r.announcement_id, r.read_at]));
      return reply({
        success: true,
        announcements: (items || []).map((item: any) => ({
          ...item,
          read_at: readMap.get(item.id) || null,
        })),
      }, req);
    }

    if (action === "mark_read") {
      const id = String(body?.announcement_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        return reply({ error: "Invalid announcement." }, 400, req);
      }
      const { error } = await admin.from("announcement_reads").upsert({
        announcement_id: id, user_id: user.id, read_at: new Date().toISOString(),
      }, { onConflict: "announcement_id,user_id" });
      if (error) throw error;
      return reply({ success: true }, req);
    }

    if (!["admin_list", "publish", "send_batch", "retry_failed", "archive", "send_test"].includes(action)) {
      return reply({ error: "Unknown announcement action." }, 400, req);
    }
    if (!isAdmin) return reply({ error: "You are not authorized to manage PIPBOOK announcements." }, 403, req);

    if (action === "admin_list") {
      const [{ data: items, error: itemsError }, { data: queue, error: queueError }] = await Promise.all([
        admin.from("announcements").select("id,title,message,published_at,archived_at,email_status,email_total,email_sent,email_failed")
          .order("published_at", { ascending: false }).limit(50),
        admin.from("announcement_email_queue").select("announcement_id,status").limit(10000),
      ]);
      if (itemsError) throw itemsError;
      if (queueError) throw queueError;
      const counts = new Map<string, { queued: number; sending: number; sent: number; failed: number }>();
      for (const row of queue || []) {
        const c = counts.get(row.announcement_id) || { queued: 0, sending: 0, sent: 0, failed: 0 };
        if (row.status in c) c[row.status as keyof typeof c]++;
        counts.set(row.announcement_id, c);
      }
      return reply({
        success: true,
        announcements: (items || []).map((item: any) => ({
          ...item,
          email_queue: counts.get(item.id) || { queued: 0, sending: 0, sent: 0, failed: 0 },
        })),
      }, req);
    }

    if (action === "send_test") {
      const title = String(body?.title || "").trim();
      const message = String(body?.message || "").trim();
      if (title.length < 4 || title.length > 120) return reply({ error: "Title must be between 4 and 120 characters." }, 400, req);
      if (message.length < 10 || message.length > 5000) return reply({ error: "Message must be between 10 and 5,000 characters." }, 400, req);
      const mailUrl = Deno.env.get("PIPBOOK_MAIL_URL");
      const mailToken = Deno.env.get("PIPBOOK_MAIL_TOKEN");
      if (!mailUrl || !mailToken) throw new Error("The existing PIPBOOK Google mail service is not configured.");
      const response = await fetch(mailUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: mailToken,
          to: ADMIN_EMAIL,
          subject: "PIPBOOK announcement test: " + title,
          html: announcementEmailHtml(title, message),
        }),
        redirect: "follow",
      });
      const raw = await response.text();
      let result: Record<string, unknown> = {};
      try { result = JSON.parse(raw); } catch { /* checked below */ }
      if (!response.ok || result.success !== true) {
        console.error("[PIPBOOK announcement test email]", response.status, raw.slice(0, 500));
        return reply({ error: "The test email could not be sent by the Google mail service." }, 502, req);
      }
      return reply({ success: true, sent_to: ADMIN_EMAIL }, req);
    }

    if (action === "publish") {
      const title = String(body?.title || "").trim();
      const message = String(body?.message || "").trim();
      if (title.length < 4 || title.length > 120) return reply({ error: "Title must be between 4 and 120 characters." }, 400, req);
      if (message.length < 10 || message.length > 5000) return reply({ error: "Message must be between 10 and 5,000 characters." }, 400, req);

      const { data: announcement, error: createError } = await admin.from("announcements")
        .insert({ title, message, created_by: user.id, published_at: new Date().toISOString(), email_status: "pending" })
        .select("id,title,message,published_at")
        .single();
      if (createError) throw createError;

      const recipients: { announcement_id: string; user_id: string; recipient_email: string }[] = [];
      for (let page = 1; page <= 100; page++) {
        const { data: pageData, error: usersError } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (usersError) throw usersError;
        const users = pageData?.users || [];
        for (const target of users) {
          if (target.id && target.email && target.email_confirmed_at) {
            recipients.push({ announcement_id: announcement.id, user_id: target.id, recipient_email: target.email });
          }
        }
        if (users.length < 1000) break;
        if (page === 100) throw new Error("The user list exceeded the safe broadcast limit. Contact support before publishing.");
      }

      for (let offset = 0; offset < recipients.length; offset += 500) {
        const { error } = await admin.from("announcement_email_queue").insert(recipients.slice(offset, offset + 500));
        if (error) throw error;
      }
      const { error: countError } = await admin.from("announcements")
        .update({ email_total: recipients.length, email_status: recipients.length ? "pending" : "completed" })
        .eq("id", announcement.id);
      if (countError) throw countError;
      return reply({ success: true, announcement, email_total: recipients.length }, req);
    }

    if (action === "retry_failed") {
      const id = String(body?.announcement_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return reply({ error: "Invalid announcement." }, 400, req);
      const { error } = await admin.from("announcement_email_queue").update({ status: "queued", claimed_at: null, last_error: null })
        .eq("announcement_id", id).eq("status", "failed");
      if (error) throw error;
      await admin.from("announcements").update({ email_status: "pending" }).eq("id", id);
      return reply({ success: true }, req);
    }

    if (action === "archive") {
      const id = String(body?.announcement_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return reply({ error: "Invalid announcement." }, 400, req);
      const { error } = await admin.from("announcements").update({ archived_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      return reply({ success: true }, req);
    }

    if (action === "send_batch") {
      const id = String(body?.announcement_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return reply({ error: "Invalid announcement." }, 400, req);
      const { data: announcement, error: announcementError } = await admin.from("announcements")
        .select("id,title,message,email_total").eq("id", id).single();
      if (announcementError) throw announcementError;

      const mailUrl = Deno.env.get("PIPBOOK_MAIL_URL");
      const mailToken = Deno.env.get("PIPBOOK_MAIL_TOKEN");
      if (!mailUrl || !mailToken) throw new Error("The existing PIPBOOK Google mail service is not configured.");

      const staleClaimCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { error: recoverError } = await admin.from("announcement_email_queue")
        .update({ status: "queued", claimed_at: null, last_error: "A previous email batch timed out; this message was returned to the queue." })
        .eq("announcement_id", id).eq("status", "sending").lt("claimed_at", staleClaimCutoff);
      if (recoverError) throw recoverError;

      const { data: batch, error: batchError } = await admin.from("announcement_email_queue")
        .select("id,recipient_email,attempts").eq("announcement_id", id).eq("status", "queued")
        .order("created_at", { ascending: true }).limit(5);
      if (batchError) throw batchError;

      let sentNow = 0;
      let failedNow = 0;
      for (const item of batch || []) {
        const { data: claimedRows, error: claimError } = await admin.from("announcement_email_queue")
          .update({ status: "sending", attempts: item.attempts + 1, claimed_at: new Date().toISOString(), last_error: null })
          .eq("id", item.id).eq("status", "queued").select("id");
        if (claimError) throw claimError;
        if (!claimedRows || claimedRows.length === 0) continue;

        try {
          const response = await fetch(mailUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              token: mailToken,
              to: item.recipient_email,
              subject: "PIPBOOK update: " + announcement.title,
              html: announcementEmailHtml(announcement.title, announcement.message),
            }),
            redirect: "follow",
          });
          const raw = await response.text();
          let result: Record<string, unknown> = {};
          try { result = JSON.parse(raw); } catch { /* checked below */ }
          if (!response.ok || result.success !== true) {
            throw new Error("Google Mail service rejected the message (HTTP " + response.status + ").");
          }
          const { error: sentError } = await admin.from("announcement_email_queue")
            .update({ status: "sent", sent_at: new Date().toISOString(), claimed_at: null, last_error: null }).eq("id", item.id);
          if (sentError) throw sentError;
          sentNow++;
        } catch (error) {
          const safeError = error instanceof Error ? error.message.slice(0, 300) : "Email delivery failed.";
          const { error: failError } = await admin.from("announcement_email_queue")
            .update({ status: "failed", claimed_at: null, last_error: safeError }).eq("id", item.id);
          if (failError) throw failError;
          failedNow++;
        }
      }

      const statuses = ["queued", "sending", "sent", "failed"] as const;
      const countResults = await Promise.all(statuses.map((status) =>
        admin.from("announcement_email_queue")
          .select("id", { count: "exact", head: true })
          .eq("announcement_id", id)
          .eq("status", status)
      ));
      for (const result of countResults) if (result.error) throw result.error;
      const summary = {
        queued: countResults[0].count || 0,
        sending: countResults[1].count || 0,
        sent: countResults[2].count || 0,
        failed: countResults[3].count || 0,
      };
      const nextStatus = (summary.queued + summary.sending) > 0
        ? (summary.sending ? "sending" : "pending")
        : (summary.failed ? "completed_with_errors" : "completed");
      const { error: updateAnnouncementError } = await admin.from("announcements")
        .update({ email_sent: summary.sent, email_failed: summary.failed, email_status: nextStatus }).eq("id", id);
      if (updateAnnouncementError) throw updateAnnouncementError;

      return reply({
        success: true, sent_now: sentNow, failed_now: failedNow,
        remaining: summary.queued + summary.sending, sent: summary.sent, failed: summary.failed,
        total: announcement.email_total, email_status: nextStatus,
      }, req);
    }

    return reply({ error: "Unknown announcement action." }, 400, req);
  } catch (error) {
    console.error("[PIPBOOK announcements]", error);
    return reply({ error: "The announcement request could not be completed. Please try again." }, 500, req);
  }
});