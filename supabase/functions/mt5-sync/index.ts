import { createClient } from "@supabase/supabase-js";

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

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return hex(bytes);
}

function integerString(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const s = String(value);
  if (!/^\\d{1,19}$/.test(s)) return null;
  try {
    return BigInt(s) <= 9223372036854775807n ? s : null;
  } catch {
    return null;
  }
}
function decimalString(value: unknown, fallback = "0"): string | null {
  if (value === null || value === undefined || value === "") return fallback;
  const s = String(value);
  return /^-?\d{1,18}(\.\d{1,10})?$/.test(s) ? s : null;
}

function uuid(value: unknown) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function envKeys() {
  const url = Deno.env.get("SUPABASE_URL");
  const publishableMap = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
  const publishableKey = publishableMap.default || Deno.env.get("SUPABASE_ANON_KEY");
  const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  const serviceKey = secretMap.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publishableKey || !serviceKey) throw new Error("Supabase server configuration is incomplete.");
  return { url, publishableKey, serviceKey };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeadersFor(req) });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, req);

  let syncRunId: string | null = null;
  let admin: ReturnType<typeof createClient> | null = null;

  try {
    const rawBody = await req.text();
    if (rawBody.length > 1_000_000) return reply({ error: "Request is too large. Send up to 500 deals per sync." }, 413, req);
    const body = JSON.parse(rawBody || "{}");
    const action = String(body?.action || "");
    const { url, publishableKey, serviceKey } = envKeys();

    admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (action === "connect") {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) return reply({ error: "Sign in to PIPBOOK first." }, 401, req);

      const userClient = createClient(url, publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: authData, error: authError } = await userClient.auth.getUser(authHeader.slice(7));
      const user = authData?.user;
      if (authError || !user) return reply({ error: "Your PIPBOOK session is invalid. Sign in again." }, 401, req);

      const accountId = body?.account_id;
      if (!uuid(accountId)) return reply({ error: "Choose a valid PIPBOOK trading account." }, 400, req);

      const { data: account, error: accountError } = await admin
        .from("trading_accounts")
        .select("id, account_name")
        .eq("id", accountId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (accountError) throw accountError;
      if (!account) return reply({ error: "That trading account was not found under your profile." }, 404, req);

      const token = randomToken();
      const tokenHash = await sha256(token);
      const connectionName = String(body?.connection_name || "MT5 connection").trim().slice(0, 80) || "MT5 connection";
      const brokerName = String(body?.broker_name || "").trim().slice(0, 120) || null;
      const serverName = String(body?.server_name || "").trim().slice(0, 120) || null;
      const mt5Login = String(body?.mt5_login || "").trim().slice(0, 40) || null;
      const terminalBuild = body?.terminal_build !== "" && body?.terminal_build != null && Number.isInteger(Number(body.terminal_build)) ? Number(body.terminal_build) : null;

      const { data: connection, error: connectionError } = await admin
        .from("mt5_connections")
        .insert({
          user_id: user.id,
          account_id: account.id,
          connection_name: connectionName,
          broker_name: brokerName,
          server_name: serverName,
          mt5_login: mt5Login,
          terminal_build: terminalBuild,
          status: "active",
        })
        .select("id, account_id, connection_name, broker_name, server_name, mt5_login, status, created_at")
        .single();
      if (connectionError) throw connectionError;

      const { error: secretError } = await admin.rpc("pipbook_store_mt5_connection_secret", {
        p_connection_id: connection.id,
        p_user_id: user.id,
        p_token_hash: tokenHash,
      });
      if (secretError) {
        await admin.from("mt5_connections").delete().eq("id", connection.id).eq("user_id", user.id);
        throw secretError;
      }

      return reply({
        success: true,
        connection,
        token,
        warning: "Copy this token now. It is shown only once. Never share it or place it in screenshots.",
      }, 201, req);
    }

    if (action === "sync") {
      const token = req.headers.get("x-pipbook-token") ||
        (req.headers.get("Authorization")?.startsWith("Bearer ")
          ? req.headers.get("Authorization")!.slice(7)
          : "");
      if (!token || token.length < 32 || token.length > 200) {
        return reply({ error: "A valid PIPBOOK connection token is required." }, 401, req);
      }

      const tokenHash = await sha256(token);
      const { data: tokenRows, error: tokenError } = await admin.rpc("pipbook_lookup_mt5_connection_token", {
        p_token_hash: tokenHash,
      });
      if (tokenError) throw tokenError;
      const credential = Array.isArray(tokenRows) ? tokenRows[0] : null;
      if (!credential?.connection_id || !credential?.user_id) {
        return reply({ error: "Connection token is invalid or has been revoked." }, 401, req);
      }

      const { data: connection, error: lookupError } = await admin
        .from("mt5_connections")
        .select("id, user_id, account_id, status")
        .eq("id", credential.connection_id)
        .eq("user_id", credential.user_id)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (!connection || connection.status !== "active") {
        return reply({ error: "This PIPBOOK connection is not active." }, 403, req);
      }

      const deals = body?.deals;
      if (!Array.isArray(deals) || deals.length < 1 || deals.length > 500) {
        return reply({ error: "Send between 1 and 500 deal records per sync." }, 400, req);
      }

      const rows = [];
      let maxTicket = 0n;
      for (const deal of deals) {
        const ticket = integerString(deal?.deal_ticket, true);
        const symbol = String(deal?.symbol || "").trim().slice(0, 40);
        const occurredAt = new Date(deal?.occurred_at);
        const volume = decimalString(deal?.volume);
        const price = decimalString(deal?.price, null);
        const profit = decimalString(deal?.profit);
        const commission = decimalString(deal?.commission);
        const swap = decimalString(deal?.swap);
        const fee = decimalString(deal?.fee);
        if (!ticket || !symbol || !Number.isFinite(occurredAt.getTime()) ||
            volume === null || price === null || profit === null ||
            commission === null || swap === null || fee === null) {
          return reply({ error: "A deal contains invalid ticket, symbol, date or numeric values." }, 400, req);
        }
        const ticketBig = BigInt(ticket);
        if (ticketBig > maxTicket) maxTicket = ticketBig;

        rows.push({
          user_id: connection.user_id,
          account_id: connection.account_id,
          connection_id: connection.id,
          deal_ticket: ticket,
          order_ticket: integerString(deal?.order_ticket),
          position_id: integerString(deal?.position_id),
          symbol,
          deal_type: String(deal?.deal_type || "").slice(0, 40) || null,
          entry_type: String(deal?.entry_type || "").slice(0, 40) || null,
          volume,
          price,
          profit,
          commission,
          swap,
          fee,
          occurred_at: occurredAt.toISOString(),
          occurred_at_msc: integerString(deal?.occurred_at_msc),
          magic_number: integerString(deal?.magic_number),
          deal_comment: String(deal?.deal_comment || "").slice(0, 500) || null,
          reason: String(deal?.reason || "").slice(0, 80) || null,
          raw_payload: deal?.raw_payload && typeof deal.raw_payload === "object" && !Array.isArray(deal.raw_payload)
            ? deal.raw_payload
            : {},
        });
      }

      const { data: run, error: runError } = await admin
        .from("mt5_sync_runs")
        .insert({
          user_id: connection.user_id,
          account_id: connection.account_id,
          connection_id: connection.id,
          status: "started",
          records_received: rows.length,
        })
        .select("id")
        .single();
      if (runError) throw runError;
      syncRunId = run.id;

      const { data: inserted, error: insertError } = await admin
        .from("mt5_deals")
        .upsert(rows, { onConflict: "connection_id,deal_ticket", ignoreDuplicates: true })
        .select("id");
      if (insertError) throw insertError;

      const insertedCount = inserted?.length || 0;
      const skippedCount = rows.length - insertedCount;
      const completedAt = new Date().toISOString();

      const { error: finishError } = await admin
        .from("mt5_sync_runs")
        .update({
          status: "completed",
          completed_at: completedAt,
          last_deal_ticket: maxTicket > 0n ? maxTicket.toString() : null,
          records_inserted: insertedCount,
          records_skipped: skippedCount,
        })
        .eq("id", syncRunId);
      if (finishError) throw finishError;

      const { error: connectionUpdateError } = await admin
        .from("mt5_connections")
        .update({ last_seen_at: completedAt, last_sync_at: completedAt })
        .eq("id", connection.id);
      if (connectionUpdateError) throw connectionUpdateError;

      return reply({
        success: true,
        sync_run_id: syncRunId,
        records_received: rows.length,
        records_inserted: insertedCount,
        records_skipped: skippedCount,
        last_deal_ticket: maxTicket > 0n ? maxTicket.toString() : null,
      }, req);
    }

    return reply({ error: "Unknown action. Use connect or sync." }, 400, req);
  } catch (error) {
    console.error("[PIPBOOK MT5 sync]", error);
    if (syncRunId && admin) {
      await admin.from("mt5_sync_runs").update({
        status: "failed",
        completed_at: new Date().toISOString(),
        error_message: "Sync failed during server processing.",
      }).eq("id", syncRunId);
    }
    return reply({ error: "The MT5 request could not be completed. Check the connection and try again." }, 500, req);
  }
});