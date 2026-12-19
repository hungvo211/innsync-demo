// Shifts, time clock and handover for front desk and housekeeping accounts (data[hotel]: att settings, ros roster written by the owner;
// tc clock records and ho handovers written only here). Presence is proven by a code shown on the hotel's own clock screen (kiosk).
import { createHmac, randomBytes } from 'node:crypto';

const H = 36e5, VN = 7 * H, ID = /^[\w-]{1,40}$/, HM = /^([01]\d|2[0-3]):[0-5]\d$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
const bad = (m, s = 400) => Object.assign(new Error(m), { status: s });
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const vnDay = (t, n = 0) => new Date(t + VN + n * 864e5).toISOString().slice(0, 10);
const mins = s => +s.slice(0, 2) * 60 + +s.slice(3);
// who is bound to shifts: front desk without manager rights, and housekeeping (me is the resolved account)
export const shiftRole = me => (me.role === 'front' && !me.boss) || me.role === 'hk';
export const attOn = (doc, t) => !!(((doc.data[t] || {}).att || {}).on);
export const DEF = { on: 0, pre: 15, post: 60, sh: [{ id: 'sa', n: 'Ca sáng', s: '06:00', e: '14:00' }, { id: 'ch', n: 'Ca chiều', s: '14:00', e: '22:00' }, { id: 'de', n: 'Ca đêm', s: '22:00', e: '06:00' }] };
const att = d => ({ ...DEF, ...(d.att || {}) });
// the shift that covers time t (from pre minutes before the start to post minutes after the end), or null
export function shiftAt(d, uid, t) {
  const a = att(d);
  for (const k of [-1, 0]) {
    const day = vnDay(t, k), id = ((d.ros || {})[day] || {})[uid], sh = a.sh.find(x => x.id === id); if (!sh) continue;
    const s = Date.parse(day + 'T00:00:00Z') - VN + mins(sh.s) * 6e4, len = ((mins(sh.e) - mins(sh.s) + 1440) % 1440 || 1440) * 6e4, e = s + len;
    if (t >= s - a.pre * 6e4 && t <= e + a.post * 6e4) return { day, id, n: sh.n, s, e, z: e + a.post * 6e4 };
  }
  return null;
}
export function nextShift(d, uid, t) {
  const a = att(d);
  for (let k = 0; k < 14; k++) { const day = vnDay(t, k), sh = a.sh.find(x => x.id === ((d.ros || {})[day] || {})[uid]); if (!sh) continue; const s = Date.parse(day + 'T00:00:00Z') - VN + mins(sh.s) * 6e4; if (s - a.pre * 6e4 > t) return { day, n: sh.n, s }; }
  return null;
}
export const openRec = (d, uid, w) => (d.tc || []).find(r => r.u === uid && r.d === w.day && r.sh === w.id);
// owner's settings and roster, checked when saved
export function cleanAtt(old, d, owner) {
  if (!owner) { for (const k of ['att', 'ros']) { if (k in old) d[k] = old[k]; else delete d[k]; } }
  else {
    if (d.att !== undefined) {
      const a = d.att || {}, sh = Array.isArray(a.sh) ? a.sh.slice(0, 12) : DEF.sh, k = Array.isArray((old.att || {}).k) ? old.att.k : [];
      if (!sh.every(x => x && ID.test(String(x.id)) && HM.test(x.s) && HM.test(x.e) && txt(x.n, 30))) throw bad('Ca làm việc không hợp lệ');
      const r = (v, lo, hi, def) => { const n = Math.round(Number(v)); return n >= lo && n <= hi ? n : def; };
      d.att = { on: a.on ? 1 : 0, pre: r(a.pre, 0, 120, 15), post: r(a.post, 0, 240, 60), sh: sh.map(x => ({ id: String(x.id).slice(0, 24), n: txt(x.n, 30), s: x.s, e: x.e })), k };
    }
    if (d.ros !== undefined) {
      const R = {}, days = Object.keys(d.ros || {}).filter(x => DAY.test(x)).sort().slice(-400);
      for (const day of days) { const o = d.ros[day] || {}, m = {}; for (const [u, s] of Object.entries(o).slice(0, 200)) if (ID.test(u) && typeof s === 'string' && s.length <= 24) m[u] = s; if (Object.keys(m).length) R[day] = m; }
      d.ros = R;
    }
  }
  for (const k of ['tc', 'ho']) { if (k in old) d[k] = old[k]; else delete d[k]; }
}
export function makeClock(secret) {
  const key = createHmac('sha256', String(secret || randomBytes(16))).update('innsync-clock-v1').digest();
  const code = (t, w) => String(parseInt(createHmac('sha256', key).update(`${t}|${w}`).digest('hex').slice(0, 10), 16) % 1e6).padStart(6, '0');
  const ksig = (t, k) => createHmac('sha256', key).update(`kiosk|${t}|${k}`).digest('base64url');
  const win = now => Math.floor(now / 30000);
  return {
    // current code of a hotel: changes every 30 seconds
    now(t, now = Date.now()) { const w = win(now); return { c: code(t, w), until: (w + 1) * 30000 }; },
    ok(t, c, now = Date.now()) { const w = win(now); return [w, w - 1].some(x => code(t, x) === String(c || '').replace(/\D/g, '')); },
    kioskCookie(t, k) { return `__Host-isyk=${t}.${k}.${ksig(t, k)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${400 * 86400}`; },
    kiosk(req, doc) {
      const m = String(req.headers.cookie || '').match(/(?:^|;\s*)__Host-isyk=([\w-]+)\.([\w-]+)\.([\w-]+)/); if (!m || ksig(m[1], m[2]) !== m[3]) return null;
      const d = doc.data[m[1]]; return d && ((d.att || {}).k || []).some(x => x.id === m[2]) ? m[1] : null;
    },
  };
}
// in, out, handover. Returns { status, body } after changing doc (caller saves).
export function clockOp(doc, me, b, clock, t) {
  const d = doc.data[me.t]; if (!d || !attOn(doc, me.t) || !shiftRole(me)) throw bad('Khách sạn chưa bật chấm công', 403);
  const now = Date.now(), w = shiftAt(d, me.id, now); if (!w) throw bad('Bạn đang ngoài giờ ca', 403);
  d.tc = Array.isArray(d.tc) ? d.tc : []; d.ho = Array.isArray(d.ho) ? d.ho : [];
  const rec = openRec(d, me.id, w), id = () => randomBytes(6).toString('hex'), ev = (k, x) => { d.ev = [{ id: id(), t: Date.now(), u: me.id, by: me.name, r: me.role, k, ...x }, ...(d.ev || [])].slice(0, 200); };
  const desk = me.role === 'front', peers = doc.users.filter(u => u.id !== me.id && u.t === me.t && u.status !== 'locked');
  const onNow = u => (d.tc || []).some(r => r.u === u.id && r.in && !r.out && now - r.in < 20 * H);
  if (b.op === 'in') {
    if (rec && rec.in) return { already: true };
    if (!clock.ok(me.t, b.code, now)) throw bad('Mã không đúng hoặc đã hết hạn. Hãy quét mã mới trên màn hình chấm công');
    d.tc.unshift({ id: id(), u: me.id, n: me.name, d: w.day, sh: w.id, shn: w.n, ps: w.s, pe: w.e, in: now, late: Math.max(0, Math.round((now - w.s) / 6e4)) });
    d.tc = d.tc.slice(0, 5000); ev('cin', { x: w.n, z: d.tc[0].late }); return { ok: true };
  }
  if (!rec || rec.out) throw bad('Bạn chưa chấm công vào ca này', 409);
  if (b.op === 'ho') {                                                   // handing over to a colleague who is at work now
    const to = peers.find(u => u.id === b.to); if (!to || !onNow(to)) throw bad('Người nhận phải đang trong ca và đã chấm công');
    if (d.ho.some(h => h.from === me.id && h.st === 'sent')) throw bad('Bạn đang có một lần giao ca chờ nhận', 409);
    const cnt = desk ? Math.round(Number(b.cnt)) : null; if (desk && !(cnt >= 0 && cnt <= 1e10)) throw bad('Đếm và nhập số tiền mặt bàn giao');
    const sh = (d.shift || []).find(x => !x.c);
    d.ho.unshift({ id: id(), from: me.id, fn: me.name, to: to.id, tn: to.name, t: now, st: 'sent', n: txt(b.note, 500), ...(desk ? { cnt, exp: Math.round(Number(b.exp)) || 0, cs: sh ? sh.id : null } : {}) });
    d.ho = d.ho.slice(0, 2000); ev('ho', { to: to.id }); return { ok: true };
  }
  if (b.op === 'take' || b.op === 'back') {                              // the receiver accepts, or the sender cancels
    const h = d.ho.find(x => x.id === b.id && x.st === 'sent'); if (!h) throw bad('Không tìm thấy lần giao ca này', 404);
    if (b.op === 'back') { if (h.from !== me.id) throw bad('Bạn không có quyền', 403); h.st = 'back'; h.at = now; return { ok: true }; }
    if (h.to !== me.id) throw bad('Lần giao ca này không gửi cho bạn', 403);
    const cnt = h.cnt != null ? Math.round(Number(b.cnt)) : null; if (h.cnt != null && !(cnt >= 0 && cnt <= 1e10)) throw bad('Đếm và nhập số tiền mặt bạn nhận');
    Object.assign(h, { st: 'ok', at: now, rn: txt(b.note, 300), ...(h.cnt != null ? { rcnt: cnt, diff: cnt - h.cnt } : {}) });
    if (h.cnt != null) {                                                 // the cash shift moves from one person to the next
      const sh = (d.shift = Array.isArray(d.shift) ? d.shift : []).find(x => !x.c);
      if (sh) Object.assign(sh, { c: now, cb: h.fn, exp: h.exp, cnt: h.cnt, n: txt(`Giao ca cho ${h.tn}`, 200) });
      d.shift.unshift({ id: id(), o: now, by: me.name, ob: cnt });
    }
    ev('hok', { by: `${h.fn} → ${h.tn}`, z: h.diff || 0 }); return { ok: true };
  }
  if (b.op === 'out') {
    if (!clock.ok(me.t, b.code, now)) throw bad('Mã không đúng hoặc đã hết hạn. Hãy quét mã mới trên màn hình chấm công');
    if (d.ho.some(h => h.from === me.id && h.st === 'sent')) throw bad('Lần giao ca của bạn chưa được nhận', 409);
    const handed = d.ho.some(h => h.from === me.id && h.st === 'ok' && h.t >= rec.in);
    if (!handed && peers.some(u => u.role === me.role && onNow(u))) throw bad('Hãy giao ca cho đồng nghiệp đang trực trước khi ra ca', 409);
    Object.assign(rec, { out: now, early: Math.max(0, Math.round((w.e - now) / 6e4)) }); ev(rec.early > 15 ? 'early' : 'cout', { x: w.n, z: rec.early }); return { ok: true, bye: true };
  }
  throw bad('unknown op');
}
// what the app shows to an account bound to shifts
export function clockView(doc, me) {
  const d = doc.data[me.t] || {}, now = Date.now(), w = shiftAt(d, me.id, now), rec = w && openRec(d, me.id, w);
  return { w: w && { day: w.day, n: w.n, s: w.s, e: w.e, z: w.z }, in: rec ? rec.in : null, out: rec ? rec.out || null : null, next: w ? null : nextShift(d, me.id, now) };
}
// late arrivals and forgotten clock-outs, for the owner's feed (called once a minute)
export function lateChecks(doc, now = Date.now()) {
  const E = [];
  for (const t of doc.tenants || []) {
    const d = doc.data[t.id]; if (!d || !((d.att || {}).on)) continue;
    const a = att(d), seen = new Set((d.ev || []).filter(e => e.k === 'late' || e.k === 'noout').map(e => e.x)), add = (k, x, u, n) => { if (!seen.has(x)) { E.push([t.id, { k, x, u, by: n }]); seen.add(x); } };
    for (const day of [vnDay(now, -1), vnDay(now)]) for (const [uid, sid] of Object.entries((d.ros || {})[day] || {})) {
      const sh = a.sh.find(x => x.id === sid), u = doc.users.find(x => x.id === uid); if (!sh || !u) continue;
      const s = Date.parse(day + 'T00:00:00Z') - VN + mins(sh.s) * 6e4, e = s + (((mins(sh.e) - mins(sh.s) + 1440) % 1440 || 1440) * 6e4), r = (d.tc || []).find(x => x.u === uid && x.d === day && x.sh === sid);
      if (!r && now > s + 15 * 6e4 && now < e) add('late', `${uid}|${day}|${sid}`, uid, u.name);
      if (r && !r.out && now > e + a.post * 6e4) add('noout', `${uid}|${day}|${sid}|o`, uid, u.name);
    }
  }
  return E;
}
