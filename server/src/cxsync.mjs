// Server-side Channex sync for the CMS with real accounts: every minute, per linked hotel,
//   1. bookings Channex sent (stored and acknowledged by service.mjs) go into the hotel's data;
//   2. availability, rates and restrictions for 500 days are compared with what was last sent, and only changes go out
//      (a full sync at most once in 24 hours, at night), within Channex's limit of 20 ARI requests a minute.
// The browser no longer holds the hotel's Channex token.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256 } from './crypto.mjs';
import { channelKey, channelName } from './channex.mjs';
import { fromOta } from './recon.mjs';

const H = 36e5, VN = 7 * H, DAYS = 500;
const ymd = (t = Date.now()) => new Date(t + VN).toISOString().slice(0, 10);
const plus = (k, n) => new Date(Date.parse(k + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const okPrice = v => Number.isFinite(v) && v >= 1000 && v <= 1e8;
const ok = v => /^\d{4}-\d\d-\d\d$/.test(v || '');
const cln = x => String(x ?? '').replace(/[<>"'`&\\]/g, '').trim();

// ---------- the same sums as the app (src/app.html: cell, cap0, held, cap, booked, rpPrice, cxDays) ----------
function cell(d, r, k) {
  const o = (d.cal || {})[r.id + '|' + k] || {}, g = new Date(k + 'T00:00:00Z').getUTCDay(), w = d.we;
  return { rate: o.rate ?? Math.round(r.base * (w && w.on && w.d.includes(g) ? 1 + w.p / 100 : 1) / 1000) * 1000, cap: o.cap ?? r.total, ms: o.ms ?? 1, cta: !!o.cta, ctd: !!o.ctd, cl: !!o.cl };
}
const rI = (b, x) => x.ci || b.ci, rO = (b, x) => x.co || b.co, rOn = (b, x, k) => rI(b, x) <= k && k < rO(b, x) && !(b.rel && k >= b.rel);
export function ari(d, from = ymd(), n = DAYS) {
  const act = (d.book || []).filter(b => b.st !== 'x'), blocks = d.blocks || [], rs = d.rs || {}, today = ymd();
  const blk = (r, k) => blocks.filter(x => x.rid === r.id && x.from <= k && k <= x.to).length;
  const held = (r, k) => k !== today ? 0 : (r.units || []).filter(u => { const s = rs[u] || { st: 'clean' }; return (s.st === 'repair' || (s.st === 'dirty' && s.early)) && !blocks.some(x => x.rid === r.id && x.u === u && x.from <= k && k <= x.to) && !act.some(b => b.ph !== 'out' && b.rooms.some(x => x.t === r.id && x.u === u && rOn(b, x, k))); }).length;
  const plans = (d.rp || []).filter(p => p.on);
  const out = [];
  for (const r of d.rooms || []) {
    const days = [];
    for (let i = 0; i < n; i++) {
      const k = plus(from, i), c = cell(d, r, k), cap0 = Math.max(0, (d.mode === 'manual' ? c.cap : r.total) - blk(r, k)), cap = Math.max(0, cap0 - held(r, k));
      const booked = act.reduce((a, b) => a + b.rooms.filter(x => x.t === r.id && rOn(b, x, k)).length, 0), rates = {};
      for (const p of plans) { const v = !p.adj && !p.add ? c.rate : Math.max(0, Math.round(c.rate * (1 + (p.adj || 0) / 100) / 1000) * 1000 + (p.add || 0)); if (okPrice(v)) rates[p.id] = v; }
      days.push({ date: k, availability: Math.max(0, cap - booked), stop: c.cl, minStay: c.ms || 1, cta: c.cta, ctd: c.ctd, rates });
    }
    out.push({ id: r.id, days });
  }
  return out;
}
// ---------- Channex values, with consecutive equal days merged into one range ----------
export function values(pid, maps, rooms) {
  const A = [], R = [];
  for (const room of rooms) {
    const rt = maps.room[room.id]; if (!rt) continue;
    for (const d of room.days) {
      A.push({ k: `a|${rt}`, date: d.date, v: { property_id: pid, room_type_id: rt, availability: d.availability } });
      for (const [plan, price] of Object.entries(d.rates)) {
        const rp = maps.plan[`${room.id}|${plan}`]; if (!rp) continue;
        R.push({ k: `r|${rp}`, date: d.date, v: { property_id: pid, rate_plan_id: rp, rate: price.toFixed(2), min_stay_arrival: Math.max(1, d.minStay | 0), closed_to_arrival: d.cta, closed_to_departure: d.ctd, stop_sell: d.stop } });
      }
    }
  }
  return { A, R };
}
export function ranges(list) {
  const by = new Map(); for (const x of list) { if (!by.has(x.k)) by.set(x.k, []); by.get(x.k).push(x); }
  const out = [];
  for (const L of by.values()) {
    L.sort((a, b) => a.date < b.date ? -1 : 1); let cur = null;
    for (const x of L) {
      const s = JSON.stringify(x.v);
      if (cur && cur.s === s && plus(cur.to, 1) === x.date) { cur.to = x.date; continue; }
      if (cur) out.push({ ...cur.v, date_from: cur.from, date_to: cur.to });
      cur = { s, v: x.v, from: x.date, to: x.date };
    }
    if (cur) out.push({ ...cur.v, date_from: cur.from, date_to: cur.to });
  }
  return out;
}
// ---------- Channex booking -> the hotel's booking (the app's cxApply, without room assignment: the desk assigns) ----------
export function applyRevision(d, rv) {
  const b = rv.booking; if (!b || (rv.problems || []).length) return 'problem';
  if (!ok(b.ci) || !ok(b.co) || b.co <= b.ci) return 'problem';
  const rooms = (b.rooms || []).map(x => ({ t: x.t, u: null }));
  if (rv.status !== 'cancelled' && (!rooms.length || rooms.some(x => !(d.rooms || []).find(r => r.id === x.t)))) return 'problem';
  d.book = d.book || [];
  const ch = b.ch; if (ch && ch !== 'direct' && rv.status !== 'cancelled') addChannel(d, ch, b.chn);
  const ex = d.book.find(x => x.cxId && x.cxId === b.channexBookingId) || (b.ota ? d.book.find(x => x.ota === b.ota && x.ch === ch) : null);
  if (rv.status === 'cancelled' || b.st === 'x') { if (ex && ex.st !== 'x') { ex.st = 'x'; return ['cancelled', ex]; } return 'noop'; }
  const guest = cln(b.guest || 'Khách OTA').slice(0, 60), money = { ...(b.col ? { col: b.col } : {}), ...(Number.isFinite(b.cm) ? { cm: b.cm, cms: 'cx' } : {}) };
  const col = b.col || ((d.ch || {})[ch] || {}).col || 'prop', keepCm = ex && (ex.cms === 'man' || ex.cms === 'file'), O = fromOta(d, ch, b.total, col, keepCm ? ex.cm : b.cm, b.co, b), op = { ...((ex && ex.op) || {}), ...O.op }, total = O.ra.m === 'f' && op.s > 0 ? op.s : O.total;
  if (ex) {
    const same = ex.rooms.length === rooms.length && ex.rooms.every((x, i) => x.t === rooms[i].t);
    Object.assign(ex, { ci: b.ci, co: b.co, guest, phone: cln(b.phone || ''), email: cln(b.email || ''), total, oa: total, ra: O.ra, op, pm: true, st: 'ok', cxId: b.channexBookingId, ...(keepCm ? {} : money) });
    ex.tax = !ex.tax || !ex.tax.gv ? O.tax : { ...ex.tax, incl: true };
    if (!same) ex.rooms = rooms;
    return ['updated', ex];
  }
  const T = d.tax || {}, nb = { id: 'cx' + sha256(String(b.channexBookingId || b.ota || rv.revisionId)).slice(0, 10), code: 'BK' + String(d.seq = (d.seq || 0) + 1).padStart(5, '0'), ota: cln(b.ota || ''), cxId: b.channexBookingId, guest, phone: cln(b.phone || ''), email: cln(b.email || ''), rooms, ci: b.ci, co: b.co, ch: d.ch && d.ch[ch] ? ch : 'direct', rp: (d.rp || []).some(p => p.id === b.rp) ? b.rp : 'bar', st: 'ok', ph: '', note: cln(b.note || '').slice(0, 300), svc: [], cost: [], pay: [], tax: O.tax, cit: '14:00', cot: '12:00', total, oa: total, ra: O.ra, op, pm: true, ...money };
  d.book.push(nb); return ['created', nb];
}

// a channel the hotel did not have yet: it appears in the hotel's channel list as soon as a booking arrives from it
export function addChannel(d, k, name) {
  d.ch = d.ch || {}; const c = d.ch[k];
  if (!c) { d.ch[k] = { on: true, allow: true, mk: 0, last: '', n: channelName(k) || cln(name || k).slice(0, 40), nw: 1 }; return true; }
  if (!c.allow && !c.cid) c.allow = true;
  return false;
}
// the hotel's channel connections in Channex: names, running or not, the price markup set on the mapping
const pct = s => { for (const o of [s && s.derived_option, ...((s && s.rate_plans) || []).map(r => r && r.settings && r.settings.derived_option)]) for (const [k, v] of ((o && o.rate) || [])) if (k === 'increase_by_percent' && Number.isFinite(+v)) return +v; return 0; };
export function applyChannels(d, list) {
  d.ch = d.ch || {}; const seen = new Set(); let n = 0;
  for (const x of list) {
    const a = x.attributes || x, k = channelKey(a.channel) !== 'direct' ? channelKey(a.channel) : channelKey(a.title);
    if (k === 'direct' || seen.has(k)) continue; seen.add(k);
    const o = d.ch[k] || {}, r = { ...o, cid: String(x.id || a.id || ''), n: channelName(k) || cln(a.title || a.channel || k).slice(0, 40), on: !!a.is_active, allow: true, mk: pct({ derived_option: (a.settings || {}).derived_option, rate_plans: a.rate_plans }), last: o.last || '' };
    if (JSON.stringify(r) !== JSON.stringify(o)) { d.ch[k] = r; n++; }
  }
  for (const [k, c] of Object.entries(d.ch)) if (c.cid && !seen.has(k)) { d.ch[k] = { ...c, on: false, allow: false }; delete d.ch[k].cid; n++; }
  return n;
}

export function makeCxSync({ state, store, service, client, config, push, log = console }) {
  const st0 = state; state = { load: async () => { const c = await st0.get(); return { v: c.v, doc: c.doc ? JSON.parse(c.doc) : null }; }, put: (v, s) => st0.put(v, s) };
  const dir = dirname(config.dbPath || './data/x.db'), file = t => join(dir, `ari-${t.replace(/[^\w-]/g, '')}.json`);
  const sent = new Map(), busy = new Set(), status = new Map();
  const loadSent = t => { if (sent.has(t)) return sent.get(t); let s = { at: 0, full: 0, v: {} }; try { s = JSON.parse(readFileSync(file(t), 'utf8')); } catch {} sent.set(t, s); return s; };
  const saveSent = (t, s) => { try { mkdirSync(dir, { recursive: true }); writeFileSync(file(t), JSON.stringify(s)); } catch (e) { log.error('ari snapshot:', e.message); } };
  const tenantOf = d => d && d.cx && d.cx.token ? store.tenantByToken(sha256(d.cx.token)) : null;
  // bookings into the hotel's data, saved before Channex's copies are marked applied
  async function inbound(tid, tenant) {
    const pend = store.pending(tenant.id); if (!pend.length) return 0;
    for (let i = 0; i < 6; i++) {
      const { v, doc } = await state.load(), d = doc.data[tid]; if (!d) return 0;
      const before = { tenants: doc.tenants, data: { [tid]: { ev: [...(d.ev || [])] } } }, done = [], ev = [];
      for (const rv of pend) {
        const r = applyRevision(d, rv), k = Array.isArray(r) ? r[0] : r;
        if (k === 'problem') { ev.push({ k: 'cxp', x: cln(rv.booking && (rv.booking.ota || rv.booking.code) || rv.bookingId || '').slice(0, 40) }); continue; }   // stays in the queue for the admin
        done.push(rv.revisionId); if (Array.isArray(r)) ev.push({ k: 'otab', x: r[1].code, a: k, ch: r[1].ch, cn: ((d.ch || {})[r[1].ch] || {}).n || '', ci: r[1].ci });
      }
      const seen = new Set((d.ev || []).filter(e => e.k === 'cxp').map(e => e.x));
      d.ev = [...ev.filter(e => e.k !== 'cxp' || !seen.has(e.x)).map(e => ({ id: sha256(Math.random() + e.x).slice(0, 12), t: Date.now(), by: 'Channex', r: 'front', ...e })), ...(d.ev || [])].slice(0, 200);
      if ((await state.put(v, JSON.stringify(doc))).ok) {
        // a problem stays pending in the queue for the admin; everything else is marked applied
        for (const id of done) store.markApplied(tenant.id, id);
        if (push) push.changed(before, doc).catch(() => {});
        return done.length;
      }
    }
    throw new Error('booking save conflict');
  }
  async function outbound(tid, tenant, d, force) {
    const pid = tenant.channex_property_id, maps = store.maps(tenant.id), s = loadSent(tid), now = Date.now();
    const { A, R } = values(pid, maps, ari(d)), hour = new Date(now + VN).getUTCHours();
    const full = force === 'full' || !s.full || (now - s.full > 24 * H && hour >= 1 && hour < 5);
    const changed = L => full ? L : L.filter(x => s.v[x.k + '|' + x.date] !== JSON.stringify(x.v));
    const a = ranges(changed(A)), r = ranges(changed(R));
    if (!a.length && !r.length) return { a: 0, r: 0 };
    if (a.length) { const x = await client.api('POST', '/availability', { values: a }); if (!x.ok) throw new Error(`Channex availability: HTTP ${x.status} ${(x.text || '').slice(0, 200)}`); }
    if (r.length) { const x = await client.api('POST', '/restrictions', { values: r }); if (!x.ok) throw new Error(`Channex restrictions: HTTP ${x.status} ${(x.text || '').slice(0, 200)}`); }
    const v = full ? {} : s.v; for (const x of [...A, ...R]) v[x.k + '|' + x.date] = JSON.stringify(x.v);
    const keep = new Set([...A, ...R].map(x => x.k + '|' + x.date)); for (const k of Object.keys(v)) if (!keep.has(k)) delete v[k];
    const ns = { at: now, full: full ? now : s.full, v }; sent.set(tid, ns); saveSent(tid, ns); store.touch(tenant.id, 'push');
    return { a: a.length, r: r.length, full };
  }
  // channel list from Channex, every 15 minutes or on a forced sync
  const chAt = new Map();
  async function channels(tid, tenant, force) {
    if (!force && Date.now() - (chAt.get(tid) || 0) < 15 * 60e3) return; chAt.set(tid, Date.now());
    const L = [];
    for (let p = 1; p <= 5; p++) {
      const x = await client.api('GET', `/channels?filter[property_id]=${encodeURIComponent(tenant.channex_property_id)}&pagination[page]=${p}&pagination[limit]=100`);
      if (!x.ok) { log.error('channex channels', tid, x.status); return; }
      const data = (x.json && x.json.data) || []; L.push(...data); if (data.length < 100) break;
    }
    for (let i = 0; i < 6; i++) { const { v, doc } = await state.load(), d = doc.data[tid]; if (!d || !applyChannels(d, L)) return; if ((await state.put(v, JSON.stringify(doc))).ok) return; }
  }
  // one hotel: pull, apply, push
  async function syncOne(tid, force) {
    if (busy.has(tid)) return { busy: true }; busy.add(tid);
    try {
      const { doc } = await state.load(), d = doc && doc.data[tid], tenant = tenantOf(d);
      if (!tenant || !tenant.channex_property_id) return { off: true };
      if (force) await service.pullFeed(tenant);
      await channels(tid, tenant, force);
      const n = await inbound(tid, tenant);
      const d2 = n ? (await state.load()).doc.data[tid] : d, o = await outbound(tid, tenant, d2, force);
      const st = { t: Date.now(), ok: true, n, ...o }; status.set(tid, st); return st;
    } catch (e) { const st = { t: Date.now(), ok: false, err: e.message.slice(0, 300) }; status.set(tid, st); log.error('channex sync', tid, e.message); return st; }
    finally { busy.delete(tid); }
  }
  async function tick() {
    let doc; try { doc = (await state.load()).doc; } catch { return; }
    for (const t of (doc && doc.tenants) || []) if (tenantOf(doc.data[t.id])) await syncOne(t.id);
  }
  return { tick, syncOne, status: tid => status.get(tid) || null };
}
