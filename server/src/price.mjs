// Room price, the same sums as in src/app.html (cell, rpPrice, rrev, hrT). The server uses them to judge price changes by the front desk.
const day = k => Date.parse(k + 'T00:00:00Z'), plus = (k, n) => new Date(day(k) + n * 864e5).toISOString().slice(0, 10), k1 = v => Math.round(v / 1000) * 1000;
export const nights = (a, b) => Math.round((day(b) - day(a)) / 864e5);
function rate(d, r, k, rp) {
  const c = (d.cal || {})[r.id + '|' + k] || {}, g = new Date(day(k)).getUTCDay(), bar = c.rate ?? k1(r.base * (d.we && d.we.on && d.we.d.includes(g) ? 1 + d.we.p / 100 : 1)), p = (d.rp || []).find(x => x.id === (rp || 'bar'));
  return !p || (!p.adj && !p.add) ? bar : Math.max(0, k1(bar * (1 + (p.adj || 0) / 100)) + (p.add || 0));
}
// each room by its own dates (x.ci, x.co) and plan (x.rp) when it has them; prices typed for a room (x.p, x.ov) are not list prices
function stay(d, b, ch, co) {
  const L = (d.los || []), off = n => ch !== 'direct' ? 0 : L.reduce((a, x) => x[0] > 0 && n >= x[0] && x[1] > a ? x[1] : a, 0);
  return b.rooms.reduce((a, x) => {
    const r = d.rooms.find(q => q.id === x.t); if (!r) return a;
    const ci = x.ci || b.ci, n = Math.min(nights(ci, x.co || co), 1000), los = off(n); let s = 0;
    for (let i = 0; i < n; i++) s += rate(d, r, plus(ci, i), x.rp || b.rp); return a + (los ? k1(s * (1 - los / 100)) : s);
  }, 0);
}
export function price(d, b) {
  if (!b.hr) return stay(d, b, b.ch || 'direct', b.co);
  const h = b.hr, m = ((h.o || Date.now()) - h.i) / 6e4, extra = Math.max(0, Math.ceil((m - h.g) / 60 - h.b));
  return Math.min(h.p[0] + extra * h.p[1], stay(d, b, 'x', b.co > b.ci ? b.co : plus(b.ci, 1)));
}
