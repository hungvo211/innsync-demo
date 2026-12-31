// OTA money: commission per booking, what the OTA still owes (it collected from the guest) or what the hotel owes the OTA
// (the hotel collected), foreign contractor tax on commission, payout batches and overdue alerts. Same sums as the app.
import { bill } from './tax.mjs';
const H = 36e5, VN = 7 * H;
export const vnDay = (t = Date.now(), n = 0) => new Date(t + VN + n * 864e5).toISOString().slice(0, 10);
const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const chOf = (d, b) => (d.ch || {})[b.ch] || {};
export const colOf = (d, b) => b.col || chOf(d, b).col || 'prop';
const sold = b => { const tot = +b.total || 0; return b.ch === 'direct' ? 0 : Math.min(tot, b.oa ?? tot); };   // what the OTA sold
// commission: the amount the channel sent or the owner entered; else the owner's provisional rate for the channel
export function commission(d, b) {
  if (b.st === 'x' || b.ch === 'direct' || opMiss(b)) return 0;
  if (Number.isFinite(b.cm)) return Math.max(0, Math.round(b.cm));
  const c = chOf(d, b); if (typeof c.comm !== 'number') return 0;
  return Math.round(sold(b) * cmF(c, bill(d, b), !(b.tax && b.tax.incl === false)) * c.comm / 100);
}
// share of the entered price the commission is counted on: before VAT, or with VAT (prices entered with or without taxes)
export const cmF = (c, B, incl) => c.cb === 'g' ? (incl ? 1 : (1 + B.s) * (1 + B.v)) : B.k;
// tax snapshot a new booking takes (same as the app's tSnap), with the given price basis
export const snap = (d, incl) => { const T = d.tax || {}; return { s: T.biz === 'hkd' ? 0 : T.svc, incl: !!incl, biz: T.biz || 'co', gv: 2 }; };
// the amount an OTA sends for a booking, turned into the booking's room total and tax basis. OTA amounts are always taken with taxes
// and fees in, whatever basis the hotel uses for its own prices.
//   hotel collects: the guest's price with taxes, fees and commission; the hotel pays the commission (and the contractor tax) later
//   OTA collects, per channel (om): 'f' (default) the final amount the hotel gets, the OTA already took commission and its taxes off;
//   'g' the guest's price with taxes and fees, the OTA takes the commission off when it pays out
export function fromOta(d, k, A, col, cm, co, x = {}) {
  const c = (d.ch || {})[k] || {}, m = col === 'ota' ? (c.om === 'g' ? 'g' : 'f') : 'h';
  A = Math.max(0, Math.round(+A || 0));
  const op = { ...(m === 'f' ? { n: A } : { s: A }), ...(x.tx && x.tx.length ? { tx: x.tx } : {}), ...(x.pr && x.pr.length ? { pr: x.pr } : {}) };
  return { total: A, tax: snap(d, true), ra: { a: A, m }, op };
}
// price details of an OTA booking (op): g price before promotions, km promotions, s what the guest paid after promotions with taxes in
// (revenue, VAT, invoice), ot other programmes the channel kept, kt taxes the channel took off, n what the channel pays the hotel.
// A channel sending only its final payout leaves s to the owner (payout file or by hand): until then the booking is flagged.
export const opMiss = b => !!(b && b.ra && b.ra.m === 'f' && !(b.op && b.op.s > 0) && b.st !== 'x');
const OPN = ['g', 'km', 's', 'ot', 'kt', 'n'];
export const otaGross = (d, b) => { if (colOf(d, b) !== 'ota' || b.st === 'x') return 0; const tot = +b.total || 0; return bill(d, b).gross - bill(d, b, tot - sold(b)).gross; };
export const otaIn = b => (b.pay || []).reduce((a, p) => p.m === 'OTA thu hộ' && p.k !== 'fee' ? a + (p.k === 'ref' ? -p.a : p.a) : a, 0);
// what the OTA still owes: its payout when known, else the guest's price less commission, other programmes and taxes it took off
export const otaDue = (d, b) => { if (b.st === 'x' || colOf(d, b) !== 'ota') return 0; const o = b.op || {}; return Math.max(0, (o.n > 0 ? o.n : otaGross(d, b) - commission(d, b) - (o.ot || 0) - (o.kt || 0)) - otaIn(b)); };
export const expected = (d, b) => addDay(b.co, Number.isFinite(chOf(d, b).pd) ? chOf(d, b).pd : 30);
// foreign contractor tax the hotel declares for the OTA on the commission (rates per channel; net = commission excludes the tax)
export function fct(d, b, C = commission(d, b)) {
  const c = chOf(d, b), v = (Number.isFinite(c.fv) ? c.fv : 5) / 100, ci = (Number.isFinite(c.fc) ? c.fc : 5) / 100;
  if (!C || c.fw === 1) return { v: 0, c: 0 };   // fw: the channel takes the contractor tax off itself (e.g. Agoda's tax on commission)
  // stays before 12/03/2026 use the old TT103 base; from then TT20/2026: VAT and CIT on the same base, net grossed up by both rates together
  const old = String(b.co || '') < '2026-03-12';
  if (c.fn === 0) { const vat = Math.round(C * v); return { v: vat, c: Math.round((old ? C - vat : C) * ci) }; }
  if (!old) { const g = C / (1 - v - ci); return { v: Math.round(g * v), c: Math.round(g * ci) }; }
  const cb = C / (1 - ci); return { v: Math.round(cb / (1 - v) * v), c: Math.round(cb * ci) };
}
// owner's channel settings, checked when saved; everybody else keeps what is stored
const num = (v, lo, hi) => { if (v === null || v === '' || v === undefined) return undefined; const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 100) / 100 : undefined; };
export function cleanMoney(old, d, neu, owner) {
  const och = old.ch || {}, nch = (neu && neu.ch) || {};
  for (const [k, r] of Object.entries(d.ch || {})) {
    const o = och[k] || {}, n = nch[k] || {};
    for (const f of ['col', 'comm', 'cb', 'pd', 'fv', 'fc', 'fn', 'om', 'fw']) { if (f in o) r[f] = o[f]; else delete r[f]; }
    if (!owner) continue;
    if (n.col === 'ota' || n.col === 'prop') r.col = n.col;
    if ('comm' in n) { const cm = num(n.comm, 0, 50); if (cm === undefined) delete r.comm; else r.comm = cm; }
    if (n.cb === 'g' || n.cb === 'n') r.cb = n.cb;
    const pd = num(n.pd, 0, 180); if (pd !== undefined) r.pd = Math.round(pd);
    for (const f of ['fv', 'fc']) { const x = num(n[f], 0, 20); if (x !== undefined) r[f] = x; }
    if (n.fn === 0 || n.fn === 1) r.fn = n.fn;
    if (n.om === 'f' || n.om === 'g') r.om = n.om;
    if (n.fw === 0 || n.fw === 1) r.fw = n.fw;
  }
  const ob = new Map((old.book || []).map(b => [b.id, b]));
  d.book = (d.book || []).map(b => {
    const o = ob.get(b.id) || {}, r = { ...b };
    if (!owner) {                                                     // commission and OTA money only change with the owner
      for (const f of ['cm', 'cms']) { if (f in o) r[f] = o[f]; else delete r[f]; }
      const lock = p => p && (p.m === 'OTA thu hộ' || p.po || p.sp);
      const kept = (o.pay || []).filter(lock), ids = new Set(kept.map(p => p.id));
      r.pay = [...(Array.isArray(b.pay) ? b.pay : []).filter(p => !lock(p) && !ids.has(p.id)), ...kept];
    } else if ('cm' in r) {
      const n = num(r.cm, 0, 1e11); if (n === undefined) { delete r.cm; delete r.cms; } else { r.cm = Math.round(n); r.cms = ['cx', 'file', 'man'].includes(r.cms) ? r.cms : 'man'; }
    }
    if (o.ra) r.ra = o.ra;   // the OTA's amount is kept as it came
    if (!owner) { if (o.op) r.op = o.op; else delete r.op; }
    else if (r.op) {                                                  // owner: numbers checked; the guest's price is the booking's revenue
      const p = {}, q = r.op;
      for (const f of OPN) { const v = num(q[f], 0, 1e11); if (v !== undefined) p[f] = Math.round(v); }
      for (const f of ['tx', 'pr']) if (o.op && o.op[f]) p[f] = o.op[f];
      if (typeof q.kn === 'string') p.kn = q.kn.slice(0, 200);
      r.op = p; if (p.s > 0 && r.ra && (!o.op || o.op.s !== p.s)) { r.total = p.s; r.oa = p.s; }
    }
    if (owner && o.pay) {                                              // reconciled amounts leave only by reversing the batch or unmatching the transfer
      const ids = new Set((r.pay || []).map(p => p.id)), bt = new Map((d.bt || []).map(x => [x.id, x]));
      for (const p of o.pay) if (!ids.has(p.id) && ((p.po && !((d.po || []).some(x => x.id === p.po && x.st === 'rev'))) || (p.sp && bt.has(p.sp) && bt.get(p.sp).b === b.id))) r.pay = [...(r.pay || []), p];
    }
    return r;
  });
  if (!owner) { for (const k of ['po', 'otaw', 'otan']) { if (k in old) d[k] = old[k]; else delete d[k]; } return; }
  // payout batches: append or reverse, never edited or removed
  const was = new Map((old.po || []).map(x => [x.id, x])), out = [];
  for (const x of Array.isArray(d.po) ? d.po.slice(0, 3000) : []) {
    const o = was.get(x && x.id);
    if (o) { out.push(o.st !== 'rev' && x.st === 'rev' ? { ...o, st: 'rev', rt: Date.now() } : o); was.delete(o.id); continue; }
    if (!x || !/^[\w-]{4,40}$/.test(x.id) || !(x.k === 'in' || x.k === 'out') || !/^\d{4}-\d\d-\d\d$/.test(x.d) || !Number.isFinite(+x.a)) continue;
    const it = (Array.isArray(x.it) ? x.it : []).slice(0, 500).filter(i => i && /^[\w-]{1,40}$/.test(i.b) && Number.isFinite(+i.a)).map(i => ({ b: i.b, a: Math.round(+i.a), ...(Number.isFinite(+i.e) ? { e: Math.round(+i.e) } : {}) }));
    out.push({ id: x.id, k: x.k, ch: String(x.ch || '').slice(0, 20), d: x.d, a: Math.round(+x.a), ref: String(x.ref || '').slice(0, 80), n: String(x.n || '').slice(0, 300), why: String(x.why || '').slice(0, 40), it, t: Date.now(), by: String(x.by || '').slice(0, 80), st: 'ok' });
  }
  for (const o of was.values()) out.push(o);                          // a batch cannot be deleted
  d.po = out.sort((a, b) => b.t - a.t);
  if (d.otaw !== undefined) { const w = d.otaw || {}; d.otaw = { on: w.on ? 1 : 0, d: Math.round(num(w.d, 0, 120) ?? 7) }; }
  if ('otan' in old) d.otan = old.otan; else delete d.otan;
}
// commission the hotel already paid to the OTA for a booking (hotel collected the guest's money)
export const comPaid = (d, b) => (d.po || []).filter(x => x.k === 'out' && x.st !== 'rev').reduce((a, x) => a + x.it.filter(i => i.b === b.id).reduce((s, i) => s + i.a, 0), 0);
// payouts overdue by more than the owner's number of days: one note per channel when new bookings become overdue
export function otaChecks(doc, now = Date.now()) {
  const E = [], today = vnDay(now);
  for (const t of doc.tenants || []) {
    const d = doc.data[t.id]; if (!d || !d.otaw || !d.otaw.on) continue;
    const seen = new Set(d.otan || []), by = {};
    for (const b of d.book || []) {
      if (b.st === 'x' || b.ph !== 'out' || seen.has(b.id)) continue;
      const u = otaDue(d, b); if (u <= 0 || addDay(expected(d, b), d.otaw.d) >= today) continue;
      (by[b.ch] = by[b.ch] || { n: 0, a: 0, ids: [] }); by[b.ch].n++; by[b.ch].a += u; by[b.ch].ids.push(b.id);
    }
    for (const [ch, x] of Object.entries(by)) E.push([t.id, { k: 'otal', x: ch, n: x.n, z: x.a, ids: x.ids }]);
  }
  return E;
}
