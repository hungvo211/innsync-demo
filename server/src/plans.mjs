// Self sign-up, plans and payment requests of hotel owners. Prices follow the same rules as src/app.html (planFee, feeAt, amt): change both.
import { randomBytes, randomInt } from 'node:crypto';
import { preHash, wrapHash } from './auth.mjs';

export const TOS = '2026-12-17.2';                     // version of the trial terms on innsync.vn/terms/
export const PROMO = { until: '2026-12-31', dc: 30 };  // the launch offer (30% off the first 12 months) ended on 31/12/2026; 2027 offers are bonus months by term (pricing policy of 01/01/2027)
const MAX_SELF = 100, MAX_HOTELS = 10, TIER = 100;
const PDEF = { basic: { p: 249000, inc: 20, r: 12000, r2: 12000, s: 99, c: 0, mx: 50, fl: 169000 }, connect: { p: 450000, inc: 10, r: 25000, r2: 25000, s: 99, c: 99, mx: 80, fl: 300000 }, pro: { p: 1390000, inc: 30, r: 35000, r2: 35000, s: 99, c: 99, mx: 150, fl: 950000 }, resort: { p: 2990000, inc: 30, r: 35000, r2: 25000, s: 99, c: 99, mx: 0, fl: 2000000 } };   // price list of 01/01/2027
const TYPES = ['Khách sạn', 'Resort', 'Villa', 'Homestay'], REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'];
// Payment terms and offers are data the SaaS admin edits (Admin > Plans): doc.terms, doc.promos, doc.pcap. Defaults follow the pricing policy of 01/01/2027.
// The same rules are in src/app.html (TDEF, PRDEF, quote): change both.
//   term: k key (stored as the tenant's cycle), n name, pay months paid, sur surcharge %, gift bonus months, rg bonus months when renewing the same term, pr offers allowed
//   promo: id, n name, on, from/to dates (empty = open), k 'm' bonus months | 'p' % off, v value, m months the % applies to (0 = the whole term),
//          cy terms it applies to, pl plans (empty = all), nw new customers only (never paid), auto 1 = applies by itself, 0 = the admin grants it to a customer (t.pg),
//          g group: offers of one group do not add up, the best one counts
export const TDEF = [
  { k: 'Quý', n: 'Trả theo quý', pay: 3, sur: 20, gift: 0, rg: 0, pr: 1 },   // shortest term since 02/01/2027; only offers the admin grants for 'Quý' (3 properties −10%)
  { k: 'Năm', n: 'Trả 1 năm', pay: 12, sur: 0, gift: 2, rg: 1, pr: 1 },
  { k: '2 năm', n: 'Trả 2 năm', pay: 24, sur: 0, gift: 6, rg: 4, pr: 1, lock: 1 },
];
export const PRDEF = [
  { id: 'mua1', n: 'Thêm 1 tháng mùa cao điểm', on: 1, from: '2027-01-01', to: '2027-03-31', k: 'm', v: 1, m: 0, cy: ['Năm', '2 năm'], pl: [], nw: 1, auto: 1, g: 'mua' },
  { id: 'mua4', n: 'Thêm 1 tháng mùa cao điểm', on: 1, from: '2027-10-01', to: '2027-12-31', k: 'm', v: 1, m: 0, cy: ['Năm', '2 năm'], pl: [], nw: 1, auto: 1, g: 'mua' },
  { id: 'chuyen', n: 'Chuyển từ phần mềm khác', on: 1, from: '2027-01-01', to: '', k: 'm', v: 3, m: 0, cy: ['Năm', '2 năm'], pl: [], nw: 1, auto: 0, g: 'x' },
  { id: 'nhom', n: 'Từ 3 cơ sở', on: 1, from: '2027-01-01', to: '', k: 'p', v: 10, m: 0, cy: ['Quý', 'Năm', '2 năm'], pl: [], nw: 0, auto: 0, g: 'x' },
  { id: 'gioithieu', n: 'Giới thiệu khách sạn mới', on: 1, from: '2027-01-01', to: '', k: 'm', v: 1, m: 0, cy: ['Năm', '2 năm'], pl: [], nw: 0, auto: 0, g: 'gt' },
];
// monthly payment ended on 02/01/2027: a saved 'Tháng' term becomes the quarterly one, and customers still on 'Tháng' renew by the quarter
const Q = doc => ({ ...TDEF[0], sur: doc.msur ?? 20 });
export const termsOf = doc => (Array.isArray(doc.terms) && doc.terms.length ? (doc.terms.some(x => x.k === 'Quý') ? doc.terms.filter(x => x.k !== 'Tháng') : doc.terms.map(x => x.k === 'Tháng' ? { ...Q(doc), sur: x.sur ?? 20 } : x)) : TDEF.map(x => x.k === 'Quý' ? Q(doc) : x));
export const promosOf = doc => (Array.isArray(doc.promos) ? doc.promos : PRDEF);
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
export const today = (n = 0) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const addMo = (s, m) => { const d = new Date(s + 'T00:00:00Z'), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + m); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d.toISOString().slice(0, 10); };   // 31/01 + 1 month = 28/02
const id = p => p + randomBytes(6).toString('hex');

// a module of the app is on for a hotel: its own switch first (t.feat), else its plan. Same rule as fon/PFD in src/app.html: change both.
// Guest page and messages ('msg') start from the Connect plan.
export function featOn(doc, t, m) {
  const o = t && t.feat && t.feat[m], today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  if (o && o.s && (!o.x || o.x >= today)) return o.s === 'on';
  const P = (plansOf(doc) || {})[t && t.plan]; if (P && Array.isArray(P.f)) return P.f.includes(m);
  return !(t && t.plan === 'basic');
}
// doc.plans holds a copy of the plan list that the app saved (pv = version of the defaults it was saved with). A copy older than
// PV keeps the admin's own plans but takes the current defaults for the built-in ones, so a new price list reaches every screen.
// Bump PV (and the app's pv migration) whenever PDEF changes.
export const PV = 5;
export const plansOf = doc => { const P = doc.plans && Object.keys(doc.plans).length ? doc.plans : null; if (!P) return PDEF; return (doc.pv || 0) >= PV ? P : { ...P, ...PDEF }; };
const roomsOf = d => ((d && d.rooms) || []).reduce((a, r) => a + (r.total || r.units.length), 0);
const due = t => t.paidTo || t.start;
function feeOf(doc, t, n, day, pct = 0) {
  const P = plansOf(doc)[t.plan] || Object.values(plansOf(doc))[0], i = P.inc || 0;
  const base = t.price ?? P.p + P.r * Math.max(0, Math.min(n, TIER) - i) + (P.r2 ?? P.r) * Math.max(0, n - Math.max(TIER, i));
  const dc = Math.max(t.dc > 0 && (!t.dcx || day < t.dcx) ? t.dc : 0, pct);
  const extra = Object.values(t.feat || {}).reduce((a, o) => a + (o && o.s === 'on' && (!o.x || o.x >= today()) ? +o.p || 0 : 0), 0);
  return Math.round(base * (1 - dc / 100)) + extra;
}
const N = (v, lo, hi, d = 0) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
export const termOf = (doc, k) => { const L = termsOf(doc); if (k === 'Tháng') k = 'Quý'; return L.find(x => x.k === k) || L.find(x => x.k === 'Năm') || L[0]; };
// offers this customer gets for this plan and term on this day: the ones that run by themselves, and the ones the admin gave them
export function offers(doc, t, plan, cycle, day = today()) {
  const T = termOf(doc, cycle); if (!T || !T.pr) return [];
  const mine = new Map((t.pg || []).map(g => [g.id, g]));
  const L = promosOf(doc).filter(p => p && p.on && (!p.from || day >= p.from) && (!p.to || day <= p.to) && (p.cy || []).includes(T.k) && (!(p.pl || []).length || p.pl.includes(plan)) && (!p.nw || t.status === 'trial') && (p.auto || mine.has(p.id)))
    .map(p => ({ ...p, v: N(mine.has(p.id) && mine.get(p.id).v != null ? Math.min(+mine.get(p.id).v, +p.v) : p.v, 0, p.k === 'p' ? 50 : 24) }));
  const best = new Map(); for (const p of L) { const k = p.g || p.id, o = best.get(k); if (!o || p.v * (p.k === 'p' ? 0.24 : 1) > o.v * (o.k === 'p' ? 0.24 : 1)) best.set(k, p); }
  return [...best.values()];
}
// what a payment for this plan and term costs, how many months it buys, and which offers it uses
export function quote(doc, t, plan, cycle, n, day = today()) {
  const T = termOf(doc, cycle), x = { ...t, plan, cycle: T.k, price: plan === t.plan ? t.price ?? null : null }, pay = Math.round(N(T.pay, 1, 60, 1)), from = due(t);
  const O = offers(doc, t, plan, T.k, day), pct = O.filter(p => p.k === 'p');
  let a = 0; for (let i = 0; i < pay; i++) a += feeOf(doc, x, n, addMo(from, i), pct.reduce((m, p) => !p.m || i < p.m ? Math.max(m, p.v) : m, 0));
  const amt = Math.round(a * (1 + N(T.sur, 0, 100) / 100)), renew = t.status === 'active' && t.cycle === T.k;
  let gift = Math.round(N(renew ? T.rg : T.gift, 0, 24)) + O.filter(p => p.k === 'm').reduce((s, p) => s + Math.round(p.v), 0);
  gift = Math.min(gift, Math.floor(pay * N(doc.pcap ?? 50, 0, 100) / 100));                     // free months stay within a share of the months paid
  const fl = N((plansOf(doc)[plan] || {}).fl, 0, 1e9); if (fl && pay > 1) while (gift > 0 && amt / (pay + gift) < fl) gift--;   // and the average month stays above the plan's floor
  return { amt, pay, gift, use: pay + gift, avg: Math.round(amt / (pay + gift)), from, to: addMo(from, pay + gift), pm: O.map(p => p.id), term: T.k };
}
// what anyone may see before signing up (sign-up page, website): prices, terms, and the offers that apply by themselves
export function publicOffer(doc) {
  const d = today(), P = plansOf(doc), plans = {};
  for (const [k, v] of Object.entries(P)) plans[k] = { p: v.p, inc: v.inc, r: v.r, r2: v.r2, s: v.s, c: v.c, mx: v.mx, d: v.d || '', ...(Array.isArray(v.f) ? { f: v.f } : {}) };
  const promos = promosOf(doc).filter(p => p && p.on && p.auto && (!p.to || p.to >= d)).map(({ id, n, from, to, k, v, m, cy, pl, nw, g }) => ({ id, n, from, to, k, v, m, cy, pl, nw, g }));
  return { plans, terms: termsOf(doc).map(({ k, n, pay, sur, gift, rg, pr, lock }) => ({ k, n, pay, sur, gift, rg, pr, lock })), promos, pcap: doc.pcap ?? 50 };
}
export function amount(doc, t, n) { return quote(doc, t, t.plan, t.cycle, n).amt; }
// choosing a plan: a price or discount set by hand stays with the same plan; the 2026 launch discount is cleared
export function choose(t, plan, cycle) {
  const x = { ...t, plan, cycle };
  if (plan !== t.plan) x.price = null;
  if (t.promo || (t.status === 'trial' && !(t.dc > 0))) Object.assign(x, { dc: 0, dcx: '', promo: 0 });
  return x;
}
export const signupOpen = doc => !(doc.pf && doc.pf.open === 0) && doc.tenants.filter(t => t.self && t.status === 'trial').length < MAX_SELF;
// Who receives the money must be entered first. who 'p': a person, for the time until the company exists (owner's decision of 17/12/2026); a tax code is then optional
export const payable = doc => { const { co, bank, who } = doc.pf || {}; return !!(co && co.name && (who === 'p' ? /^(\d{10}|\d{12}|\d{13})?$/ : /^\d{10}(\d{3})?$/).test(co.tax || '') && bank && /^\d{6}$/.test(bank.bin || '') && /^[0-9A-Za-z]{6,19}$/.test(bank.acc || '') && bank.nm); };

function hotelData(n) {
  const ch = {};   // channels are added per hotel: by the Innsync admin, from Channex, or when a booking arrives from a new channel
  const units = Array.from({ length: n }, (_, i) => String((1 + Math.floor(i / 20)) * 100 + 1 + i % 20));      // 101-120, 201-220 ...: the owner renames them in Settings
  return { mode: 'auto', rp: [{ id: 'bar', name: 'Giá linh hoạt', type: 'bar', adj: 0, add: 0, cxl: 1, pre: false, minLos: 1, on: true }], map: {}, rooms: [{ id: 'r1', name: 'Tiêu chuẩn', base: 500000, units, total: n }], cal: {}, book: [], guests: [], gv: 2, ch, log: [], dirty: 0, blocks: [], rs: {}, tax: { svc: 0, vat: 8, vat2: 10, vatFrom: '2027-01-01', incl: true, biz: 'co' }, seq: 0, combos: [], cat: [] };
}
function readHotel(doc, b) {
  const h = { name: txt(b.prop, 80), type: TYPES.includes(b.type) ? b.type : TYPES[0], city: txt(b.city, 60), region: REGIONS.includes(b.region) ? b.region : REGIONS[2], n: Math.floor(Number(b.rooms)), plan: String(b.plan || ''), cycle: termsOf(doc).some(x => x.k === b.cycle) ? b.cycle : 'Năm' };
  if (h.name.length < 2) throw bad('Nhập tên cơ sở lưu trú');
  if (!(h.n >= 1 && h.n <= 500)) throw bad('Số phòng từ 1 đến 500');
  if (!Object.hasOwn(plansOf(doc), h.plan)) throw bad('Chọn một gói');
  const mx = plansOf(doc)[h.plan].mx; if (mx && h.n > mx) throw bad('Số phòng vượt giới hạn của gói này');
  return h;
}
function addHotel(doc, org, who, h) {
  const t = id('t'), s = today();
  doc.tenants.push(choose({ id: t, name: h.name, plan: h.plan, status: 'trial', region: h.region, city: h.city, type: h.type, start: s, end: addMo(s, 12), cycle: h.cycle, price: null, contact: who.name, email: who.email, note: '', org, paidTo: today(30), self: 1 }, h.plan, h.cycle));
  doc.data[t] = hotelData(h.n); return t;
}

export async function signUp(doc, b) {
  if (!signupOpen(doc)) throw bad('Đăng ký trực tuyến đang tạm đóng. Vui lòng gọi 0909 598 007.', 403);
  const h = readHotel(doc, b), name = txt(b.name, 80), email = txt(b.email, 120).toLowerCase(), phone = txt(b.phone, 30), un = String(b.un || '').trim().toLowerCase(), pw = String(b.pw || '');
  if (name.length < 2) throw bad('Nhập họ tên của bạn');
  if (!/^\+?[\d\s().-]{8,20}$/.test(phone)) throw bad('Số điện thoại chưa hợp lệ');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('Email không hợp lệ');
  if (!/^[a-z0-9._-]{4,40}$/.test(un)) throw bad('Tên đăng nhập từ 4 ký tự, chỉ gồm chữ không dấu, số và . _ -');
  if (pw.length < 8 || pw.length > 200 || pw.toLowerCase() === un || /^(.)\1+$/.test(pw) || /^(12345678|123456789|password|matkhau)/i.test(pw)) throw bad('Mật khẩu từ 8 ký tự và không quá dễ đoán');
  if (b.terms !== true) throw bad('Bạn cần đồng ý với điều khoản dùng thử');
  if (doc.users.some(u => u.un === un)) throw bad('Tên đăng nhập đã tồn tại');
  if ((doc.orgs || []).some(o => String(o.email || '').toLowerCase() === email) || doc.users.some(u => String(u.email || '').toLowerCase() === email)) throw bad('Email này đã có tài khoản. Hãy đăng nhập, hoặc gọi 0909 598 007 nếu bạn quên mật khẩu');
  const org = id('o'), u = { id: id('a'), name, un, email, role: 'owner', t: null, org, status: 'active' };
  u.ph = await wrapHash(preHash(u.id, pw));
  doc.orgs = [...(doc.orgs || []), { id: org, name: h.name, tax: '', email, rep: name, phone, src: 'Inbound website', sale: null, signed: today(), note: '', self: 1, tos: { v: TOS, t: Date.now(), un } }];
  doc.users.push(u); addHotel(doc, org, { name, email }, h); return u;
}

// what a signed-in owner may do with the subscription; changes doc and returns the answer
export function subApi(doc, me, b) {
  if (me.role !== 'owner') throw bad('Bạn không có quyền', 403);
  if (b.op === 'add') {
    const mine = doc.tenants.filter(t => t.org === me.org); if (mine.length >= MAX_HOTELS) throw bad('Để thêm nhiều cơ sở hơn, vui lòng gọi 0909 598 007');
    if (!signupOpen(doc)) throw bad('Đăng ký trực tuyến đang tạm đóng. Vui lòng gọi 0909 598 007.', 403);
    return { t: addHotel(doc, me.org, { name: me.name, email: me.email || '' }, readHotel(doc, b)) };
  }
  doc.pays = doc.pays || [];
  if (b.op === 'sent' || b.op === 'drop') {
    const x = doc.pays.find(p => p.id === b.id && doc.tenants.some(t => t.id === p.t && t.org === me.org));
    if (!x || x.st !== (b.op === 'sent' ? 'new' : x.st === 'sent' ? 'sent' : 'new')) throw bad('Yêu cầu thanh toán không còn hiệu lực', 409);
    if (b.op === 'sent') { x.st = 'sent'; x.sentAt = Date.now(); } else x.st = 'drop';
    return { ok: true };
  }
  const t = doc.tenants.find(x => x.id === b.t && x.org === me.org); if (!t) throw bad('Bạn không có quyền', 403);
  const plan = String(b.plan || t.plan), cycle = termsOf(doc).some(x => x.k === b.cycle) ? b.cycle : t.cycle, P = plansOf(doc)[plan], n = roomsOf(doc.data[t.id]);
  if (!Object.hasOwn(plansOf(doc), plan)) throw bad('Chọn một gói');
  if (P.mx && n > P.mx) throw bad('Số phòng vượt giới hạn của gói này');
  if (doc.users.filter(u => u.t === t.id).length > P.s) throw bad('Số tài khoản nhân viên vượt giới hạn của gói này');
  if (t.status === 'suspended') throw bad('Tài khoản đang tạm khóa. Vui lòng gọi 0909 598 007');
  if (doc.pays.some(p => p.t === t.id && p.st === 'sent')) throw bad('Đang chờ Innsync xác nhận khoản thanh toán trước', 409);
  if (b.op === 'plan') {
    if (t.status !== 'trial') throw bad('Đổi gói giữa kỳ: vui lòng gọi 0909 598 007');
    Object.assign(t, choose(t, plan, cycle)); doc.pays = doc.pays.filter(p => !(p.t === t.id && p.st === 'new')); return { ok: true };
  }
  if (b.op === 'pay') {
    if (!payable(doc)) throw bad('Innsync chưa mở thanh toán trực tuyến', 403);
    if (t.status === 'active' && due(t) > today(45)) throw bad('Chưa đến kỳ thanh toán. Bạn có thể thanh toán trước hạn 45 ngày');
    const x = choose(t, plan, cycle), q = quote(doc, x, plan, cycle, n);
    doc.pays = doc.pays.filter(p => !(p.t === t.id && p.st === 'new'));
    const p = { id: id('p'), t: t.id, plan, cycle, rooms: n, amt: q.amt, from: q.from, to: q.to, pay: q.pay, gift: q.gift, pm: q.pm, dc: x.dc || 0, dcx: x.dcx || '', promo: 0, ref: 'IS' + Array.from({ length: 7 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join(''), at: Date.now(), by: me.name, st: 'new' };
    if (p.amt <= 0) throw bad('Số tiền không hợp lệ');
    doc.pays = [p, ...doc.pays].slice(0, 1000); return { pay: p };
  }
  throw bad('invalid request');
}
