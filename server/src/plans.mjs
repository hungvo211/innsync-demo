// Self sign-up, plans and payment requests of hotel owners. Prices follow the same rules as src/app.html (planFee, feeAt, amt): change both.
import { randomBytes, randomInt } from 'node:crypto';
import { preHash, wrapHash } from './auth.mjs';

export const TOS = '2026-12-17.2';                     // version of the trial terms on innsync.vn/terms/
export const PROMO = { until: '2026-12-31', dc: 30 };  // the launch offer (30% off the first 12 months) ended on 31/12/2026; 2027 offers are bonus months by term (pricing policy of 01/01/2027)
const MAX_SELF = 100, MAX_HOTELS = 10, TIER = 100;
const PDEF = { basic: { p: 249000, inc: 20, r: 12000, r2: 12000, s: 99, c: 0, mx: 50 }, connect: { p: 450000, inc: 10, r: 25000, r2: 25000, s: 99, c: 99, mx: 80 }, pro: { p: 1390000, inc: 30, r: 35000, r2: 35000, s: 99, c: 99, mx: 150 }, resort: { p: 2990000, inc: 30, r: 35000, r2: 25000, s: 99, c: 99, mx: 0 } };   // price list of 01/01/2027
const TYPES = ['Khách sạn', 'Resort', 'Villa', 'Homestay'], REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'], CYCLES = ['Tháng', 'Năm'];
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
export const today = (n = 0) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const addMo = (s, m) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
const id = p => p + randomBytes(6).toString('hex');

// a module of the app is on for a hotel: its own switch first (t.feat), else its plan. Same rule as fon/PFD in src/app.html: change both.
// Guest page and messages ('msg') start from the Connect plan.
export function featOn(doc, t, m) {
  const o = t && t.feat && t.feat[m], today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  if (o && o.s && (!o.x || o.x >= today)) return o.s === 'on';
  const P = (plansOf(doc) || {})[t && t.plan]; if (P && Array.isArray(P.f)) return P.f.includes(m);
  return !(t && t.plan === 'basic');
}
export const plansOf = doc => (doc.plans && Object.keys(doc.plans).length ? doc.plans : PDEF);
const roomsOf = d => ((d && d.rooms) || []).reduce((a, r) => a + (r.total || r.units.length), 0);
const due = t => t.paidTo || t.start;
function feeOf(doc, t, n, day) {
  const P = plansOf(doc)[t.plan] || Object.values(plansOf(doc))[0], i = P.inc || 0;
  const base = t.price ?? P.p + P.r * Math.max(0, Math.min(n, TIER) - i) + (P.r2 ?? P.r) * Math.max(0, n - Math.max(TIER, i));
  const dc = t.dc > 0 && (!t.dcx || day < t.dcx) ? t.dc : 0;
  const extra = Object.values(t.feat || {}).reduce((a, o) => a + (o && o.s === 'on' && (!o.x || o.x >= today()) ? +o.p || 0 : 0), 0);
  return Math.round(base * (1 - dc / 100)) + extra;
}
export function amount(doc, t, n) {
  const y = t.cycle === 'Năm', k = y ? 12 : t.cycle === 'Quý' ? 3 : 1; let a = 0;
  for (let i = 0; i < k; i++) a += feeOf(doc, t, n, addMo(due(t), i));
  return Math.round(a * (y ? 1 : 1 + (doc.msur ?? 20) / 100));
}
// the website's offer goes with yearly payment; a discount set by hand is left alone
export function choose(t, plan, cycle) {
  const x = { ...t, plan, cycle }, hand = t.dc > 0 && !t.promo;
  if (plan !== t.plan) x.price = null;
  if (!hand) { if (cycle === 'Năm' && t.status === 'trial' && today() <= PROMO.until) Object.assign(x, { dc: PROMO.dc, dcx: addMo(due(t), 12), promo: 1 }); else if (t.status === 'trial' || cycle !== 'Năm') Object.assign(x, { dc: 0, dcx: '', promo: 0 }); }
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
  const h = { name: txt(b.prop, 80), type: TYPES.includes(b.type) ? b.type : TYPES[0], city: txt(b.city, 60), region: REGIONS.includes(b.region) ? b.region : REGIONS[2], n: Math.floor(Number(b.rooms)), plan: String(b.plan || ''), cycle: CYCLES.includes(b.cycle) ? b.cycle : 'Năm' };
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
  const plan = String(b.plan || t.plan), cycle = CYCLES.includes(b.cycle) ? b.cycle : t.cycle, P = plansOf(doc)[plan], n = roomsOf(doc.data[t.id]);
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
    const x = choose(t, plan, cycle), from = due(t), to = addMo(from, cycle === 'Năm' ? 12 : 1);
    doc.pays = doc.pays.filter(p => !(p.t === t.id && p.st === 'new'));
    const p = { id: id('p'), t: t.id, plan, cycle, rooms: n, amt: amount(doc, x, n), from, to, dc: x.dc || 0, dcx: x.dcx || '', promo: x.promo || 0, ref: 'IS' + Array.from({ length: 7 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join(''), at: Date.now(), by: me.name, st: 'new' };
    if (p.amt <= 0) throw bad('Số tiền không hợp lệ');
    doc.pays = [p, ...doc.pays].slice(0, 1000); return { pay: p };
  }
  throw bad('invalid request');
}
