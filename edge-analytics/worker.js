/**
 * Cloudflare Worker + D1 free edge analytics collector for AI-Hardware-Studio on GitHub Pages.
 * Exposes the exact same API contract as FastAPI /api/analytics/*:
 *   - POST /api/analytics/collect         (public visitor beacon: records real CF-Connecting-IP, country, city, timestamp, clicks)
 *   - GET  /api/analytics/overview        (admin-protected via X-Analytics-Admin-Key)
 *   - GET  /api/analytics/events          (admin-protected via X-Analytics-Admin-Key)
 *   - GET  /api/analytics/export.csv      (admin-protected via X-Analytics-Admin-Key)
 */

function maskIp(ip) {
  if (!ip || ip === "unknown") return "unknown";
  if (ip.includes(".")) {
    const p = ip.split(".");
    return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.*` : `${ip.slice(0, 6)}.*`;
  }
  if (ip.includes(":")) {
    const p = ip.split(":");
    return `${p.slice(0, 3).join(":")}::*`;
  }
  return "***";
}

function detectDevice(ua) {
  const s = (ua || "").toLowerCase();
  if (!s) return "unknown";
  if (/bot|crawler|spider|curl|headless/.test(s)) return "bot";
  if (/ipad|tablet/.test(s)) return "tablet";
  if (/iphone|android|mobile/.test(s)) return "mobile";
  return "desktop";
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "*")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin =
    allowed.includes("*") || allowed.includes(origin) ? origin || "*" : allowed[0] || "*";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Analytics-Admin-Key, Authorization",
    Vary: "Origin",
  };
}

function jsonResp(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function requireAdmin(request, env) {
  const expected = (env.ADMIN_TOKEN || "").trim();
  if (!expected) return false;
  const provided = (
    request.headers.get("X-Analytics-Admin-Key") ||
    (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "")
  ).trim();
  return provided.length > 0 && provided === expected;
}

function cutoffIso(days) {
  const d = Math.max(1, Math.min(Number(days) || 7, 365));
  return new Date(Date.now() - d * 86400 * 1000).toISOString();
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");

    if (path === "/api/analytics/ping") {
      return jsonResp({ ok: true, engine: "cloudflare-worker-d1" }, 200, cors);
    }

    // 1. Public event beacon ingestion
    if (request.method === "POST" && path === "/api/analytics/collect") {
      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResp({ detail: "Invalid JSON" }, 400, cors);
      }
      const items = Array.isArray(body.events) && body.events.length > 0 ? body.events : [body];
      const ip = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "unknown";
      const masked = maskIp(ip);
      const cf = request.cf || {};
      const country = String(cf.country || request.headers.get("CF-IPCountry") || "").slice(0, 16);
      const city = String(cf.city || "").slice(0, 64);
      const ua = String(request.headers.get("User-Agent") || "").slice(0, 320);
      const device = detectDevice(ua);
      const now = new Date().toISOString();

      const stmt = env.DB.prepare(
        `INSERT INTO analytics_events (
          created_at, event_type, event_name, path, user_id, username,
          session_id, project_id, ip_address, ip_masked, country, city,
          user_agent, device_type, referrer, duration_ms, meta_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const batch = [];
      for (const item of items.slice(0, 50)) {
        if (!item || !item.event_name) continue;
        batch.push(
          stmt.bind(
            now,
            String(item.event_type || "click").slice(0, 48),
            String(item.event_name).slice(0, 120),
            String(item.path || "").slice(0, 240),
            String(item.user_id || "").slice(0, 64),
            String(item.username || "").slice(0, 64),
            String(item.session_id || ip).slice(0, 80),
            String(item.project_id || "").slice(0, 64),
            ip.slice(0, 64),
            masked.slice(0, 64),
            country,
            city,
            ua,
            device,
            String(item.referrer || "").slice(0, 240),
            item.duration_ms != null ? Number(item.duration_ms) : null,
            JSON.stringify(item.meta || {}).slice(0, 2000)
          )
        );
      }
      if (batch.length > 0) {
        await env.DB.batch(batch);
      }
      return jsonResp({ ok: true, recorded: batch.length }, 200, cors);
    }

    // Admin-protected analytics reads
    if (!requireAdmin(request, env)) {
      return jsonResp({ detail: "Invalid or missing X-Analytics-Admin-Key" }, 403, cors);
    }

    const days = Math.max(1, Math.min(Number(url.searchParams.get("days")) || 7, 365));
    const maskFlag = url.searchParams.get("mask_ip") !== "false";
    const cutoff = cutoffIso(days);
    const todayStart = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
    const ipCol = maskFlag ? "ip_masked" : "ip_address";

    if (request.method === "GET" && path === "/api/analytics/overview") {
      const kpi = await env.DB.prepare(
        `SELECT
          COUNT(*) AS total_events,
          SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS page_views,
          SUM(CASE WHEN event_type IN ('click','feature_use') THEN 1 ELSE 0 END) AS interactions,
          SUM(CASE WHEN event_type IN ('pipeline_run','agent_chat') THEN 1 ELSE 0 END) AS compute_actions,
          COUNT(DISTINCT CASE WHEN session_id != '' THEN session_id ELSE ip_address END) AS unique_visitors,
          COUNT(DISTINCT ip_address) AS unique_ips,
          COUNT(DISTINCT CASE WHEN username != '' THEN username END) AS active_users
        FROM analytics_events WHERE created_at >= ?`
      ).bind(cutoff).first();

      const today = await env.DB.prepare(
        `SELECT
          COUNT(*) AS today_events,
          COUNT(DISTINCT ip_address) AS today_unique_ips,
          COUNT(DISTINCT CASE WHEN session_id != '' THEN session_id ELSE ip_address END) AS today_visitors
        FROM analytics_events WHERE created_at >= ?`
      ).bind(todayStart).first();

      const bucketLen = days === 1 ? 13 : 10;
      const series = (
        await env.DB.prepare(
          `SELECT substr(created_at, 1, ${bucketLen}) AS bucket,
                  COUNT(*) AS events,
                  SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS page_views,
                  COUNT(DISTINCT ip_address) AS unique_ips
           FROM analytics_events WHERE created_at >= ? GROUP BY bucket ORDER BY bucket ASC`
        ).bind(cutoff).all()
      ).results;

      const topEvents = (
        await env.DB.prepare(
          `SELECT event_type, event_name, COUNT(*) AS count, COUNT(DISTINCT ip_address) AS unique_ips
           FROM analytics_events WHERE created_at >= ? GROUP BY event_type, event_name ORDER BY count DESC LIMIT 12`
        ).bind(cutoff).all()
      ).results;

      const devices = (
        await env.DB.prepare(
          `SELECT device_type, COUNT(*) AS count FROM analytics_events WHERE created_at >= ? GROUP BY device_type ORDER BY count DESC`
        ).bind(cutoff).all()
      ).results;

      const countries = (
        await env.DB.prepare(
          `SELECT CASE WHEN country = '' THEN 'UNKNOWN' ELSE country END AS country, COUNT(*) AS count, COUNT(DISTINCT ip_address) AS unique_ips
           FROM analytics_events WHERE created_at >= ? GROUP BY country ORDER BY count DESC LIMIT 10`
        ).bind(cutoff).all()
      ).results;

      const topIps = (
        await env.DB.prepare(
          `SELECT ${ipCol} AS ip, MAX(country) AS country, MAX(city) AS city, COUNT(*) AS hits,
                  COUNT(DISTINCT event_name) AS actions, MAX(username) AS last_user, MAX(created_at) AS last_seen
           FROM analytics_events WHERE created_at >= ? GROUP BY ip_address ORDER BY hits DESC LIMIT 15`
        ).bind(cutoff).all()
      ).results;

      return jsonResp(
        {
          days,
          mask_ip: maskFlag,
          source: "cloudflare_edge_d1",
          kpi: {
            total_events: Number(kpi?.total_events || 0),
            page_views: Number(kpi?.page_views || 0),
            interactions: Number(kpi?.interactions || 0),
            compute_actions: Number(kpi?.compute_actions || 0),
            unique_visitors: Number(kpi?.unique_visitors || 0),
            unique_ips: Number(kpi?.unique_ips || 0),
            active_users: Number(kpi?.active_users || 0),
            today_events: Number(today?.today_events || 0),
            today_unique_ips: Number(today?.today_unique_ips || 0),
            today_visitors: Number(today?.today_visitors || 0),
          },
          series,
          top_events: topEvents,
          devices,
          countries,
          top_ips: topIps,
        },
        200,
        cors
      );
    }

    if (request.method === "GET" && path === "/api/analytics/events") {
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit")) || 80, 500));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      const evType = (url.searchParams.get("event_type") || "").trim();
      const search = (url.searchParams.get("search") || "").trim();

      const clauses = ["created_at >= ?"];
      const binds = [cutoff];
      if (evType) {
        clauses.push("event_type = ?");
        binds.push(evType);
      }
      if (search) {
        const q = `%${search}%`;
        clauses.push("(event_name LIKE ? OR ip_address LIKE ? OR ip_masked LIKE ? OR username LIKE ?)");
        binds.push(q, q, q, q);
      }
      const where = clauses.join(" AND ");
      const cnt = await env.DB.prepare(`SELECT COUNT(*) AS c FROM analytics_events WHERE ${where}`).bind(...binds).first();
      const rows = (
        await env.DB.prepare(
          `SELECT id, created_at, event_type, event_name, path, user_id, username, session_id, project_id,
                  ${ipCol} AS ip, country, city, device_type, user_agent, referrer, duration_ms, meta_json
           FROM analytics_events WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`
        )
          .bind(...binds, limit, offset)
          .all()
      ).results;

      const events = rows.map((r) => {
        let meta = {};
        try {
          meta = JSON.parse(r.meta_json || "{}");
        } catch {}
        const { meta_json: _, ...rest } = r;
        return { ...rest, meta };
      });
      return jsonResp({ total: Number(cnt?.c || 0), limit, offset, mask_ip: maskFlag, events }, 200, cors);
    }

    if (request.method === "GET" && path === "/api/analytics/export.csv") {
      const rows = (
        await env.DB.prepare(
          `SELECT id, created_at, event_type, event_name, path, username, session_id, project_id,
                  ${ipCol} AS ip, country, city, device_type, duration_ms, meta_json
           FROM analytics_events WHERE created_at >= ? ORDER BY id DESC LIMIT 10000`
        ).bind(cutoff).all()
      ).results;
      const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const header = "id,created_at_utc,event_type,event_name,path,username,session_id,project_id,ip,country,city,device_type,duration_ms,meta_json";
      const lines = [
        header,
        ...rows.map((r) =>
          [r.id, r.created_at, r.event_type, r.event_name, r.path, r.username, r.session_id, r.project_id, r.ip, r.country, r.city, r.device_type, r.duration_ms, r.meta_json]
            .map(esc)
            .join(",")
        ),
      ];
      return new Response("\ufeff" + lines.join("\r\n"), {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="studio-edge-analytics-${days}d.csv"`,
        },
      });
    }

    return jsonResp({ detail: "Not found" }, 404, cors);
  },
};
