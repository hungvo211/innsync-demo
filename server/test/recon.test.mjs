// OTA money: commission hidden from roles without Statistics, only the owner records OTA payouts, batches cannot be removed, overdue alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';
import { preHash, wrapHash } from '../src/auth.mjs';
import { otaChecks, otaDue, commission, fct } from '../src/recon.mjs';

const K = 'k'.repeat(40), st = sqliteState(':memory:');
const bk = (id, ch, co, extra = {}) => ({ id, code: 'C' + id, ota: 'OTA' + id, gid: '', guest: 'G' + id, rooms: [{ t: 'r1', u: '101' }], ci: '2026-10-01', co, ch, rp: 'bar', st: 'ok', ph: 'out', total: 1134000, pay: [], svc: [], cost: [], ...extra });
test('OTA money', async t => {
  const U = [['o1', 'chu', 'owner'], ['f1', 'lan', 'front']];
  const users = await Promise.all(U.map(async ([id, un, role]) => ({ id, un, name: un, role, ...(role === 'owner' ? { org: 'o1' } : { t: 't1' }), ph: await wrapHash(preHash(id, 'Mat-khau-1')) })));
  const hotel = { rooms: [{ id: 'r1', name: 'D', base: 1, units: ['101'], total: 1 }], cal: {}, guests: [], rp: [], rs: {}, tax: { svc: 5, vat: 8, vat2: 8, vatFrom: '9999', incl: true },
    ch: { agoda: { allow: true, on: true, col: 'ota', comm: 18, pd: 30 }, booking: { allow: true, on: true, col: 'prop', pd: 30 } },
    book: [bk('b1', 'agoda', '2026-10-01'), bk('b2', 'booking', '2026-10-02', { cm: 170000, cms: 'cx' })], otaw: { on: 1, d: 7 } };
  await st.put(0, JSON.stringify({ tenants: [{ id: 't1', org: 'o1', name: 'KS' }], orgs: [{ id: 'o1', name: 'C' }], users, data: { t1: hotel }, plans: [], inv: [], nd: 1, pv: 2 }));
  const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', webRoot: new URL('../../', import.meta.url).pathname, dataKey: K, pushSend: async () => {} } });
  t.after(() => app.closeAllConnections?.() || app.close()); await new Promise(r => app.listen(0, r)); const base = 'http://127.0.0.1:' + app.address().port;
  const call = (m, p, b, c) => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}) }, body: b && JSON.stringify(b) });
  const login = async un => (await call('POST', '/api/login', { un, pw: 'Mat-khau-1' })).headers.get('set-cookie').split(';')[0];
  const doc1 = async () => JSON.parse((await st.get()).doc);
  const D = (await doc1()).data.t1;
  assert.equal(commission(D, D.book[0]), 180000); assert.equal(otaDue(D, D.book[0]), 954000); assert.equal(commission(D, D.book[1]), 170000);
  assert.deepEqual(fct(D, D.book[0]), { v: 10000, c: 10000 });
  // front desk: no commission, no rates, no batches
  const f = await login('lan'); let s = await (await call('GET', '/api/state', null, f)).json(); const fd = s.doc.data.t1;
  assert.equal(fd.ch.agoda.comm, undefined); assert.equal(fd.ch.agoda.col, 'ota'); assert.equal(fd.book[1].cm, undefined); assert.deepEqual(fd.po, []);
  // front desk cannot record an OTA payout or change the commission; ordinary payments still work
  const nd = structuredClone(s.doc); nd.data.t1.book[0].pay.push({ id: 'p1', t: 1, by: 'lan', k: 'pay', a: 954000, d: '2026-10-20', m: 'OTA thu hộ' }, { id: 'p2', t: 1, by: 'lan', k: 'pay', a: 5000, d: '2026-10-20', m: 'Tiền mặt' });
  nd.data.t1.book[1].cm = 1; nd.data.t1.ch.agoda.comm = 1;
  assert.equal((await call('PUT', '/api/state', { v: s.v, doc: nd }, f)).status, 200);
  let d = (await doc1()).data.t1; assert.deepEqual(d.book[0].pay.map(p => p.id), ['p2']); assert.equal(d.book[1].cm, 170000); assert.equal(d.ch.agoda.comm, 18);
  // owner records a payout batch
  const o = await login('chu'); s = await (await call('GET', '/api/state', null, o)).json(); assert.equal(s.doc.data.t1.ch.agoda.comm, 18);
  const od = structuredClone(s.doc), ob = od.data.t1;
  ob.po = [{ id: 'po001', k: 'in', ch: 'agoda', d: '2026-10-25', a: 950000, ref: 'AG-123', why: 'bank', it: [{ b: 'b1', a: 954000, e: 954000 }], by: 'chu' }];
  ob.book[0].pay.push({ id: 'p3', t: 1, by: 'chu', k: 'pay', a: 954000, d: '2026-10-25', m: 'OTA thu hộ', po: 'po001' });
  ob.ch.booking.comm = 15; ob.ch.booking.fv = 0; ob.otaw = { on: 1, d: 3 };
  assert.equal((await call('PUT', '/api/state', { v: s.v, doc: od }, o)).status, 200);
  d = (await doc1()).data.t1; assert.equal(d.po.length, 1); assert.equal(d.po[0].st, 'ok'); assert.equal(otaDue(d, d.book[0]), 0); assert.equal(d.ch.booking.comm, 15); assert.equal(d.ch.booking.fv, 0); assert.equal(d.otaw.d, 3);
  // a batch cannot be dropped, and its payments come back if removed without reversing
  s = await (await call('GET', '/api/state', null, o)).json(); const od2 = structuredClone(s.doc); od2.data.t1.po = []; od2.data.t1.book[0].pay = od2.data.t1.book[0].pay.filter(p => p.id !== 'p3');
  assert.equal((await call('PUT', '/api/state', { v: s.v, doc: od2 }, o)).status, 200);
  d = (await doc1()).data.t1; assert.equal(d.po.length, 1); assert.ok(d.book[0].pay.some(p => p.id === 'p3'));
  // reversing removes the payments and keeps the batch
  s = await (await call('GET', '/api/state', null, o)).json(); const od3 = structuredClone(s.doc); od3.data.t1.po[0].st = 'rev'; od3.data.t1.book[0].pay = od3.data.t1.book[0].pay.filter(p => p.po !== 'po001');
  assert.equal((await call('PUT', '/api/state', { v: s.v, doc: od3 }, o)).status, 200);
  d = (await doc1()).data.t1; assert.equal(d.po[0].st, 'rev'); assert.ok(!d.book[0].pay.some(p => p.po)); assert.equal(otaDue(d, d.book[0]), 954000);
  // overdue alert once per booking
  const full = await doc1(), E = otaChecks(full, Date.parse('2026-12-01T03:00:00Z')); assert.equal(E.length, 1); assert.equal(E[0][1].x, 'agoda'); assert.equal(E[0][1].n, 1);
  full.data.t1.otan = E[0][1].ids; assert.equal(otaChecks(full, Date.parse('2026-12-01T03:00:00Z')).length, 0);
  assert.equal(otaChecks(full, Date.parse('2026-11-02T03:00:00Z')).length, 0);
});

// OTA amounts by who collects and the channel's setting; prices sent to OTAs are the entered prices
test('OTA amount to booking total by channel setting, prices sent to OTAs as entered', async () => {
  const { fromOta, commission, otaDue, fct } = await import('../src/recon.mjs'), { bill } = await import('../src/tax.mjs'), { ari } = await import('../src/cxsync.mjs');
  const d = { tax: { svc: 5, vat: 8, vat2: 10, vatFrom: '2027-01-01', incl: false, biz: 'co' }, ch: { ag: { col: 'ota', comm: 20 } }, rooms: [{ id: 'r1', base: 1200000, total: 2, units: ['101', '102'] }], rp: [{ id: 'bar', on: true }], book: [] };
  const mk = (r, extra = {}) => ({ id: 'b', ch: 'ag', co: '2027-01-06', st: 'ok', svc: [], pay: [], total: r.total, oa: r.total, tax: r.tax, ra: r.ra, ...extra });
  // Agoda collects, net rate 591.018: the amount is final and with taxes in, even though the hotel enters its own prices before taxes
  let r = fromOta(d, 'ag', 591018, 'ota', 204120, '2027-01-06'), b = mk({ ...r }, { col: 'ota', cm: 204120, cms: 'cx' });
  assert.deepEqual([r.total, r.tax.incl, r.ra.m], [591018, true, 'f']);
  assert.deepEqual([bill(d, b).gross, commission(d, b), otaDue(d, b), fct(d, b).v + fct(d, b).c], [591018, 0, 591018, 0]);
  // channel set to guest price, commission taken off at payout
  d.ch.ag.om = 'g'; r = fromOta(d, 'ag', 1020600, 'ota', 204120, '2027-01-06'); b = mk(r, { col: 'ota', cm: 204120, cms: 'cx' });
  assert.deepEqual([r.ra.m, bill(d, b).gross, commission(d, b), otaDue(d, b)], ['g', 1020600, 204120, 816480]); assert.ok(fct(d, b).v > 0);
  // hotel collects: guest's price with everything in, the hotel pays the commission
  r = fromOta(d, 'ag', 4148000, 'prop', 400000, '2027-01-06'); b = mk(r, { col: 'prop', cm: 400000, cms: 'cx' });
  assert.deepEqual([r.ra.m, bill(d, b).gross, commission(d, b), otaDue(d, b)], ['h', 4148000, 400000, 0]);
  // prices go to OTAs as entered, whatever the hotel's own price basis
  assert.equal(ari(d, '2026-12-31', 3)[0].days[0].rates.bar, 1200000);
});

// price details: an OTA sending only its payout is flagged until the guest's price after promotions is known; VAT is on that price
test('OTA price details: guest price after promotions is the revenue, payout is what the OTA owes', async () => {
  const { fromOta, opMiss, commission, otaDue, fct, cleanMoney } = await import('../src/recon.mjs'), { bill } = await import('../src/tax.mjs');
  const d = { tax: { svc: 0, vat: 8, vat2: 10, vatFrom: '2027-01-01', incl: true, biz: 'co' }, ch: { agoda: { col: 'ota', fw: 1 } }, book: [] };
  const r = fromOta(d, 'agoda', 591018, 'ota', undefined, '2027-01-06', { pr: ['Flash Sale'] });
  const b = { id: 'b1', ch: 'agoda', co: '2027-01-06', st: 'ok', svc: [], pay: [], col: 'ota', total: r.total, oa: r.total, tax: r.tax, ra: r.ra, op: r.op };
  assert.ok(opMiss(b)); assert.deepEqual(b.op, { n: 591018, pr: ['Flash Sale'] }); assert.equal(otaDue(d, b), 591018); assert.equal(commission(d, b), 0);
  // owner fills the Agoda statement: guest paid 1.020.600 after a 437.400 promotion; commission 204.120, other 102.060, taxes 123.402
  const old = { ch: d.ch, book: [JSON.parse(JSON.stringify(b))] }, neu = JSON.parse(JSON.stringify(old));
  Object.assign(neu.book[0], { cm: 204120, cms: 'file', op: { ...b.op, g: 1458000, km: 437400, s: 1020600, ot: 102060, kt: 123402, pr: ['x'] } });
  const out = JSON.parse(JSON.stringify(neu)); cleanMoney(old, out, neu, true); const x = out.book[0];
  assert.deepEqual([x.total, x.op.s, x.op.n, x.op.pr[0], opMiss(x)], [1020600, 1020600, 591018, 'Flash Sale', false]);
  assert.equal(bill(d, x).gross, 1020600); assert.equal(bill(d, x).vat, Math.round(1020600 - 1020600 / 1.10));   // VAT 10% in 2027, on the price after promotions
  assert.deepEqual([commission(d, x), otaDue(d, x), fct(d, x).v + fct(d, x).c], [204120, 591018, 0]);
  // without the payout, what the OTA owes is the guest's price less what it took off
  delete x.op.n; assert.equal(otaDue(d, x), 591018);
  // front desk cannot change the price details
  const fd = JSON.parse(JSON.stringify(out)); fd.book[0].op.s = 1; const o2 = JSON.parse(JSON.stringify(fd)); cleanMoney(out, o2, fd, false); assert.equal(o2.book[0].op.s, 1020600);
});
