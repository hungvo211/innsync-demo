import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, safeEqual } from './crypto.mjs';

const MAX_BODY = 2 * 1024 * 1024;
const MAX_STATE = 25 * 1024 * 1024;
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };

function readJson(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > max) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('invalid JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}

// Simple in-memory rate limit per token/IP (replace with a shared store when running several instances)
function limiter(max, windowMs) {
  const hits = new Map();
  return key => {
    const now = Date.now(), h = (hits.get(key) || []).filter(t => now - t < windowMs);
    h.push(now); hits.set(key, h);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(t => now - t < windowMs)) hits.delete(k);
    return h.length <= max;
  };
}

export function createApp({ store, service, config, state }) {
  const allow = limiter(240, 60_000);
  const badGate = limiter(10, 60_000);
  const send = (res, status, body, extra = {}) => {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': config.corsOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', ...extra });
    res.end(data);
  };
  const clientIp = req => (config.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
  const bearer = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'), path = url.pathname, method = req.method;
      if (method === 'OPTIONS') return send(res, 204, {});
      if (path === '/healthz') return send(res, 200, { ok: true });

      // --- web app + shared state (test deployments: gated by SITE_PASSWORD) ---
      const isWeb = path in STATIC || path === '/api/state';
      if (isWeb) {
        if (config.sitePassword) {
          const m = (req.headers.authorization || '').match(/^Basic\s+(.+)$/i);
          const pw = m ? Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':') : '';
          if (!safeEqual(pw, config.sitePassword)) {
            if (m && !badGate(clientIp(req))) return send(res, 429, { error: 'too many attempts' });
            res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Innsync test", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
            return res.end('Cần mật khẩu truy cập');
          }
        }
        if (path === '/api/state') {
          if (!state) return send(res, 404, { error: 'state storage not enabled' });
          if (method === 'GET') {
            const cur = await state.get(), want = url.searchParams.get('v');
            if (want !== null && Number(want) === cur.v) return send(res, 200, { v: cur.v, same: true });
            return send(res, 200, { v: cur.v, doc: cur.doc ? JSON.parse(cur.doc) : null });
          }
          if (method === 'PUT') {
            const b = await readJson(req, MAX_STATE), d = b.doc;
            if (!Number.isInteger(b.v) || b.v < 0 || !d || typeof d !== 'object' || !Array.isArray(d.users) || !Array.isArray(d.tenants) || !d.data || typeof d.data !== 'object') return send(res, 400, { error: 'invalid state' });
            const r = await state.put(b.v, JSON.stringify(d));
            return r.ok ? send(res, 200, { v: r.v }) : send(res, 409, { error: 'conflict', v: r.v });
          }
          return send(res, 405, { error: 'method not allowed' });
        }
        if (method !== 'GET' || !config.webRoot) return send(res, 404, { error: 'not found' });
        const [file, type] = STATIC[path];
        try {
          const body = await readFile(join(config.webRoot, file));
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
          return res.end(body);
        } catch { return send(res, 404, { error: 'not found' }); }
      }
      const noChannex = config.channexKey === '';
      if (noChannex && (path.startsWith('/api/v1/') || path.startsWith('/admin/') || path === '/webhooks/channex')) return send(res, 503, { error: 'Channex chưa được cấu hình trên máy chủ này' });
      if (!allow(clientIp(req) + '|' + (bearer(req) || '').slice(0, 12))) return send(res, 429, { error: 'too many requests' });

      // --- Channex webhook (shared secret header; treat as untrusted until verified) ---
      if (path === '/webhooks/channex' && method === 'POST') {
        if (!safeEqual(req.headers['x-channex-webhook-secret'] || '', config.webhookSecret)) return send(res, 401, { error: 'unauthorized' });
        const body = await readJson(req);
        const p = body.payload || {}, pid = p.property_id || body.property_id, rid = p.revision_id;
        const tenant = pid && store.tenantByProperty(pid);
        if (!tenant) return send(res, 200, { ignored: 'unknown property' });      // 200 so Channex does not retry forever
        if (!rid) return send(res, 200, { ignored: 'no revision_id (event ' + body.event + ')' });
        const r = await service.processRevision(tenant, rid);
        // 5xx makes Channex retry; only return it if we could not store the revision
        return send(res, r.error ? 502 : 200, r);
      }

      // --- admin: provisioning ---
      if (path === '/admin/tenants' && method === 'POST') {
        if (!safeEqual(bearer(req), config.adminToken)) return send(res, 401, { error: 'unauthorized' });
        const r = await service.linkTenant(await readJson(req));
        const { status, ...rest } = r; return send(res, status, rest);
      }

      // --- tenant API ---
      if (path.startsWith('/api/v1/')) {
        const tok = bearer(req), tenant = tok && store.tenantByToken(sha256(tok));
        if (!tenant) return send(res, 401, { error: 'unauthorized' });
        if (path === '/api/v1/status' && method === 'GET') return send(res, 200, { tenant: tenant.id, name: tenant.name, linked: !!tenant.channex_property_id, lastPushAt: tenant.last_push_at, lastPullAt: tenant.last_pull_at, inbound: store.counts(tenant.id) });
        if (path === '/api/v1/ari' && method === 'POST') { const { status, ...r } = await service.pushTenantAri(tenant, await readJson(req)); return send(res, status, r); }
        if (path === '/api/v1/sync/pull' && method === 'POST') { const { status, ...r } = await service.pullFeed(tenant); return send(res, status, r); }
        if (path === '/api/v1/inbound' && method === 'GET') return send(res, 200, { revisions: store.pending(tenant.id) });
        const m = path.match(/^\/api\/v1\/inbound\/([\w-]+)\/applied$/);
        if (m && method === 'POST') return send(res, 200, { applied: store.markApplied(tenant.id, m[1]) });
        return send(res, 404, { error: 'not found' });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error('request failed:', e.message);
      send(res, status, { error: status >= 500 ? 'internal error' : e.message });
    }
  });
}
