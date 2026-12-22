// Server-side login, sessions and permissions for the shared CMS state.
// Active as soon as the stored document has nd=1 (demo accounts replaced by accounts.mjs); before that the SITE_PASSWORD gate applies.
import { price } from './price.mjs';
import { cleanAtt } from './staff.mjs';
import { cleanMoney } from './recon.mjs';
import { cleanBank } from './sepay.mjs';
import { createHash, createHmac, randomBytes, scrypt as scryptCb } from 'node:crypto';
import { promisify } from 'node:util';
import { safeEqual } from './crypto.mjs';

const scrypt = promisify(scryptCb);
import { payable } from './plans.mjs';

export const SHARED = ['tenants', 'users', 'data', 'plans', 'inv', 'orgs', 'pv', 'msur', 'sv', 'alog', 'nd', 'pf', 'pays'];
const STAFF = ['revenue', 'front', 'hk', 'viewer'], PLATFORM = ['admin', 'dev', 'support', 'head', 'sale'];
// Roles that may sign in. Other platform roles stay closed until their data scope is enforced here too.
const OPEN = r => r === 'admin' || r === 'owner' || isStaff(r);
const HEX = /^[0-9a-f]{64}$/, ID = /^[\w-]{1,40}$/, DAY = /^\d{4}-\d\d-\d\d$/;
const bad = (m, status = 400) => Object.assign(new Error(m), { status });

// ----- hotel roles: the owner names them and sets what each may see (v) and change (e); m = manager rights (prices without limit, approvals, unlocking) -----
// data[hotel].roles = { id: { n, v, e, m } }. Hotels that never changed them use RDEF. Accounts, the bank account, security switches and the roles themselves stay with the owner.
const MODS = ['dash', 'rates', 'book', 'board', 'hk', 'guest', 'cash', 'stat', 'cfg', 'chan'], EDIT = ['rates', 'book', 'board', 'hk', 'guest', 'cash', 'cfg'];
export const RDEF = {
  front: { n: 'Lễ tân', v: ['dash', 'book', 'board', 'hk', 'guest', 'cash'], e: ['book', 'board', 'hk', 'guest', 'cash'] },
  hk: { n: 'Buồng phòng', v: ['hk'], e: ['hk'] },
  revenue: { n: 'Quản lý giá', v: ['dash', 'rates', 'stat', 'cfg', 'chan'], e: ['rates'] },
  viewer: { n: 'Chỉ xem', v: ['dash', 'rates', 'book', 'board', 'stat'], e: [] },
};
const isStaff = r => STAFF.includes(r) || /^x[0-9a-z]{4,20}$/.test(r || ''), hasRole = (d, r) => Object.hasOwn((d && d.roles) || RDEF, r);
export function cleanRoles(R) {
  if (!R || typeof R !== 'object' || Array.isArray(R)) throw bad('invalid roles');
  const out = {}, names = new Set(), list = Object.entries(R);
  if (!list.length || list.length > 20) throw bad('Mỗi khách sạn có từ 1 đến 20 vai trò');
  for (const [id, r] of list) {
    if (!isStaff(id) || !r) throw bad('invalid roles');
    const n = txt(r.n, 40), has = (l, k) => Array.isArray(l) && l.includes(k), e = EDIT.filter(k => has(r.e, k === 'board' ? 'book' : k)), v = MODS.filter(k => has(r.v, k) || e.includes(k));
    if (!n || names.has(n.toLowerCase())) throw bad('Tên vai trò bị trống hoặc bị trùng');
    if (!v.length) throw bad('Vai trò phải xem được ít nhất một phần');
    names.add(n.toLowerCase()); out[id] = { n, v, e, ...(r.m && e.includes('book') ? { m: 1 } : {}) };
  }
  return out;
}
// What an account may do, worked out from its hotel's roles. role becomes the kind of work (front: handles bookings, hk: rooms only, viewer: neither); an unknown role may do nothing.
export function resolve(u, doc) {
  if (!isStaff(u.role) || u.P) return u;
  const d = doc.data[u.t] || {}, r = hasRole(d, u.role) ? (d.roles || RDEF)[u.role] : { v: [], e: [] }, v = new Set(r.v), e = new Set(r.e);
  return { ...u, role: e.has('book') ? 'front' : e.has('hk') ? 'hk' : 'viewer', P: { v, e }, boss: !!r.m && e.has('book'), ...(d.roles && r.n ? { rn: r.n } : {}) };
}
const boss = me => me.role === 'owner' || !!me.boss, desk = me => me.role === 'front' && !me.boss;   // desk: bound by the price limit, closed shifts and closed bookings

// ----- two-step login: required for everyone who can open guests' identity papers -----
// Two-step login is for Innsync admins only (decided 19/12/2026): hotel accounts sign in with a password.
export const needs2fa = u => u.role === 'admin';
export const uses2fa = u => u.role === 'admin';
export const mayReset2fa = (me, u, doc) => u.id !== me.id && (me.role === 'admin' || (me.role === 'owner' && isStaff(u.role) && hotelsOf(me, doc).includes(u.t)));

// ----- passwords: the app hashes in the browser (SHA-256); the server stores only scrypt of that -----
export const preHash = (id, pw) => createHash('sha256').update(`isy1:${id}:${pw}`).digest('hex');
export async function wrapHash(hex) { const salt = randomBytes(16); return `s1$${salt.toString('base64url')}$${(await scrypt(hex, salt, 32)).toString('base64url')}`; }
export async function checkHash(hex, stored) {
  const [v, salt, h] = String(stored || '').split('$');
  if (v === 's1' && h) return safeEqual((await scrypt(hex, Buffer.from(salt, 'base64url'), 32)).toString('base64url'), h);
  await scrypt(hex, 'no-such-user-salt', 32);                                  // same work for unknown accounts
  return HEX.test(stored || '') && safeEqual(hex, stored);
}

// ----- sessions: signed cookie, bound to the stored password so a new password or a deleted account ends it -----
const HOURS = 12, COOKIE = '__Host-isy', TRUST = '__Host-isyt', DAYS = 30;
export function makeSessions(secret) {
  const key = secret ? createHmac('sha256', secret).update('innsync-session-v1').digest() : randomBytes(32);
  const sign = (u, exp) => createHmac('sha256', key).update(`${u.id}|${exp}|${u.ph}${u.tf ? '|' + u.tf.at : ''}`).digest('base64url');
  // "trust this device": skips the code (never the password) for 30 days; a new password or a 2FA reset ends it
  const tsign = (u, exp) => createHmac('sha256', key).update(`trust|${u.id}|${exp}|${u.ph}|${u.tf.at}`).digest('base64url');
  return {
    cookie(u, exp = Date.now() + HOURS * 3600e3) { return `${COOKIE}=${u.id}.${exp}.${sign(u, exp)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.max(0, Math.floor((exp - Date.now()) / 1000))}`; },
    exp(req) { const m = String(req.headers.cookie || '').match(/(?:^|;\s*)__Host-isy=([\w-]+)\.(\d+)\./); return m ? Number(m[2]) : 0; },
    trust(u) { const exp = Date.now() + DAYS * 864e5; return `${TRUST}=${u.id}.${exp}.${tsign(u, exp)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DAYS * 86400}`; },
    trusted(req, u) { const m = String(req.headers.cookie || '').match(/(?:^|;\s*)__Host-isyt=([\w-]+)\.(\d+)\.([\w-]+)/); return !!(m && u.tf && m[1] === u.id && Number(m[2]) > Date.now() && safeEqual(tsign(u, m[2]), m[3])); },
    clear: `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
    user(req, doc) {
      const m = String(req.headers.cookie || '').match(/(?:^|;\s*)__Host-isy=([\w-]+)\.(\d+)\.([\w-]+)/);
      if (!m || Number(m[2]) < Date.now()) return null;
      const u = doc.users.find(x => x.id === m[1]);
      return u && u.ph && u.status !== 'locked' && OPEN(u.role) && safeEqual(sign(u, m[2]), m[3]) ? u : null;
    },
  };
}
export const mayLogin = u => OPEN(u.role);

// ----- activity feed (data[hotel].ev): written only here, by comparing what was stored with what was saved -----
// No guest names inside: the app looks the booking up, so deleting a guest or booking leaves nothing behind.
const HK_KINDS = ['rs', 'msg', 'chk', 'bn'], vnDay = (n = 0) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
function activity(me, old, neu) {
  const was = new Map(old.book.map(b => [b.id, b])), E = [], left = new Set();
  const add = (k, x) => E.push({ id: randomBytes(6).toString('hex'), t: Date.now() + E.length, u: me.id, by: me.name, r: me.role, ...(me.rn ? { rn: me.rn } : {}), k, ...x });
  for (const b of neu.book) {
    const o = was.get(b.id), x = { b: b.id, c: b.code || '', m: b.rooms.map(q => String((q && q.u) || '')).filter(Boolean).slice(0, 20) };
    if (!o) { if (b.st !== 'x' && !b.im) add('new', x); continue; }                 // bookings brought over from older software are not news
    if (me.role !== 'hk' && b.st !== 'x' && b.note && (o.note || '') !== b.note && x.m.length && b.ph !== 'out' && b.ci <= vnDay()) add('bn', x);
    const pk = new Set((o.pl || []).map(p => p.id));
    for (const p of b.pl || []) if (!pk.has(p.id) && (['set', 'ok', 'no'].includes(p.k) || (p.k === 'std' && p.z < p.a))) add(p.k === 'ok' ? 'pok' : p.k === 'no' ? 'pno' : 'px', { ...x, f: p.a, z: p.z, n: p.n });
    if (b.ask && (!o.ask || o.ask.id !== b.ask.id)) add('ask', { ...x, f: Math.round(+b.total) || 0, z: b.ask.a, n: b.ask.n });
    if (o.st !== b.st) add(b.st === 'x' ? 'cancel' : 'restore', x);
    if ((o.ph || '') !== (b.ph || '') && (b.ph === 'in' || b.ph === 'out')) { if (b.ph === 'out' && b.debt) x.d = Math.round(+b.debt.a) || 0; add(b.ph, x); if (b.ph === 'out') x.m.forEach(q => left.add(q)); }
  }
  const st = (d, q) => ((d.rs || {})[q] || {}).st || 'clean';
  for (const q of Object.keys(neu.rs || {})) if (st(neu, q) !== st(old, q) && !(st(neu, q) === 'dirty' && left.has(q))) add('rs', { m: [q], s: st(neu, q) });
  const seen = new Set([...(old.chk || []), ...(old.msg || [])].map(x => x.id));
  for (const c of neu.chk || []) if (!seen.has(c.id)) add('chk', { m: [c.u], b: c.b, n: c.it.length, x: c.it.map(i => `${i.n} ×${i.q}`).join(', ').slice(0, 200), ...(c.late ? { l: 1 } : {}) });
  for (const m of neu.msg || []) if (!seen.has(m.id)) add('msg', { m: [m.u], q: m.k, x: m.x });
  const keep = Date.now() - 30 * 864e5;
  return [...E.reverse(), ...(old.ev || []).filter(e => e.t > keep)].slice(0, 200);
}
// Room notes and guest requests reach everybody at the hotel except the sender; a minibar request only concerns housekeeping.
const wOwner = e => e.k === 'bn' || e.k === 'msg' ? e.q !== 'chk' : !HK_KINDS.includes(e.k) || (e.r === 'hk' && (e.k !== 'chk' || e.n > 0));
const wDesk = e => e.k === 'bn' || e.k === 'msg' ? e.q !== 'chk' : e.k === 'pok' || e.k === 'pno' || (HK_KINDS.includes(e.k) && (e.r === 'hk' || (e.r === 'owner' && e.k === 'rs')));
const wRooms = e => e.k === 'out' || (HK_KINDS.includes(e.k) && e.k !== 'chk' && (e.r !== 'hk' || (e.k === 'msg' && e.q !== 'chk')));
// me: an account after resolve()
export const wants = (me, e) => e.k === 'otab' ? me.role === 'owner' || me.role === 'front' : e.k === 'cxp' ? me.role === 'owner' || (me.role === 'front' && me.boss) : e.k === 'otal' ? me.role === 'owner' : e.k === 'bank' ? me.role === 'owner' || (me.role === 'front' && (!!e.x || me.boss)) : e.k === 'ho' ? e.to === me.id : e.u !== me.id && (me.role === 'owner' ? wOwner(e) : me.role === 'front' ? (me.boss && wOwner(e)) || wDesk(e) : me.role === 'hk' ? wRooms(e) : false);

// ----- what each account may see -----
const tenantIds = (u, doc) => u.role === 'admin' ? doc.tenants.map(t => t.id) : doc.tenants.filter(t => u.role === 'owner' ? u.org && t.org === u.org : t.id === u.t).map(t => t.id);
export const hotelsOf = (u, doc) => u.role === 'owner' || isStaff(u.role) ? tenantIds(u, doc) : [];
const noHash = (u, me) => { const { ph, must, tf, ...r } = u; return { ...r, ph: ph ? 1 : null, ...(tf ? { tfa: 1 } : {}), ...(must && u.id === me.id ? { must: 1 } : {}) }; };

// housekeeping needs rooms, dates and requests, not who the guest is or what was paid
const hkBook = b => ({ id: b.id, code: b.code, gid: b.gid, guest: '', phone: '', email: '', ota: '', rooms: b.rooms, ci: b.ci, co: b.co, ch: b.ch, rp: b.rp, st: b.st, ph: b.ph, note: b.note || '', cit: b.cit, cot: b.cot, rel: b.rel, hr: b.hr, out: b.out && { t: b.out.t, by: '' }, tax: b.tax, total: 0, pm: true, cost: [], pay: [],
  svc: (b.svc || []).map(({ n, q, d, mb, u, hq, fq }) => ({ n, q, d, p: 0, ...(mb ? { mb, u, hq, fq } : {}) })) });
export function viewFor(who, doc) {
  const me = resolve(who, doc);
  const out = {}; for (const k of SHARED) if (k in doc) out[k] = doc[k];
  if (me.role === 'admin') return { ...out, users: doc.users.map(u => noHash(u, me)) };
  const ids = tenantIds(me, doc), org = (doc.tenants.find(t => t.id === ids[0]) || {}).org;
  delete out.alog;
  // the company's bank details only reach owners, and only when Innsync takes payments
  const pf = doc.pf || {}; delete out.pf; delete out.pays;
  if (me.role === 'owner') { out.pays = (doc.pays || []).filter(p => ids.includes(p.t)); if (payable(doc)) out.pf = { co: pf.co, bank: pf.bank, who: pf.who === 'p' ? 'p' : 'c', pay: 1 }; }
  // identity papers are only for the people who register guests; names, money and costs only for roles that work with them
  const see = (...k) => !me.P || k.some(x => me.P.v.has(x)), edit = k => !me.P || me.P.e.has(k), names = see('book', 'board', 'guest', 'cash');
  const oneBook = b => { const { debt, ulg, ...r } = b; return { ...r, ...(edit('book') || see('cash') ? { ...(debt ? { debt } : {}), ...(ulg ? { ulg } : {}) } : {}), ...(see('stat') ? {} : { cost: [], cm: undefined, cms: undefined }), ...(names ? {} : { guest: '', phone: '', email: '', note: '' }) }; };
  const slim = d => !me.P ? {} : {
    guests: see('guest') ? d.guests || [] : names ? (d.guests || []).map(({ id, name }) => ({ id, name })) : [], ...(see('guest') ? {} : { dl: [] }), ...(see('cash') ? {} : { cash: [], shift: [] }), ...(see('hk') || edit('book') ? {} : { chk: [], msg: [] }),
    book: names || see('dash', 'stat', 'rates') ? (d.book || []).map(oneBook) : see('hk') ? (d.book || []).map(hkBook) : [] };
  out.tenants = doc.tenants.filter(t => ids.includes(t.id)).map(t => ({ ...t, note: '' }));
  const money = x => see('stat') ? { ...(x.sp ? { sp: { on: x.sp.on, at: x.sp.at, last: x.sp.last } } : {}) } : { po: [], otan: [], bt: [], sp: undefined, ch: Object.fromEntries(Object.entries(x.ch || {}).map(([k, c]) => { const { comm, cb, fv, fc, fn, ...r } = c; return [k, r]; })) };
  const mine = (x, i) => me.role === 'owner' || me.role === 'admin' ? {} : { tc: (x.tc || []).filter(r => r.u === me.id), ho: (x.ho || []).filter(h => h.from === me.id || h.to === me.id), ...(x.att ? { att: { ...x.att, k: [] } } : {}) };
  out.data = Object.fromEntries(ids.map(i => [i, { ...doc.data[i], ...slim(doc.data[i]), ...money(doc.data[i]), ...mine(doc.data[i], i), cx: doc.data[i].cx ? { on: !!doc.data[i].cx.token, srv: 1 } : undefined, ev: (doc.data[i].ev || []).filter(e => wants(me, e)).map(e => { if (me.role !== 'hk' || !e.d) return e; const { d, ...x } = e; return x; }) }]));
  out.orgs = (doc.orgs || []).filter(o => o.id === org).map(o => ({ ...o, note: '', src: '', sale: null }));
  out.inv = me.role === 'owner' ? (doc.inv || []).filter(x => ids.includes(x.t)) : [];
  out.users = doc.users.filter(u => u.id === me.id || ids.includes(u.t) || (me.role === 'owner' && u.role === 'owner' && u.org === me.org)).map(u => noHash(u, me));
  return out;
}

// ----- what each account may change: start from the stored document, take over only permitted parts -----
const KEYS = { book: ['book', 'rs', 'blocks', 'seq'], guest: ['guests', 'gv'], cash: ['cash', 'shift'], hk: ['rs'], rates: ['cal', 'rp', 'mode'], cfg: ['rooms', 'cat', 'combos', 'mb', 'tax', 'hr', 'los', 'el', 'sto', 'pi', 'we', 'gp'] };

function checkData(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.rooms) || !Array.isArray(d.book) || !d.cal || typeof d.cal !== 'object') throw bad('invalid hotel data');
  // ids and dates end up inside the page's markup: refuse anything but plain values
  const ids = l => (l || []).every(x => x && ID.test(x.id));
  if (d.roles !== undefined) d.roles = cleanRoles(d.roles);
  if (d.we !== undefined) { const w = d.we; if (!w || !Array.isArray(w.d) || !w.d.every(x => Number.isInteger(x) && x >= 0 && x <= 6) || !(Number.isFinite(w.p) && w.p >= 0 && w.p <= 200)) throw bad('invalid weekend price'); d.we = { on: w.on ? 1 : 0, d: [...new Set(w.d)], p: w.p }; }
  if (![d.rooms, d.book, d.guests, d.rp].every(ids) || !d.book.every(b => DAY.test(b.ci) && DAY.test(b.co) && ID.test(b.ch) && /^[\w-]{0,30}$/.test(b.code || '') && ids(b.pay) && Array.isArray(b.rooms) && (b.occ || []).every(x => x && ID.test(x.g))) || d.book.some(b => (roomDates(b), false)) || !d.rooms.every(r => (r.pax === undefined || (Number.isInteger(r.pax) && r.pax >= 1 && r.pax <= 50)) && Array.isArray(r.units) && r.units.every(u => /^[A-Za-z0-9._\/-]{1,12}$/.test(u)))) throw bad('invalid hotel data');
}
// ----- a booking's rooms: each may carry its own dates, plan and price; the booking runs from the first arrival to the last departure -----
const PLAN = /^[\w-]{1,40}$/;
function cleanRooms(list) {
  return list.slice(0, 50).map(x => {
    if (!x || typeof x.t !== 'string') throw bad('invalid hotel data');
    const r = { ...x };
    if (r.ci !== undefined || r.co !== undefined) { if (!DAY.test(r.ci) || !DAY.test(r.co) || r.co <= r.ci) throw bad('Ngày của phòng không hợp lệ'); }
    if (r.rp !== undefined && !PLAN.test(r.rp)) throw bad('invalid hotel data');
    if (r.p !== undefined && r.p !== null && !(Number.isFinite(r.p) && r.p >= 0 && r.p <= 1e9)) throw bad('Giá không hợp lệ');
    if (r.p === null) delete r.p;
    if (r.ov !== undefined) {
      if (!r.ov || typeof r.ov !== 'object' || Array.isArray(r.ov)) throw bad('Giá không hợp lệ');
      const e = Object.entries(r.ov); if (e.length > 400 || !e.every(([k, v]) => DAY.test(k) && Number.isFinite(v) && v >= 0 && v <= 1e9)) throw bad('Giá không hợp lệ');
      if (!e.length) delete r.ov;
    }
    return r;
  });
}
function roomDates(b) {
  b.rooms = cleanRooms(b.rooms);
  if (!b.rooms.some(x => x.ci || x.co)) return;
  const I = b.rooms.map(x => x.ci || b.ci).sort(), O = b.rooms.map(x => x.co || b.co).sort();
  b.ci = I[0]; b.co = O[O.length - 1];
}
// ----- money: entries are added, never edited or removed; time and name come from the signed-in account -----
const when = t => Number.isFinite(t) && Math.abs(Date.now() - t) < 120e3 ? t : Date.now();
const amount = (v, min) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < min || n > 1e11) throw bad('Số tiền không hợp lệ'); return n; };
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
// After check-out the front desk may only add payments and complete the guest list. Everything else stays as it was.
function lockClosed(old, d) {
  const now = new Map(d.book.map(b => [b.id, b])), done = new Map(old.book.filter(b => b.ph === 'out').map(b => [b.id, b]));
  d.book = d.book.map(b => {
    const o = done.get(b.id); if (!o) return b;
    const ids = new Set((o.pay || []).map(p => p.id));
    return { ...o, pay: [...(o.pay || []), ...(b.pay || []).filter(p => !ids.has(p.id) && ['pay', 'ref'].includes(p.k))], ...(b.occ ? { occ: b.occ } : {}) };
  });
  for (const [id, o] of done) if (!now.has(id)) d.book.push(o);
}
// what the guest still owes the hotel, same sums as in the app
export function owed(d, b) {
  const T = d.tax || { svc: 0, vat: 0, vat2: 0, vatFrom: '9999' }, q = b.tax || { s: T.svc, incl: T.incl }, s = q.s / 100, v = (b.co >= T.vatFrom ? T.vat2 : T.vat) / 100, k = q.incl ? 1 / ((1 + s) * (1 + v)) : 1;
  const ota = (b.col || ((d.ch || {})[b.ch] || {}).col || 'prop') === 'ota', sv = (b.svc || []).reduce((a, x) => a + x.p * x.q, 0);
  const tot = +b.total || 0, oa = b.ch === 'direct' ? tot : Math.min(tot, b.oa ?? tot);      // the OTA collects what it sold; nights or rooms added at the desk are the guest's
  const base = Math.round((ota ? tot - oa + sv : tot + sv) * k), sc = Math.round(base * s), gross = base + sc + Math.round((base + sc) * v);
  return gross - (b.pay || []).reduce((a, p) => p.k === 'fee' || (ota && /^OTA/.test(p.m)) ? a : a + (p.k === 'ref' ? -p.a : p.a), 0);
}
function checkOuts(me, old, d) {
  const was = new Map(old.book.map(b => [b.id, b]));
  for (const b of d.book) {
    const o = was.get(b.id) || {};
    if (b.ph !== 'out') { delete b.out; delete b.debt; continue; }
    if (o.ph === 'out') { if (o.out) b.out = o.out; else delete b.out; if (o.debt) b.debt = o.debt; else delete b.debt; continue; }
    b.out = { t: when(b.out && b.out.t), by: txt(me.name, 80) };
    const x = b.debt, due = owed(d, b);
    if (x) {
      if (desk(me) && old.nd === 0) throw bad('Chủ khách sạn không cho lễ tân ghi nợ', 403);
      if (!txt(x.w, 80) || !DAY.test(x.due)) throw bad('Nhập tên người nợ và hạn trả');
      b.debt = { a: amount(x.a, 1), w: txt(x.w, 80), tel: txt(x.tel, 30), due: x.due, n: txt(x.n, 200), t: b.out.t, by: b.out.by };
    }
    if (b.st !== 'x' && due > 1 && !(b.debt && Math.abs(b.debt.a - due) <= 2)) throw bad('Chưa trả phòng được: khách chưa thanh toán đủ. Hãy tải lại trang rồi thu tiền hoặc ghi nợ', 409);
  }
}
function mergeMoney(me, old, d) {
  const shifts = old.shift || [], closed = Math.max(0, ...shifts.map(x => x.c || 0));
  // payments on bookings
  const was = new Map(); for (const b of old.book) for (const p of b.pay || []) was.set(p.id, p);
  const now = new Set(); for (const b of d.book) for (const p of b.pay || []) {
    const o = was.get(p.id); now.add(p.id);
    if (!o) { p.by = txt(me.name, 80); if (p.im && b.im && !old.book.some(x => x.id === b.id)) { p.im = 1; delete p.t; } else { p.t = when(p.t); delete p.im; } continue; }   // money received before the switch is in no shift
    if (desk(me) && o.t && o.t <= closed && ['k', 'a', 'm', 'd'].some(k => o[k] !== p[k])) throw bad('Ca đã chốt: không sửa hoặc xóa được khoản tiền này', 403);
    for (const k of ['t', 'by', 'im']) if (o[k] === undefined) delete p[k]; else p[k] = o[k];
  }
  if (desk(me)) for (const [id, o] of was) if (o.t && o.t <= closed && !now.has(id)) throw bad('Ca đã chốt: không sửa hoặc xóa được khoản tiền này', 403);
  // hourly stays: the server's clock decides when the guest came and left
  const hrs = new Map(old.book.filter(b => b.hr).map(b => [b.id, b.hr]));
  for (const b of d.book) {
    if (!b.hr) continue; const o = hrs.get(b.id), h = b.hr;
    if (!Array.isArray(h.p) || h.p.length !== 2) throw bad('invalid hourly stay');
    b.hr = { i: o ? o.i : when(h.i), b: amount(o ? o.b : h.b, 1), g: amount(o ? o.g : h.g, 0), p: (o ? o.p : h.p).map(v => amount(v, 0)) };
    if (o && o.o && !(boss(me) && b.ph === 'in')) b.hr.o = o.o; else if (h.o) b.hr.o = when(h.o);
  }
  // cash book
  if (old.cash || d.cash) {
    const O = old.cash || [], ids = new Set(O.map(x => x.id)), N = Array.isArray(d.cash) ? d.cash : [], by = new Map(N.filter(Boolean).map(x => [x.id, x]));
    d.cash = [...N.filter(x => x && ID.test(x.id) && !ids.has(x.id)).slice(0, 50).map(x => {
      if (!DAY.test(x.d) || !['in', 'out'].includes(x.k)) throw bad('invalid cash entry');
      return { id: x.id, t: when(x.t), d: x.d, k: x.k, a: amount(x.a, 1), m: txt(x.m, 30), c: txt(x.c, 40), n: txt(x.n, 200), by: txt(me.name, 80) };
    }), ...O.map(o => { const n = by.get(o.id); return !o.x && n && n.x && boss(me) ? { ...o, x: when(n.x), xb: txt(me.name, 80) } : o; })];
  }
  // shifts: one open at a time, a closed one is final
  if (old.shift || d.shift) {
    const N = new Map((Array.isArray(d.shift) ? d.shift : []).filter(Boolean).map(x => [x.id, x]));
    const O = shifts.map(o => { const n = N.get(o.id); return o.c || !n || !n.c ? o : { ...o, c: when(n.c), cb: txt(me.name, 80), exp: amount(n.exp, -1e11), cnt: amount(n.cnt, 0), n: txt(n.n, 200) }; });
    const add = [...N.values()].filter(x => ID.test(x.id) && !shifts.some(o => o.id === x.id));
    if (add.length > 1 || (add.length && O.some(x => !x.c))) throw bad('Đang có ca chưa chốt', 409);
    d.shift = [...add.map(x => ({ id: x.id, o: when(x.o), by: txt(me.name, 80), ob: amount(x.ob, 0) })), ...O].slice(0, 2000);
  }
}
// ----- minibar: one bill line per booking, room, day and item. A room check sets its count (hq); the front desk may set its own number (fq). Never added up. -----
const whole = (v, max) => { const n = Math.round(Number(v)); if (!(n >= 0 && n <= max)) throw bad('Số lượng không hợp lệ'); return n; };
const UNIT = /^[A-Za-z0-9._\/-]{1,12}$/, lineKey = l => `${l.u}|${l.d}|${l.n}`;
const okMb = m => ['r', 'u'].every(k => Object.values(m[k] || {}).every(l => Array.isArray(l) && l.length <= 200 && l.every(x => x && typeof x.n === 'string' && x.q >= 0 && x.q <= 99)));
function tidyLines(old, d) {
  const was = new Map(old.book.map(b => [b.id, b]));
  for (const b of d.book) {
    const before = ((was.get(b.id) || {}).svc || []).filter(l => l && l.mb), by = new Map(before.map(l => [lineKey(l), l])), seen = new Set();
    if (!before.length && !(b.svc || []).some(l => l && l.mb)) continue;
    b.svc = (b.svc || []).filter(l => {
      if (!l || !l.mb) return true;
      if (!UNIT.test(l.u || '') || !DAY.test(l.d) || seen.has(lineKey(l))) return false;
      seen.add(lineKey(l)); const o = by.get(lineKey(l)); l.q = whole(l.q, 999); l.p = whole(l.p, 1e8); l.n = txt(l.n, 80);
      if (o && o.hq !== undefined) l.hq = o.hq; else delete l.hq;
      return true;
    });
    for (const o of before) if (o.hq !== undefined && !seen.has(lineKey(o))) b.svc.push({ ...o, q: 0, fq: 0 });     // what was counted stays on record, uncharged
  }
}
export function applyCheck(d, c) {
  for (const m of d.msg || []) if (m.u === c.u && m.k === 'chk' && !m.ok) { m.ok = c.t; m.okb = c.by; }
  const b = d.book.find(x => x.id === c.b); if (!b || c.late) return;
  b.svc = b.svc || []; const mine = l => l.mb && l.u === c.u && l.d === c.d;
  for (const i of c.it) {
    const l = b.svc.find(x => mine(x) && x.n === i.n), p = (d.cat || []).find(x => x.n === i.n);
    if (l) { l.hq = i.q; if (l.fq === undefined) l.q = i.q; } else if (p) b.svc.push({ d: c.d, n: i.n, p: p.p, q: i.q, mb: 1, u: c.u, hq: i.q });
  }
  for (const l of b.svc) if (mine(l) && l.hq !== undefined && !c.it.some(i => i.n === l.n)) { l.hq = 0; if (l.fq === undefined) l.q = 0; }
  b.svc = b.svc.filter(l => !(l.mb && !l.q && !l.hq && l.fq === undefined));
}
function staying(d, u, want) {
  const here = b => b.st !== 'x' && b.rooms.some(x => x && x.u === u), pb = ((d.rs || {})[u] || {}).pb;
  const L = d.book.filter(b => b.st !== 'x' && b.ph === 'in' && (here(b) || b.id === pb)), b = L.find(x => x.id === want);
  if (b) return { b: b.id };
  const gone = d.book.filter(x => x.ph === 'out' && here(x) && x.out && Date.now() - x.out.t < 2 * 864e5).sort((x, y) => y.out.t - x.out.t), now = L.find(here) || L[0], o = gone.find(x => x.id === want) || (!now && gone[0]);
  if (!o && now) return { b: now.id };
  return o ? { b: o.id, late: 1 } : null;
}
function mergeRooms(me, old, d, neu) {
  const may = me.P ? me.P.e.has('hk') || me.P.e.has('book') : me.role === 'owner', units = new Set(d.rooms.flatMap(r => r.units)), by = txt(me.name, 80);
  const fresh = (k, n) => { const ids = new Set((old[k] || []).map(x => x.id)); return may ? (Array.isArray(neu[k]) ? neu[k] : []).filter(x => x && ID.test(x.id) && !ids.has(x.id) && units.has(x.u)).slice(0, n) : []; };
  // m.s: when each role has seen a note. One role can only answer for itself. (ok: closed minibar request, or a note seen before 17/12/2026)
  const ok = new Map((may && Array.isArray(neu.msg) ? neu.msg : []).filter(x => x && ((x.s && x.s[me.role]) || x.ok)).map(x => [x.id, (x.s && x.s[me.role]) || x.ok]));
  const msg = [...fresh('msg', 20).map(x => ({ id: x.id, t: when(x.t), u: x.u, by, r: me.role, k: x.k === 'chk' ? 'chk' : 'n', x: x.k === 'chk' ? '' : txt(x.x, 300) })).filter(x => x.k === 'chk' || x.x),
    ...(old.msg || []).map(o => !o.ok && o.k !== 'chk' && ok.has(o.id) && o.r !== me.role && !(o.s && o.s[me.role]) ? { ...o, s: { ...o.s, [me.role]: when(ok.get(o.id)) } } : { ...o })].filter(x => x.t > Date.now() - 90 * 864e5).slice(0, 500);
  if (msg.length || old.msg) d.msg = msg; else delete d.msg;
  const add = fresh('chk', 20).map(x => {
    const s = staying(d, x.u, x.b); if (!s) throw bad('Phòng này không có khách để ghi minibar', 409);
    const names = new Set((d.cat || []).map(c => c.n)), it = new Map();
    for (const i of Array.isArray(x.it) ? x.it.slice(0, 60) : []) if (i && names.has(i.n)) { const n = whole(i.q, 99); if (n) it.set(i.n, n); }
    return { id: x.id, t: when(x.t), d: DAY.test(x.d) && x.d >= vnDay(-1) && x.d <= vnDay(1) ? x.d : vnDay(), u: x.u, ...s, by, it: [...it].map(([n, q]) => ({ n, q })) };
  });
  for (const c of [...add].reverse()) applyCheck(d, c);
  if (add.length || old.chk) d.chk = [...add, ...(old.chk || [])].slice(0, 3000); else delete d.chk;
}
// ----- room price: who changed it, from what to what and why. The front desk may go down by at most d.dc percent (10 unless set); more needs the owner. -----
const near = (a, b) => Math.abs(a - b) <= 1, k1 = v => Math.round(v / 1000) * 1000;
function guardPrice(me, old, d) {
  const front = desk(me), was = new Map(old.book.map(b => [b.id, b])), lim = Math.min(100, Math.max(0, Number(old.dc ?? 10) || 0)), by = txt(me.name, 80);
  const key = b => JSON.stringify([b.rooms.map(x => [x.t, x.ci || b.ci, x.co || b.co, x.rp || b.rp || 'bar'].join('|')).sort(), b.ci, b.co, b.rp || 'bar', !!b.hr]);
  if (me.P) { const now = new Set(d.book.map(b => b.id)); for (const [id, o] of was) if (!now.has(id)) d.book.push(o); }      // bookings are cancelled, never removed
  for (const b of d.book) {
    const o = was.get(b.id);
    // amount the OTA sold: set once; the front desk cannot change it, except a channel update that brings a new amount
    { const v = Math.round(+b.oa), ok = b.oa != null && v >= 0 && v <= 1e11;
      if (o && o.oa != null && front && !(ok && b.cxId && v === Math.round(+b.total))) b.oa = o.oa;
      else if (ok) b.oa = front && o && o.oa == null ? Math.min(v, Math.round(+o.total) || 0) : v; else delete b.oa; }
    if (front) {
      if (o && o.ph === 'out' && b.ph === 'out') continue;
      for (const l of b.svc || []) if (!l.mb && (!(l.p >= 0) || !(l.q >= 0))) throw bad('Số lượng không hợp lệ');
      if (o && o.tax) b.tax = o.tax;
      if (b.hr) { const t = b.rooms[0] && b.rooms[0].t, h = old.hr || {}, set = (h.p || {})[t]; b.hr = { ...b.hr, i: o && o.hr ? o.hr.i : when(b.hr.i), ...(o && o.hr ? { b: o.hr.b, g: o.hr.g, p: o.hr.p } : set ? { b: h.b || 2, g: h.g ?? 15, p: [...set] } : {}), ...(b.hr.o ? { o: when(b.hr.o) } : {}) }; }
    }
    const seen = new Set(((o && o.pl) || []).map(x => x.id)), mine = (Array.isArray(b.pl) ? b.pl : []).find(x => x && ID.test(x.id) && !seen.has(x.id)), why = mine ? txt(mine.n, 200) : '', ask = b.ask;
    if (o && o.pl) b.pl = o.pl; else delete b.pl;
    if (o && o.ask) b.ask = o.ask; else delete b.ask;
    if (!o) {
      delete b.bt; if (b.cxId && b.ch !== 'direct') continue;                          // OTA bookings keep the amount the channel sent
      const p1 = price(d, b), v = Math.round(+b.total);
      // a new booking keeps the price the hotel typed (direct and non-OTA sales are priced by the front desk, not by the BAR)
      if (b.pm && !b.hr && v >= 0 && v <= 1e11) { b.total = v; b.bt = v; b.pm = 1; if (!near(v, p1)) b.pl = [{ id: mine ? mine.id : randomBytes(6).toString('hex'), t: when(mine && mine.t), by, r: me.role, k: 'in', a: p1, z: v, n: '' }]; }
      else if (front) { b.total = p1; delete b.pm; }
      continue;
    }
    const was0 = Math.round(+o.total) || 0, f = key(o) !== key(b), hr = b.hr || o.hr, p1 = price(d, b), p0 = f ? price(d, o) : p1, out = b.ph === 'out' && o.ph !== 'out';
    b.total = Math.round(+b.total) || 0; if (b.total < 0 || b.total > 1e11) throw bad('Số tiền không hợp lệ');
    const log = (k, n, base) => { b.pl = [{ id: mine ? mine.id : randomBytes(6).toString('hex'), t: when(mine && mine.t), by, r: me.role, k, a: was0, z: b.total, n, ...(base ? { s: base } : {}) }, ...(o.pl || [])].slice(0, 50); };
    let base = o.pm ? o.bt ?? was0 : f || hr ? p1 : was0, exp = o.pm ? was0 : base, moved = f;
    if (o.pm && f) { if (o.hr && !b.hr) base = exp = p1; else if (!hr && p0 && p1 !== p0) { base = k1(base * p1 / p0); exp = k1(was0 * p1 / p0); if (p1 > p0) exp = Math.max(exp, k1(was0 + (base - (o.bt ?? was0)) * (1 - lim / 100))); } }
    if (!b.pm) {
      if (front) b.total = o.pm || f || hr || !near(b.total, was0) ? p1 : was0;
      delete b.bt; delete b.pm; if (!hr && b.total !== was0) log(f ? 'auto' : 'std', '');
    } else if (b.cxId && b.ch !== 'direct' && !mine && !near(b.total, exp)) { b.bt = b.total; log('auto', 'OTA'); }
    else if (near(b.total, exp) || (out && near(b.total, was0) && b.total >= exp)) { b.bt = base; if (!hr && b.total !== was0) log('auto', ''); }
    else {
      if (front) {
        if (b.hr) throw bad('Giá theo giờ tự tính theo thời gian ở. Hãy gửi chủ khách sạn duyệt nếu cần đổi', 403);
        if (b.total < Math.floor(base * (1 - lim / 100)) - 1) throw bad('Giảm quá mức cho phép, cần chủ khách sạn duyệt', 403);
      }
      b.bt = base; moved = true; log(!front && o.ask && mine && mine.k === 'ok' ? 'ok' : 'set', why, base);
    }
    if (b.hr && !b.pm) delete b.bt;
    // a request waits for the owner; it ends when the price, the dates or the rooms change
    if (front && ask && (!o.ask || o.ask.id !== ask.id) && ID.test(ask.id || '')) { b.ask = { id: ask.id, t: when(ask.t), by, a: amount(ask.a, 0), n: txt(ask.n, 200), ...(Array.isArray(ask.rm) && ask.rm.length && ask.rm.length <= 50 ? { rm: cleanRooms(ask.rm) } : {}) }; }
    else if (!ask && o.ask) { delete b.ask; if (!front && near(b.total, was0)) log('no', why); }
    if (b.ask && (moved || b.ph === 'out' || b.st === 'x')) delete b.ask;
  }
}
function mergeHotel(me, old, neu) {
  const can = k => (me.P ? me.P.e.has(k) : me.role === 'owner'), sees = k => !me.P || me.P.v.has(k);
  if (!neu || (me.P && !me.P.e.size && !sees('guest'))) return old;
  let d;
  if (me.role === 'owner') d = { ...neu, map: old.map };
  else {
    d = { ...old }; for (const g of Object.keys(KEYS)) if (can(g)) for (const k of [...KEYS[g], 'log', 'dirty']) if (k in neu) d[k] = neu[k];
    if (sees('guest') && 'dl' in neu) d.dl = neu.dl;
    if (can('book')) {
      // a booking may bring a new guest profile even if the role cannot open the guest list; costs this role does not see stay as they were
      if (!can('guest')) { const ids = new Set((old.guests || []).map(g => g.id)), add = (Array.isArray(neu.guests) ? neu.guests : []).filter(g => g && ID.test(g.id) && !ids.has(g.id)).slice(0, 50).map(g => ({ id: g.id, name: txt(g.name, 80), phone: txt(g.phone, 30), email: txt(g.email, 80), nat: '', idn: '', note: '', cons: '', cr: vnDay() })); if (add.length) d.guests = [...(old.guests || []), ...add]; }
      if (!sees('stat') && Array.isArray(d.book)) { const c = new Map(old.book.map(b => [b.id, b.cost])); d.book = d.book.map(b => ({ ...b, cost: (b && c.get(b.id)) || [] })); }
    }
  }
  // channels: which ones are opened, commissions and the Channex link belong to the SaaS admin
  d.ch = Object.fromEntries(Object.entries(old.ch || {}).map(([k, c]) => {
    const n = (neu.ch || {})[k] || {}, r = { ...c, last: typeof n.last === 'string' ? n.last.slice(0, 60) : c.last };
    if (me.role === 'owner') { r.on = !!(c.allow && n.on); r.mk = Number.isFinite(n.mk) ? n.mk : c.mk; }
    return [k, r];
  }));
  for (const k of ['cash', 'shift']) if (!can('cash')) { if (k in old) d[k] = old[k]; else delete d[k]; }
  if (old.cx) d.cx = { ...old.cx, ...(neu.cx || {}), url: old.cx.url, token: old.cx.token }; else delete d.cx;
  // log of guest list downloads: append only, always under the real account
  if (old.dl || d.dl) { const seen = new Set((old.dl || []).map(x => x.id)); d.dl = [...(Array.isArray(d.dl) ? d.dl : []).filter(x => x && ID.test(x.id) && !seen.has(x.id)).slice(0, 50).map(x => ({ id: x.id, t: Date.now(), u: me.id, n: me.name, k: String(x.k).slice(0, 4), c: Math.max(0, Math.round(+x.c) || 0) })), ...(old.dl || [])].slice(0, 500); }
  cleanAtt(old, d, me.role === 'owner');
  cleanBank(old, d, me.role === 'owner');
  cleanMoney(old, d, neu, me.role === 'owner');
  checkData(d);
  { const was = new Map(old.book.map(b => [b.id, b])); d.book = d.book.map(b => { const o = was.get(b.id), { im, imc, ...r } = b, s = o || (me.role === 'owner' ? b : {}); return { ...r, ...(ID.test(s.im || '') ? { im: s.im, imc: txt(s.imc, 40) } : {}) }; }); }
  if (desk(me)) lockClosed(old, d);
  d.book = d.book.map(b => ({ ...b, ...(b.svc ? { svc: b.svc.map(l => ({ ...l })) } : {}) }));
  if (can('book')) tidyLines(old, d);
  if (d.rs) d.rs = Object.fromEntries(Object.entries(d.rs).map(([u, x]) => { if (!x || typeof x !== 'object') return [u, x]; const { pb, ...r } = x, was = ((old.rs || {})[u] || {}).pb, v = me.role === 'hk' ? was : pb; return [u, r.st === 'dirty' && ID.test(v || '') ? { ...r, pb: v } : r]; }));
  mergeRooms(me, old, d, neu);
  if (d.mb && !okMb(d.mb)) throw bad('invalid minibar');
  if (d.dc !== undefined && !(d.dc >= 0 && d.dc <= 100)) throw bad('invalid limit');
  if (can('book')) { guardPrice(me, old, d); checkOuts(me, old, d); }
  if (can('book') || can('cash')) mergeMoney(me, old, d);
  if (!Object.entries(d.rs || {}).every(([q, x]) => /^[A-Za-z0-9._\/-]{1,12}$/.test(q) && x && ['clean', 'dirty', 'repair'].includes(x.st))) throw bad('invalid room status');
  d.ev = activity(me, old, d);
  return d;
}
async function takePw(u, old, me) {
  // u comes from the browser: ph is 1 (unchanged), null, or a new SHA-256 set by someone allowed to manage this account
  // fpw: when the person asked for a new password (cleared once someone sets one); only the server writes it
  const np = u.id !== me.id && u._ph, keep = { ph: old ? old.ph : null, ...(old && old.must ? { must: 1 } : {}), ...(old && old.tf ? { tf: old.tf } : {}), ...(old && old.fpw && !np ? { fpw: old.fpw } : {}) };
  delete u.must; delete u.ph; delete u.tf; delete u.tfa; delete u.fpw;
  return { ...u, ...keep, ...(np ? { ph: await wrapHash(u._ph), must: 1 } : {}), _ph: undefined };
}
async function mergeUsers(me, doc, list, inScope, allow) {
  if (!Array.isArray(list)) return doc.users;
  const rest = doc.users.filter(u => !inScope(u)), old = new Map(doc.users.map(u => [u.id, u])), out = [];
  for (const raw of list) {
    if (!raw || !ID.test(raw.id) || !/^[a-z0-9._-]{3,60}$/.test(raw.un || '') || typeof raw.name !== 'string') throw bad('invalid user');
    const o = old.get(raw.id);
    if (o && !inScope(o)) continue;                                            // visible, but not this person's to change
    const u = allow(raw, o); if (!u) throw bad('not allowed to manage this user', 403);
    u._ph = HEX.test(raw.ph || '') && !(o && await checkHash(raw.ph, o.ph)) ? raw.ph : null;
    const r = await takePw(u, o, me); delete r._ph; out.push(r);
  }
  const all = [...out, ...rest], uns = all.map(u => u.un), idl = all.map(u => u.id);
  if (new Set(uns).size !== uns.length) throw bad('Tên đăng nhập đã tồn tại');
  if (new Set(idl).size !== idl.length) throw bad('duplicate user');
  return all;
}

export async function mergeFrom(who, doc, neu) {
  const me = resolve(who, doc);
  if (me.role === 'admin') {
    const out = {}; for (const k of SHARED) if (k in neu) out[k] = neu[k];
    for (const k of ['pf', 'pays']) if (!(k in neu) && k in doc) out[k] = doc[k];           // a page opened before this version does not know them
    if (!neu.tenants.every(t => t && ID.test(t.id) && neu.data[t.id])) throw bad('invalid state');
    for (const t of neu.tenants) { const d = neu.data[t.id], o = doc.data[t.id]; checkData(d); d.ev = o && d.book.length ? o.ev || [] : []; }
    out.users = await mergeUsers(me, doc, neu.users, () => true, (u, o) => {
      if (![...PLATFORM, 'owner'].includes(u.role) && !isStaff(u.role)) return null;
      return u.id === me.id ? { ...u, role: o.role, status: o.status } : { ...u };
    });
    if (!out.users.some(u => u.id === me.id)) throw bad('cannot delete yourself', 403);
    // access log: append only, and always under the real account
    const seen = new Set((doc.alog || []).map(x => x.t + '|' + x.u)), add = (neu.alog || []).filter(x => x && !seen.has(x.t + '|' + x.u)).map(x => ({ ...x, u: me.id, n: me.name }));
    out.alog = [...add, ...(doc.alog || [])].slice(0, 1000);
    out.nd = 1;
    return out;
  }
  const ids = tenantIds(me, doc), out = { ...doc, data: { ...doc.data } };
  for (const i of ids) {
    out.data[i] = mergeHotel(me, doc.data[i], neu.data[i]);
    // everybody can open a trial: keep one of them from filling the shared store
    const t = doc.tenants.find(x => x.id === i); if (t.self && t.status === 'trial') { const n = JSON.stringify(out.data[i]).length; if (n > 2e6 && n > JSON.stringify(doc.data[i]).length) throw bad('Tài khoản dùng thử đã đầy dung lượng. Vui lòng gọi 0909 598 007', 413); }
  }
  if (me.role === 'owner') {
    out.users = await mergeUsers(me, doc, neu.users, u => isStaff(u.role) && ids.includes(u.t), (u, o) =>
      u.id === me.id || !isStaff(u.role) || !ids.includes(u.t) ? null : { id: u.id, name: u.name.slice(0, 80), un: u.un, email: String(u.email || ''), role: u.role, t: u.t, org: null, status: o ? o.status : 'active' });
    if (out.users.some(u => isStaff(u.role) && ids.includes(u.t) && !hasRole(out.data[u.t], u.role))) throw bad('Vai trò này đang có tài khoản sử dụng. Hãy chuyển họ sang vai trò khác trước', 409);
  }
  return out;
}
