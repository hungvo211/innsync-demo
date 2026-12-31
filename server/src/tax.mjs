// Bill of a booking, same sums as the app (src/app.html bill()). Two kinds of hotel:
//   co  (company, VAT by the credit method): VAT and service charge per tax group, rates by check-out date;
//   hkd (household business): no VAT and no service charge on the bill; tax is on turnover, estimated in Statistics.
// Bookings made before tax groups (no tax.gv) keep the single rate they were made with.
export const GROUPS = ['room', 'fb', 'goods', 'alc', 'svc', 'pass'];
export const GDEF = { room: { sc: 1 }, fb: { sc: 1 }, goods: { sc: 0 }, alc: { sc: 0, v: 10 }, svc: { sc: 1 }, pass: { sc: 0, v: 0 } };
export const HKD = { t: 1e9, r: { room: [5, 2], fb: [3, 1.5], goods: [1, 0.5], alc: [1, 0.5], svc: [5, 2], pass: [0, 0] } };
export function lineGroup(d, l) {
  if (l.tg && GDEF[l.tg]) return l.tg;
  if (l.x) return 'room';                                              // early check-in / late check-out surcharge
  const c = (d.cat || []).find(x => x.n === l.n); if (c && GDEF[c.tg]) return c.tg;
  return l.mb ? 'goods' : 'svc';
}
// price sent to OTAs for one night: always what the guest pays. Prices entered without taxes get the room's service charge and VAT added.
export function otaPrice(d, k, v) {
  const T = d.tax || {}; if (T.incl !== false || T.biz === 'hkd' || !(v > 0)) return v;
  const G = { ...GDEF.room, ...((T.g || {}).room || {}) }, V = G.v != null ? G.v : ((k >= (T.vatFrom || '9999') ? T.vat2 : T.vat) || 0), S = G.sc ? (T.svc || 0) : 0;
  return Math.round(v * (1 + S / 100) * (1 + V / 100));
}
export function bill(d, b, room = +b.total || 0) {
  const T = d.tax || { svc: 0, vat: 0, vat2: 0, vatFrom: '9999' }, q = b.tax || { s: T.svc, incl: T.incl };
  const V = ((b.co >= T.vatFrom ? T.vat2 : T.vat) || 0) / 100, S = (q.s || 0) / 100, hkd = !!q.gv && (q.biz || T.biz) === 'hkd';
  const L = [{ g: 'room', a: room }, ...(b.svc || []).map(l => ({ g: lineGroup(d, l), a: (+l.p || 0) * (+l.q || 0) }))];
  const rate = g => { if (!q.gv) return [S, V]; if (hkd || g === 'pass') return [0, 0]; const G = { ...GDEF[g], ...((T.g || {})[g] || {}) }; return [G.sc ? S : 0, G.v != null ? G.v / 100 : V]; };
  const K = {}, by = {};
  for (const x of L) { const [s, v] = rate(x.g), key = q.gv ? `${s}|${v}|${x.g === 'pass' ? 1 : 0}` : 'one'; (K[key] = K[key] || { s, v, p: x.g === 'pass' && !!q.gv, a: 0 }).a += x.a; }
  let base = 0, sc = 0, vat = 0, pass = 0;   // prices with tax included: the guest pays exactly the entered amount, VAT takes the rounding
  for (const k of Object.values(K)) { const f = q.incl ? 1 / ((1 + k.s) * (1 + k.v)) : 1, e = Math.round(k.a * f), c = Math.round(e * k.s), t = q.incl && q.gv ? Math.round(k.a) - e - c : Math.round((e + c) * k.v); if (k.p) pass += e; else { base += e; sc += c; vat += t; } }
  const [rs, rv] = rate('room'), kr = q.incl ? 1 / ((1 + rs) * (1 + rv)) : 1;
  for (const x of L) { const [s, v] = rate(x.g), f = q.incl ? 1 / ((1 + s) * (1 + v)) : 1; by[x.g] = (by[x.g] || 0) + x.a * f * (1 + s); }   // turnover per group, before VAT
  return { base, sc, vat, pass, gross: base + sc + vat + pass, room: Math.round(room * kr), s: rs, v: rv, k: kr, by, hkd };
}
