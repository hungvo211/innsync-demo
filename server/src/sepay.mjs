// Bank notifications through SePay, set up by each hotel with its own SePay account: SePay posts every incoming transfer
// to /api/sepay/<hotel>, signed with HMAC-SHA256 using a key Innsync generated for that hotel (stored sealed, shown once).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const newKey = () => randomBytes(24).toString('base64url');
export function verify(secret, headers, raw, now = Date.now()) {
  const sig = String(headers['x-sepay-signature'] || ''), ts = Number(headers['x-sepay-timestamp']);
  if (!secret || !sig.startsWith('sha256=') || !Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
  const want = Buffer.from('sha256=' + createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex')), got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
// the booking a transfer pays for: SePay's payment code, else a booking code written in the transfer memo
export function matchBooking(d, tx) {
  const c = norm(tx.code), memo = norm(`${tx.content || ''} ${tx.description || ''}`);
  const L = (d.book || []).filter(b => b.st !== 'x' && norm(b.code).length >= 5 && (norm(b.code) === c || memo.includes(norm(b.code))));
  return L.length === 1 ? L[0] : null;
}
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// records an incoming transfer in the hotel's data; returns the note for staff, or null for a duplicate or an outgoing transfer
export function record(d, tx, now = Date.now()) {
  if (tx.transferType !== 'in' || !(Number(tx.transferAmount) > 0)) return null;
  const id = String(tx.id ?? ''); if (!/^\w{1,40}$/.test(id)) return null;
  d.bt = Array.isArray(d.bt) ? d.bt : []; if (d.bt.some(x => x.id === id)) return null;
  const a = Math.round(Number(tx.transferAmount)), day = /^\d{4}-\d\d-\d\d/.test(tx.transactionDate || '') ? tx.transactionDate.slice(0, 10) : new Date(now + 7 * 36e5).toISOString().slice(0, 10);
  const r = { id, t: now, d: day, tm: txt(tx.transactionDate, 19), a, c: txt(tx.content || tx.description, 200), code: txt(tx.code, 40), ref: txt(tx.referenceCode, 40), gw: txt(tx.gateway, 40), acc: txt(tx.accountNumber, 30).slice(-4), st: 'new' };
  const b = matchBooking(d, tx);
  if (b) {
    b.pay = Array.isArray(b.pay) ? b.pay : [];
    b.pay.push({ id: 'sp' + id, t: now, by: 'SePay', k: b.ph ? 'pay' : 'dep', a, d: day, m: 'Chuyển khoản', n: txt(`SePay${r.ref ? ' · ' + r.ref : ''}`, 80), sp: id });
    Object.assign(r, { st: 'auto', b: b.id });
  }
  d.bt.unshift(r); d.bt = d.bt.slice(0, 3000);
  d.sp = { ...(d.sp || {}), last: now };
  return { k: 'bank', z: a, x: b ? b.code : '', r: 'owner' };
}
// owner's changes to the transfer list: only state, booking and batch of existing lines; lines are never added or removed here
export function cleanBank(old, d, owner) {
  if ('sp' in old) d.sp = old.sp; else delete d.sp;
  if (!owner) { if ('bt' in old) d.bt = old.bt; else delete d.bt; return; }
  const n = new Map((Array.isArray(d.bt) ? d.bt : []).filter(x => x && x.id).map(x => [x.id, x]));
  d.bt = (old.bt || []).map(o => { const x = n.get(o.id); if (!x) return o; const st = ['new', 'auto', 'man', 'po', 'ign'].includes(x.st) ? x.st : o.st; return { ...o, st, b: st === 'auto' || st === 'man' ? txt(x.b, 40) : undefined, po: st === 'po' ? txt(x.po, 40) : undefined }; });
  if (!d.bt.length) delete d.bt;
}
