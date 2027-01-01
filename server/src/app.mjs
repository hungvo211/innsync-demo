import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { makeSealer, sha256, safeEqual } from './crypto.mjs';
import { backupIndex, checkCode, newBackup, newSecret, uri } from './totp.mjs';
import { DPA_V, blank, keepCtr, needDpa, orgOf, parties, render, sign } from './dpa.mjs';
import { otaChecks } from './recon.mjs';
import { makeCxSync } from './cxsync.mjs';
import { newToken } from './crypto.mjs';
import { newKey, record as bankRecord, verify as bankVerify } from './sepay.mjs';
import { attOn, clockOp, clockView, lateChecks, makeClock, openRec, shiftAt, nextShift, shiftRole } from './staff.mjs';
import { hotelsOf, resolve, checkHash, makeSessions, mayLogin, mayReset2fa, mergeFrom, needs2fa, preHash, uses2fa, viewFor, wrapHash } from './auth.mjs';
import { histApi } from './hist.mjs';
import { chatApi, guestApi, LATE_MIN, tidy } from './chat.mjs';
import { plansOf, PROMO, publicOffer, signUp, signupOpen, subApi, TOS } from './plans.mjs';
import { makePush, validSub } from './push.mjs';

const MAX_BODY = 2 * 1024 * 1024;
const MAX_STATE = 25 * 1024 * 1024;
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], '/icon.svg': ['icon.svg', 'image/svg+xml'], '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'], '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'], '/g': ['guest.html', 'text/html; charset=utf-8'] };
// readers for identity papers; the folder number changes with every new version, so browsers may keep them
const OCR_FILES = { 'tesseract.min.js': 'text/javascript; charset=utf-8', 'worker.min.js': 'text/javascript; charset=utf-8', 'tesseract-core-simd-lstm.wasm.js': 'text/javascript; charset=utf-8', 'zxing.js': 'text/javascript; charset=utf-8', 'zxing_reader.wasm': 'application/wasm', 'vie.traineddata.gz': 'application/octet-stream' };
for (const [f, type] of Object.entries(OCR_FILES)) STATIC['/ocr/1/' + f] = ['ocr/1/' + f, type];

function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > max) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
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
  const hit = key => {
    const now = Date.now(), h = (hits.get(key) || []).filter(t => now - t < windowMs);
    h.push(now); hits.set(key, h);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(t => now - t < windowMs)) hits.delete(k);
    return h.length <= max;
  };
  hit.undo = key => { const h = hits.get(key); if (h) h.pop(); };       // a correct password does not count as an attempt
  return hit;
}

const validState = ({ v, doc: d }) => Number.isInteger(v) && v >= 0 && !!d && typeof d === 'object' && Array.isArray(d.users) && Array.isArray(d.tenants) && !!d.data && typeof d.data === 'object';

export function createApp({ store, service, config, state, client = null }) {
  const allow = limiter(240, 60_000), sepayIp = limiter(120, 60_000);
  const badGate = limiter(10, 60_000);
  const tryIp = limiter(20, 300_000), tryUser = limiter(10, 300_000);
  const leadIp = limiter(5, 3600_000), leadAll = limiter(200, 86400_000);
  const fpIp = limiter(10, 3600_000), fpUser = limiter(3, 3600_000);
  const suTry = limiter(20, 3600_000), suIp = limiter(3, 86400_000), suAll = limiter(30, 86400_000);     // sign-up: attempts per address, then accounts per address and in total
  const tryCode = limiter(10, 900_000), used = new Map(), pending = new Map();      // used: last accepted time step per account
  const sealer = makeSealer(config.dataKey), sessions = makeSessions(config.dataKey), clock = makeClock(config.dataKey);
  // how long one sign-in lasts: owners and office roles stay signed in (90 days, renewed while used); front desk and housekeeping 12 hours,
  // or until the end of their shift when the hotel uses the time clock
  const bound = (u, doc) => { const m = resolve(u, doc); return shiftRole(m) ? (attOn(doc, u.t) ? 'clock' : 'shift') : null; };
  const mint = (u, doc) => { const b = bound(u, doc), now = Date.now(); if (b === 'clock') { const w = shiftAt(doc.data[u.t], u.id, now); return sessions.cookie(u, w ? Math.min(w.z, now + 16 * 3600e3) : now + 60e3); } return sessions.cookie(u, now + (b ? 12 * 3600e3 : 90 * 864e5)); };
  const vnT = t => new Date(t + 7 * 3600e3).toISOString().replace(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d).*/, '$4 $3/$2');
  const offShift = (u, doc) => { if (bound(u, doc) !== 'clock' || shiftAt(doc.data[u.t], u.id, Date.now())) return null; const n = nextShift(doc.data[u.t], u.id, Date.now()); return `Ngoài giờ ca của bạn. ${n ? `Ca tới: ${n.n} lúc ${vnT(n.s)}.` : 'Bạn chưa được xếp ca, hãy hỏi chủ khách sạn.'}`; };
  // once a minute: late arrivals and forgotten clock-outs go to the owner's notifications
  // Channex: bookings into the hotels' data and only changed availability, rates and restrictions out, every minute (server side)
  const cx = service && client && state ? makeCxSync({ state, store, service, client, config, push }) : null;
  if (cx) { const cxT = setInterval(() => cx.tick().catch(e => console.error('channex tick:', e.message)), 60_000); cxT.unref(); }
  let tick = 0;
  const lateT = setInterval(async () => {
    try {
      for (let i = 0; i < 3; i++) {
        const { v, doc } = await load(); if (!doc || !doc.tenants) return;
        // late staff (time clock) and OTA payouts overdue past the owner's limit (checked every 10 minutes)
        const E = [...(doc.tenants.some(t => attOn(doc, t.id)) ? lateChecks(doc) : []), ...(++tick % 10 === 1 ? otaChecks(doc) : [])]; if (!E.length) return;
        const before = { tenants: doc.tenants, data: Object.fromEntries(doc.tenants.map(t => [t.id, { ev: [...((doc.data[t.id] || {}).ev || [])] }])) };
        for (const [t, e] of E) { const d = doc.data[t]; if (e.k === 'otal') { d.otan = [...e.ids, ...(d.otan || [])].slice(0, 5000); delete e.ids; } d.ev = [{ id: randomUUID().replace(/-/g, '').slice(0, 12), t: Date.now(), r: 'front', ...e }, ...(d.ev || [])].slice(0, 200); }
        if ((await state.put(v, JSON.stringify(doc))).ok) { if (push) push.changed(before, doc).catch(() => {}); return; }
      }
    } catch (e) { console.error('clock check failed:', e.message); }
  }, 60_000); lateT.unref();
  const push = state && state.subs ? makePush({ state, secret: config.dataKey, contact: /^https:/.test(config.publicUrl || '') ? config.publicUrl : 'https://innsync.vn', send: config.pushSend }) : null;
  const load = async () => { const cur = await state.get(); return { v: cur.v, doc: cur.doc ? JSON.parse(cur.doc) : null }; };
  // change one account in the newest document, retrying when someone saved in between; fn returns false to stop
  const editUser = async (id, fn) => {
    for (let i = 0; i < 6; i++) { const { v, doc } = await load(), u = doc.users.find(x => x.id === id); if (!u || fn(u, doc) === false) return null; if ((await state.put(v, JSON.stringify(doc))).ok) return u; }
    throw Object.assign(new Error('Dữ liệu vừa thay đổi, hãy thử lại'), { status: 409 });
  };
  // a code from the app (each works once) or a backup code (removed when used)
  const passCode = async (u, code) => {
    const step = checkCode(sealer.open(u.tf.s), code);
    if (step) { if (step <= (used.get(u.id) || 0)) return false; used.set(u.id, step); return true; }
    if (backupIndex(u.id, u.tf.b, code) < 0) return false;
    let hit = false; await editUser(u.id, x => { const i = x.tf ? backupIndex(x.id, x.tf.b, code) : -1; hit = i >= 0; if (!hit) return false; x.tf.b.splice(i, 1); });
    return hit;
  };
  // guest messages: escalate unanswered ones, forget quiet conversations once a day
  const gIp = limiter(120, 600_000), gKey = limiter(20, 600_000), gSendIp = limiter(40, 600_000);
  if (state && state.chat) {
    const late = setInterval(async () => {
      try {
        const rows = await state.chat.late(Date.now() - LATE_MIN * 60_000); if (!rows.length || !push) return;
        const { doc } = await load(); if (doc) for (const r of rows) await push.chat(doc, r.t, r.b, 'late', Math.round((Date.now() - r.lin) / 60_000));
      } catch (e) { console.error('chat check failed:', e.message); }
    }, 60_000), clean = setInterval(async () => {
      try { const { doc } = await load(); const n = await tidy(state.chat, doc); if (n) console.log(`chat: ${n} old conversations deleted`); } catch (e) { console.error('chat tidy failed:', e.message); }
    }, 6 * 3600_000);
    late.unref(); clean.unref();
  }
  const linkBase = req => config.publicUrl || 'https://' + req.headers.host;
  let authOn = false;                                   // becomes true for good once real accounts exist
  const authMode = async () => authOn || (authOn = !!(state && ((await load()).doc || {}).nd));

  async function authApi(req, res, path, method, url) {
    // same-site browser requests only (on top of the SameSite cookie)
    if (method !== 'GET') {
      let host = ''; try { host = req.headers.origin ? new URL(req.headers.origin).host : req.headers.host; } catch {}
      if (host !== req.headers.host || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'forbidden' });
    }
    if (path === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessions.clear });
    if (path === '/api/login' && method === 'POST') {
      const b = await readJson(req, 4096), un = String(b.un || '').trim().toLowerCase().slice(0, 60), ip = clientIp(req);
      if (!tryIp(ip) || !tryUser(ip + '|' + un)) return send(res, 429, { error: 'Nhập sai nhiều lần. Vui lòng thử lại sau 5 phút.' });
      const { doc } = await load(), u = doc.users.find(x => x.un === un), ok = await checkHash(preHash(u ? u.id : '-', String(b.pw || '')), u && u.ph);
      console.log(`login ${ok ? 'ok' : 'failed'} ${un.replace(/[^a-z0-9._-]/g, '?')} from ${ip}`);
      if (!ok) return send(res, 401, { error: 'Sai tên đăng nhập hoặc mật khẩu.' });
      tryIp.undo(ip); tryUser.undo(ip + '|' + un);
      if (u.status === 'locked') return send(res, 403, { error: 'Tài khoản đang bị khóa. Liên hệ quản trị viên Innsync.' });
      if (!mayLogin(u)) return send(res, 403, { error: 'Vai trò này chưa được mở trên hệ thống thật.' });
      { const off = offShift(u, doc); if (off) return send(res, 403, { error: off }); }
      if (u.tf && !uses2fa(u)) await editUser(u.id, x => { if (!x.tf) return false; delete x.tf; });   // set up before 19/12/2026: no longer asked
      else if (u.tf && !sessions.trusted(req, u)) {
        if (!b.code) return send(res, 200, { step: 'code' });
        if (!tryCode(u.id)) return send(res, 429, { error: 'Nhập sai mã nhiều lần. Vui lòng thử lại sau 15 phút.' });
        const pass = await passCode(u, String(b.code).slice(0, 20));
        console.log(`login code ${pass ? 'ok' : 'failed'} ${u.un} from ${ip}`);
        if (!pass) return send(res, 401, { step: 'code', error: 'Mã không đúng hoặc đã dùng. Hãy chờ mã mới rồi thử lại.' });
        return send(res, 200, { ok: true }, { 'Set-Cookie': b.trust === true ? [mint(u, doc), sessions.trust(u)] : mint(u, doc) });
      }
      return send(res, 200, { ok: true }, { 'Set-Cookie': mint(u, doc) });
    }
    // forgot password: no e-mail is sent; the request reaches the person who can set a new one (the hotel's owner for staff,
    // Innsync for owners). Same answer whether or not the account exists, so the form does not reveal user names.
    if (path === '/api/forgot' && method === 'POST') {
      const b = await readJson(req, 2048), ip = clientIp(req), un = String(b.un || '').trim().toLowerCase().slice(0, 60);
      if (!fpIp(ip)) return send(res, 429, { error: 'Thử quá nhiều lần. Vui lòng thử lại sau một giờ.' });
      if (/^[a-z0-9._-]{3,60}$/.test(un) && fpUser(un)) {
        const { doc } = await load(), u0 = doc && doc.users.find(x => x.un === un);
        if (u0 && u0.status !== 'locked' && u0.ph && (!u0.fpw || Date.now() - u0.fpw > 600_000)) {
          const u = await editUser(u0.id, x => { x.fpw = Date.now(); });
          console.log(`password reset asked for ${un} from ${ip}`);
          if (u && push) { const { doc: d } = await load(); push.forgot(d, u).catch(e => console.error('push failed:', e.message)); }
        }
      }
      return send(res, 200, { ok: true });
    }
    if (path === '/api/offer') {                                           // prices, terms and running offers for the website
      if (method !== 'GET') return send(res, 405, { error: 'method not allowed' });
      const { doc } = await load(); return send(res, 200, publicOffer(doc));
    }
    if (path === '/api/signup') {                                          // hotels create their own account and first property
      const { doc } = await load();
      if (method === 'GET') return send(res, 200, { open: signupOpen(doc), ...publicOffer(doc), msur: doc.msur ?? 20, promo: PROMO, tos: TOS });
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      const b = await readJson(req, 4096), ip = clientIp(req);
      if (b.website) return send(res, 200, { ok: true });                    // hidden field: only bots fill it in
      if (!suTry(ip)) return send(res, 429, { error: 'Thử quá nhiều lần. Vui lòng thử lại sau một giờ hoặc gọi 0909 598 007' });
      for (let i = 0; i < 6; i++) {
        const { v, doc } = await load(), u = await signUp(doc, b);
        if (i === 0 && (!suIp(ip) || !suAll('all'))) return send(res, 429, { error: 'Hôm nay đã có quá nhiều đăng ký. Vui lòng thử lại ngày mai hoặc gọi 0909 598 007' });
        if ((await state.put(v, JSON.stringify(doc))).ok) { console.log(`signup ${u.un} from ${ip}`); return send(res, 200, { ok: true }, { 'Set-Cookie': mint(u, doc) }); }
      }
      return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
    }
    { const m = path.match(/^\/api\/sepay\/([\w-]{1,40})$/);                  // SePay posts each incoming transfer here, signed with the hotel's key
      if (m) {
        if (method !== 'POST') return send(res, 405, { success: false });
        if (!sepayIp(clientIp(req))) return send(res, 429, { success: false });
        const raw = await readRaw(req, 16384), tid = m[1];
        for (let i = 0; i < 6; i++) {
          const { v, doc } = await load(), d = doc && doc.data[tid];
          if (!d || !d.sp || !d.sp.on || !d.sp.k) return send(res, 404, { success: false });
          let key; try { key = sealer.open(d.sp.k); } catch { key = ''; }
          if (!bankVerify(key, req.headers, raw)) return send(res, 401, { success: false });
          let tx; try { tx = JSON.parse(raw.toString('utf8')); } catch { return send(res, 400, { success: false }); }
          const before = { tenants: doc.tenants, data: { [tid]: { ev: [...(d.ev || [])] } } };
          const e = bankRecord(d, tx); if (!e) return send(res, 200, { success: true });   // duplicate or outgoing: nothing to do
          d.ev = [{ id: randomUUID().replace(/-/g, '').slice(0, 12), t: Date.now(), by: 'SePay', ...e }, ...(d.ev || [])].slice(0, 200);
          if ((await state.put(v, JSON.stringify(doc))).ok) { if (push) push.changed(before, doc).catch(() => {}); return send(res, 200, { success: true }); }
        }
        return send(res, 503, { success: false });
      }
    }
    if (path === '/api/clock' && method === 'GET' && url.searchParams.get('op') === 'qr') {   // the hotel's clock screen: no account needed on that device
      const { doc } = await load(); let t = clock.kiosk(req, doc);
      if (!t) { const u = sessions.user(req, doc), q = url.searchParams.get('t'); if (u && u.role === 'owner' && hotelsOf(u, doc).includes(q)) t = q; }
      if (!t) return send(res, 401, { error: 'Máy này chưa được đăng ký làm máy chấm công' });
      const n = doc.tenants.find(x => x.id === t); return send(res, 200, { ...clock.now(t), t, name: n ? n.name : '' });
    }
    const cur = await load(), me = sessions.user(req, cur.doc);
    if (!me) return send(res, 401, { login: true, su: signupOpen(cur.doc) });
    if (path === '/api/2fa') {
      if (method === 'GET') return send(res, 200, { on: !!me.tf, left: me.tf ? me.tf.b.length : 0, required: needs2fa(me, cur.doc), name: me.name, un: me.un });
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      if (!allow('2fa|' + me.id)) return send(res, 429, { error: 'too many requests' });
      const b = await readJson(req, 4096), wrong = () => send(res, 400, { error: 'Mã không đúng hoặc đã dùng. Hãy chờ mã mới rồi thử lại.' }), slow = () => send(res, 429, { error: 'Nhập sai mã nhiều lần. Vui lòng thử lại sau 15 phút.' });
      if (b.op === 'start' || b.op === 'on') { if (!uses2fa(me)) return send(res, 403, { error: 'Xác thực hai lớp chỉ dùng cho tài khoản quản trị Innsync' }); }
      if (b.op === 'start') {
        if (me.tf) return send(res, 400, { error: 'Xác thực hai lớp đã bật' });
        const p = pending.get(me.id), s = p && p.t > Date.now() - 900_000 ? p.s : newSecret();     // same key when the page is reloaded
        pending.set(me.id, { s, t: Date.now() }); return send(res, 200, { secret: s, uri: uri(s, me.un) });
      }
      if (b.op === 'on') {
        const p = pending.get(me.id); if (!p || p.t < Date.now() - 900_000 || me.tf) return send(res, 400, { error: 'Phiên thiết lập đã hết hạn, hãy tải lại trang' });
        if (!tryCode(me.id)) return slow();
        const step = checkCode(p.s, b.code); if (!step) return wrong();
        const bk = newBackup(me.id), u = await editUser(me.id, x => { if (x.tf) return false; x.tf = { s: sealer.seal(p.s), b: bk.hashes, at: Date.now() }; });
        if (!u) return send(res, 400, { error: 'Xác thực hai lớp đã bật' });
        used.set(me.id, step); pending.delete(me.id); console.log(`2fa on ${me.un}`);
        return send(res, 200, { codes: bk.codes }, { 'Set-Cookie': mint(u, cur.doc) });
      }
      if (b.op === 'codes' || b.op === 'off') {
        if (!me.tf) return send(res, 400, { error: 'Xác thực hai lớp chưa bật' });
        if (b.op === 'off' && needs2fa(me, cur.doc)) return send(res, 403, { error: 'Tài khoản này bắt buộc dùng xác thực hai lớp' });
        if (!tryCode(me.id)) return slow();
        if (!await passCode(me, String(b.code || '').slice(0, 20))) return wrong();
        const bk = newBackup(me.id), u = await editUser(me.id, x => { if (!x.tf) return false; if (b.op === 'off') delete x.tf; else x.tf.b = bk.hashes; });
        if (!u) return send(res, 400, { error: 'Xác thực hai lớp chưa bật' });
        console.log(`2fa ${b.op} ${me.un}`);
        return send(res, 200, b.op === 'off' ? { ok: true } : { codes: bk.codes }, { 'Set-Cookie': mint(u, cur.doc) });
      }
      if (b.op === 'reset') {
        if (needs2fa(me, cur.doc) && !me.tf) return send(res, 403, { setup2: true });
        const t = cur.doc.users.find(x => x.id === b.id); if (!t || !mayReset2fa(me, t, cur.doc)) return send(res, 403, { error: 'Bạn không có quyền' });
        await editUser(t.id, x => { if (!x.tf) return false; delete x.tf; }); console.log(`2fa reset ${t.un} by ${me.un}`);
        return send(res, 200, { ok: true });
      }
      return send(res, 400, { error: 'invalid request' });
    }
    if (needs2fa(me, cur.doc) && !me.tf) return send(res, 403, { setup2: true, error: 'Cần thiết lập xác thực hai lớp' });   // nothing else until it is set up
    if (path === '/api/dpa') {                                             // data processing agreement: read, accept
      if (method === 'GET') {
        const q = new URL(req.url, 'http://x').searchParams, oid = me.role === 'admin' ? q.get('org') || orgOf(me, cur.doc) : orgOf(me, cur.doc);
        const o = (cur.doc.orgs || []).find(x => x.id === oid); if (!o || !['owner', 'admin'].includes(me.role) && !needDpa(me, cur.doc)) return send(res, 403, { error: 'Bạn không có quyền' });
        if (q.has('i')) { const c = (o.ctr || [])[+q.get('i')]; return c && c.k === 'dpa' ? send(res, 200, { html: render(c.v, c.p), v: c.v, t: c.t, by: c.by }) : send(res, 404, { error: 'not found' }); }
        return send(res, 200, { v: DPA_V, need: needDpa(me, cur.doc), owner: me.role === 'owner', html: render(DPA_V, parties(cur.doc, o)), f: { name: o.name, tax: o.tax || '', addr: o.addr || '', rep: o.rep || '', title: o.title || '' }, recs: (o.ctr || []).map((c, i) => ({ i, k: c.k, v: c.v, t: c.t, by: c.by })) });
      }
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      const b = await readJson(req, 4096);
      for (let i = 0; i < 6; i++) {
        const { v, doc } = i ? await load() : cur, u = doc.users.find(x => x.id === me.id) || me, r = sign(doc, u, b, clientIp(req));
        if ((await state.put(v, JSON.stringify(doc))).ok) { console.log(`dpa ${r.v} signed by ${u.un}`); return send(res, 200, { ok: true, t: r.t }); }
      }
      return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
    }
    if (path === '/api/clock') {                                         // time clock, handover, clock screen registration
      const mr = resolve(me, cur.doc);
      if (method === 'GET') {
        if (!shiftRole(mr) || !attOn(cur.doc, me.t)) return send(res, 200, { off: true });
        const d = cur.doc.data[me.t], now = Date.now(), on = u => (d.tc || []).some(r => r.u === u.id && r.in && !r.out && now - r.in < 72e6);
        return send(res, 200, { ...clockView(cur.doc, me), ho: (d.ho || []).filter(h => (h.from === me.id || h.to === me.id) && h.st === 'sent'), peers: cur.doc.users.filter(u => u.id !== me.id && u.t === me.t && u.status !== 'locked' && on(u)).map(u => ({ id: u.id, n: u.name, r: resolve(u, cur.doc).role })) });
      }
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      const b = await readJson(req, 4096);
      if (b.op === 'kiosk' || b.op === 'kclear') {
        if (me.role !== 'owner' || !hotelsOf(me, cur.doc).includes(b.t)) return send(res, 403, { error: 'Chỉ chủ khách sạn đăng ký được máy chấm công' });
        for (let i = 0; i < 6; i++) {
          const { v, doc } = i ? await load() : cur, d = doc.data[b.t], a = d.att = { ...(d.att || {}) }, k = randomUUID().replace(/-/g, '').slice(0, 16);
          a.k = b.op === 'kclear' ? [] : [...(a.k || []), { id: k, t: Date.now(), by: me.name }].slice(-20);
          if ((await state.put(v, JSON.stringify(doc))).ok) return send(res, 200, { ok: true }, b.op === 'kiosk' ? { 'Set-Cookie': clock.kioskCookie(b.t, k) } : {});
        }
        return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
      }
      if (!allow('clock|' + me.id)) return send(res, 429, { error: 'too many requests' });
      for (let i = 0; i < 6; i++) {
        const { v, doc } = i ? await load() : cur, u = doc.users.find(x => x.id === me.id); if (!u) return send(res, 401, { login: true });
        const d = doc.data[u.t] || {}, before = { tenants: doc.tenants, data: { [u.t]: { ev: [...(d.ev || [])] } } };
        const r = clockOp(doc, resolve(u, doc), b, clock);
        if (r.already) return send(res, 200, { ok: true });
        if ((await state.put(v, JSON.stringify(doc))).ok) { if (push) push.changed(before, doc).catch(() => {}); return send(res, 200, r, { 'Set-Cookie': r.bye ? sessions.clear : mint(u, doc) }); }
      }
      return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
    }
    if (path === '/api/cx') {                                            // Channex: status, link (Innsync admin), sync now
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      const b = await readJson(req, 2048), mr = resolve(me, cur.doc), t = String(b.t || ''), d = cur.doc.data[t];
      const admin = me.role === 'admin', mine = admin || hotelsOf(me, cur.doc).includes(t);
      if (!d || !mine || !(admin || me.role === 'owner' || (mr.P && mr.P.includes('chan')))) return send(res, 403, { error: 'Bạn không có quyền' });
      const base = client ? client.base : '', server = { on: !!cx, prod: /\/\/app\.channex\.io/.test(base), base, webhook: !!(config.publicUrl && config.webhookSecret) };
      const tenant = d.cx && d.cx.token ? store.tenantByToken(sha256(d.cx.token)) : null;
      if (b.op === 'status') {
        const m = tenant ? store.maps(tenant.id) : null, c = tenant ? store.counts(tenant.id) : null;
        const pend = admin && tenant ? store.pending(tenant.id, 50).filter(p => (p.problems || []).length).map(p => ({ id: p.revisionId, at: p.receivedAt, status: p.status, ota: p.booking && p.booking.ota, guest: p.booking && p.booking.guest, problems: p.problems })) : [];
        return send(res, 200, { server, linked: !!(tenant && tenant.channex_property_id), pid: admin && tenant ? tenant.channex_property_id : undefined, rooms: m ? Object.keys(m.room).length : 0, plans: m ? Object.keys(m.plan).length : 0, counts: c, last: cx ? cx.status(t) : null, lastPush: tenant && tenant.last_push_at, lastPull: tenant && tenant.last_pull_at, problems: pend });
      }
      if (b.op === 'sync') { if (!cx || !tenant) return send(res, 409, { error: 'Khách sạn chưa kết nối Channex' }); return send(res, 200, await cx.syncOne(t, b.full && admin ? 'full' : true)); }
      if (!admin) return send(res, 403, { error: 'Chỉ Quản trị Innsync làm được việc này' });
      if (b.op === 'skip') { if (!tenant) return send(res, 409, { error: 'Chưa kết nối' }); return send(res, 200, { ok: store.markApplied(tenant.id, String(b.id || '')) > 0 }); }
      if (b.op === 'link' || b.op === 'unlink') {
        if (b.op === 'link' && !cx) return send(res, 503, { error: 'Máy chủ chưa có khóa API Channex (CHANNEX_API_KEY)' });
        const tn = cur.doc.tenants.find(x => x.id === t), org = (cur.doc.orgs || []).find(o => o.id === (tn && tn.org)) || {};
        let token = null;
        if (b.op === 'link') {
          const rooms = (d.rooms || []).map(r => ({ id: r.id, title: String(r.name).slice(0, 60), count: r.total || (r.units || []).length || 1, adults: r.ad || r.adults || 2, base: r.base }));
          const plans = (d.rp || []).filter(p => p.on).map(p => ({ id: p.id, title: String(p.name || p.id).slice(0, 40), adj: p.adj || 0, add: p.add || 0 }));
          const pid = /^[0-9a-f-]{36}$/i.test(b.pid || '') ? b.pid : undefined;
          const r = await service.linkTenant({ id: t, name: String(tn ? tn.name : t).slice(0, 80), currency: 'VND', email: org.email || undefined, rooms, plans: plans.length ? plans : [{ id: 'bar', title: 'Giá linh hoạt' }], channexPropertyId: pid });
          if (r.status !== 200) return send(res, r.status, { error: r.error });
          token = r.token; if (!token && !(d.cx && d.cx.token && store.tenantByToken(sha256(d.cx.token)))) { token = newToken(); store.setToken(t, sha256(token)); }
          var out = { ok: true, pid: r.channexPropertyId, webhook: r.webhook, mappings: r.mappings };
        }
        for (let i = 0; i < 6; i++) {
          const { v, doc } = i ? await load() : cur, dd = doc.data[t];
          if (b.op === 'unlink') { if (dd.cx) dd.cx = { ...dd.cx, token: '', url: '' }; }
          else dd.cx = { ...(dd.cx || {}), url: '', token: token || dd.cx.token, auto: true, srv: 1, at: Date.now() };
          if ((await state.put(v, JSON.stringify(doc))).ok) { if (b.op === 'link') cx.syncOne(t, 'full').catch(() => {}); return send(res, 200, b.op === 'link' ? out : { ok: true }); }
        }
        return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
      }
      return send(res, 400, { error: 'unknown op' });
    }
    if (path === '/api/sepay') {                                         // the owner creates or removes the hotel's SePay key
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      const b = await readJson(req, 1024);
      if (me.role !== 'owner' || !hotelsOf(me, cur.doc).includes(b.t)) return send(res, 403, { error: 'Chỉ chủ khách sạn kết nối được ngân hàng' });
      for (let i = 0; i < 6; i++) {
        const { v, doc } = i ? await load() : cur, d = doc.data[b.t], key = newKey();
        d.sp = b.op === 'off' ? { on: 0, last: (d.sp || {}).last } : { on: 1, k: sealer.seal(key), at: Date.now(), by: me.name, last: (d.sp || {}).last };
        if ((await state.put(v, JSON.stringify(doc))).ok) return send(res, 200, b.op === 'off' ? { ok: true } : { ok: true, key, url: `https://${req.headers.host}/api/sepay/${b.t}` });
      }
      return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
    }
    if (needDpa(me, cur.doc)) return send(res, 403, { dpa: true, owner: me.role === 'owner', error: 'Cần đồng ý thỏa thuận xử lý dữ liệu' });
    if (bound(me, cur.doc) === 'clock') {                                 // outside the shift, or not clocked in yet
      const d = cur.doc.data[me.t], w = shiftAt(d, me.id, Date.now());
      if (!w) return send(res, 401, { login: true, off: true, error: offShift(me, cur.doc) }, { 'Set-Cookie': sessions.clear });
      const r = openRec(d, me.id, w); if (!r || r.out) return send(res, 403, { clock: true, ...clockView(cur.doc, me) });
    }
    if (path === '/api/password' && method === 'POST') {
      const b = await readJson(req, 4096), pw = String(b.new || '');
      if (!tryUser(clientIp(req) + '|pw|' + me.id)) return send(res, 429, { error: 'Nhập sai nhiều lần. Vui lòng thử lại sau 5 phút.' });
      if (!await checkHash(preHash(me.id, String(b.old || '')), me.ph)) return send(res, 400, { error: 'Mật khẩu hiện tại không đúng' });
      if (pw.length < 8 || pw === b.old) return send(res, 400, { error: 'Mật khẩu mới tối thiểu 8 ký tự và phải khác mật khẩu cũ' });
      me.ph = await wrapHash(preHash(me.id, pw)); delete me.must; delete me.fpw;
      const r = await state.put(cur.v, JSON.stringify(cur.doc));
      return r.ok ? send(res, 200, { v: r.v }, { 'Set-Cookie': mint(me, cur.doc) }) : send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
    }
    if (path === '/api/leads' && state.leads) {
      if (me.role !== 'admin') return send(res, 403, { error: 'forbidden' });
      if (method === 'POST') { const b = await readJson(req, 1024); await state.leads.remove(String(b.remove || '')); }
      return send(res, 200, { leads: await state.leads.list() });
    }
    if (path === '/api/push' && push) {
      if (method === 'GET') return send(res, 200, { key: push.key });
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      if (!allow('push|' + me.id)) return send(res, 429, { error: 'too many requests' });
      const b = await readJson(req, 8192);
      if (b.remove) { if ((await state.subs.of([me.id])).some(r => r.endpoint === b.remove)) await state.subs.remove(b.remove); return send(res, 200, { ok: true }); }
      if (b.test) return send(res, 200, { sent: await push.test(me.id) });
      if (!validSub(b.sub)) return send(res, 400, { error: 'invalid subscription' });
      await state.subs.save(me.id, { endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth }, lang: b.lang === 'en' ? 'en' : 'vi' });
      for (const r of (await state.subs.of([me.id])).slice(10)) await state.subs.remove(r.endpoint);      // 10 newest devices per person
      return send(res, 200, { ok: true });
    }
    if (path === '/api/sub') {                                             // plan, extra property and payment requests of an owner
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      if (me.must) return send(res, 403, { error: 'Hãy đổi mật khẩu ban đầu trước' });
      if (!tryIp('sub|' + me.id)) return send(res, 429, { error: 'Thao tác quá nhanh, hãy chờ một phút' });
      const b = await readJson(req, 4096);
      if (b.op === 'add' && !suIp('add|' + me.id)) return send(res, 429, { error: 'Mỗi ngày thêm tối đa 3 cơ sở. Cần thêm, vui lòng gọi 0909 598 007' });
      for (let i = 0; i < 6; i++) {
        const { v, doc } = await load(), u = doc.users.find(x => x.id === me.id), was = (doc.pays || []).map(p => ({ id: p.id, st: p.st })), r = subApi(doc, u, b);
        if ((await state.put(v, JSON.stringify(doc))).ok) { if (push) push.paid(was, doc).catch(e => console.error('push failed:', e.message)); console.log(`sub ${String(b.op).replace(/[^a-z]/g, '')} by ${me.un}`); return send(res, 200, r); }
      }
      return send(res, 409, { error: 'Dữ liệu vừa thay đổi, hãy thử lại' });
    }
    if (path === '/api/hist' && state.hist) {                              // data from the hotel's previous software
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      if (me.must) return send(res, 403, { error: 'Hãy đổi mật khẩu ban đầu trước' });
      if (!allow('hist|' + me.id)) return send(res, 429, { error: 'Thao tác quá nhanh, hãy chờ một phút' });
      const b = await readJson(req), r = await histApi(state.hist, me, cur.doc, b);
      if (['add', 'undo', 'forget'].includes(b.op)) console.log(`hist ${b.op} ${b.t} by ${me.un}: ${r.added ?? r.removed ?? r.changed}`);
      return send(res, 200, r);
    }
    if (path === '/api/chat' && state.chat) {                              // messages with guests, per booking
      if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
      if (me.must) return send(res, 403, { error: 'Hãy đổi mật khẩu ban đầu trước' });
      if (!allow('chat|' + me.id)) return send(res, 429, { error: 'Thao tác quá nhanh, hãy chờ một phút' });
      const b = await readJson(req, 16384), r = await chatApi(state.chat, sealer, me, cur.doc, b, linkBase(req));
      if (b.op === 'link' || b.op === 'unlink') console.log(`chat ${b.op} ${b.t}/${b.b} by ${me.un}`);
      return send(res, 200, r);
    }
    if (path !== '/api/state') return send(res, 404, { error: 'not found' });
    if (method === 'GET') {
      const want = url.searchParams.get('v');
      if (want !== null && Number(want) === cur.v) return send(res, 200, { v: cur.v, same: true });
      const ex = sessions.exp(req), renew = !bound(me, cur.doc) && ex && ex - Date.now() < 60 * 864e5;   // owners stay signed in while they use the app
      return send(res, 200, { v: cur.v, me: me.id, doc: viewFor(me, cur.doc) }, renew ? { 'Set-Cookie': mint(me, cur.doc) } : {});
    }
    if (method !== 'PUT') return send(res, 405, { error: 'method not allowed' });
    if (me.must) return send(res, 403, { error: 'Hãy đổi mật khẩu ban đầu trước' });
    const b = await readJson(req, MAX_STATE), d = b.doc;
    if (!validState(b)) return send(res, 400, { error: 'invalid state' });
    if (b.v !== cur.v) return send(res, 409, { error: 'conflict', v: cur.v });
    const next = await mergeFrom(me, cur.doc, d); keepCtr(cur.doc, next); const r = await state.put(cur.v, JSON.stringify(next));
    // a hotel that is removed or emptied by the platform admin takes its old data with it
    if (r.ok && state.hist && me.role === 'admin') for (const t of Object.keys(cur.doc.data)) if (!next.data[t] || (cur.doc.data[t].book.length && !next.data[t].book.length)) { await state.hist.purge(t); if (state.chat) await state.chat.purge(t); }
    if (r.ok && push && me.role === 'admin') push.paid(cur.doc.pays, next).catch(e => console.error('push failed:', e.message));
    if (r.ok && push) push.changed(cur.doc, next).catch(e => console.error('push failed:', e.message));
    return r.ok ? send(res, 200, { v: r.v }) : send(res, 409, { error: 'conflict', v: r.v });
  }
  const send = (res, status, body, extra = {}) => {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': config.corsOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', ...extra });
    res.end(data);
  };
  const clientIp = req => (config.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
  const bearer = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'), path = url.pathname, method = req.method;
      if (method === 'OPTIONS') return send(res, 204, {});
      if (path === '/healthz') return send(res, 200, { ok: true, ...(config.version ? { version: config.version } : {}) });

      // --- trial requests from the public website (innsync.vn); SaaS admins read them in the app ---
      if (path === '/api/lead' && method === 'POST' && state && state.leads) {
        let host = ''; try { host = new URL(req.headers.origin).host; } catch {}
        if (host !== req.headers.host || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'forbidden' });
        const b = await readJson(req, 4096), t = (v, n) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
        const l = { id: randomUUID(), at: Date.now(), name: t(b.name, 120), email: t(b.email, 120).toLowerCase(), phone: t(b.phone, 30), lang: b.lang === 'en' ? 'en' : 'vi',
          rooms: Math.floor(Number(b.rooms)) || 0, plan: ['free', 'basic', 'connect', 'pro', 'resort'].includes(b.plan) ? b.plan : '', zalo: b.zalo === true ? 1 : 0 };
        if (b.consent !== true || l.name.length < 2 || l.rooms < 0 || l.rooms > 2000 || (l.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(l.email)) || !/^\+?[\d\s().-]{8,20}$/.test(l.phone)) return send(res, 400, { error: 'invalid request' });
        if (b.website) return send(res, 200, { ok: true });                    // hidden field: only bots fill it in
        if (!leadIp(clientIp(req)) || !leadAll('all')) return send(res, 429, { error: 'too many requests' });
        await state.leads.add(l); return send(res, 200, { ok: true });
      }

      // --- the guest's own page: a key from the link sent by the hotel, no account ---
      if (path === '/api/g' && state && state.chat && await authMode()) {
        if (method !== 'POST') return send(res, 405, { error: 'method not allowed' });
        let host = ''; try { host = new URL(req.headers.origin).host; } catch {}
        if (host !== req.headers.host || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'forbidden' });
        const ip = clientIp(req); if (!gIp(ip)) return send(res, 429, { error: 'Thao tác quá nhanh, vui lòng thử lại sau ít phút' });
        const b = await readJson(req, 8192);
        if (b.op === 'send' && (!gKey(String(b.k).slice(0, 40)) || !gSendIp(ip))) return send(res, 429, { error: 'Bạn đã gửi nhiều tin. Vui lòng chờ ít phút hoặc gọi khách sạn.' });
        const { doc } = await load(), r = await guestApi(state.chat, sealer, doc, b);
        if (b.op === 'send') { if (push) push.chat(doc, r.t, r.b, 'in').catch(e => console.error('push failed:', e.message)); return send(res, 200, { ok: true, id: r.id, at: r.at }); }
        return send(res, 200, r, { 'Referrer-Policy': 'no-referrer' });
      }

      // --- real accounts: server-side login, no site password ---
      const auth = (path in STATIC || /^\/api\/(state|login|logout|password|forgot|push|leads|hist|chat|signup|sub|2fa|dpa|clock|cx|sepay(?:\/[\w-]{1,40})?)$/.test(path)) && await authMode();
      if (auth && path.startsWith('/api/')) return await authApi(req, res, path, method, url);

      // --- web app + shared state (demo accounts only: gated by SITE_PASSWORD) ---
      const isWeb = path in STATIC || path === '/api/state';
      if (isWeb) {
        if (config.sitePassword && !auth) {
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
            if (!validState(b)) return send(res, 400, { error: 'invalid state' });
            const r = await state.put(b.v, JSON.stringify(d));
            return r.ok ? send(res, 200, { v: r.v }) : send(res, 409, { error: 'conflict', v: r.v });
          }
          return send(res, 405, { error: 'method not allowed' });
        }
        if (method !== 'GET' || !config.webRoot) return send(res, 404, { error: 'not found' });
        const [file, type] = STATIC[path];
        try {
          const body = await readFile(join(config.webRoot, file));
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': path.startsWith('/ocr/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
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
  server.twoStep = { used };                            // for tests: a code can otherwise be used only once per 30 seconds
  return server;
}
