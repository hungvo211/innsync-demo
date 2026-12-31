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

// an OTA's amount per channel setting: who collects, taxes included or not, commission taken off or not; prices sent to OTAs are gross
test('OTA amount to booking total by channel setting, and gross prices to OTAs', async () => {
  const { fromOta, reTot, commission, otaDue } = await import('../src/recon.mjs'), { bill, otaPrice } = await import('../src/tax.mjs');
  const d = { tax: { svc: 5, vat: 8, vat2: 10, vatFrom: '2027-01-01', incl: true, biz: 'co' }, ch: { bk: { col: 'ota', comm: 15 } } };
  const mk = (r, extra = {}) => ({ id: 'b', ch: 'bk', co: '2026-12-20', st: 'ok', svc: [], pay: [], col: 'ota', total: r.total, oa: r.total, tax: r.tax, ra: r.ra, ...extra });
  const A = 1e6, near = (a, b) => assert.ok(Math.abs(a - b) <= 1, a + ' vs ' + b);
  // hotel collects: the amount is the guest's price with everything in, whatever the hotel's own price setting
  d.tax.incl = false; let r = fromOta(d, 'bk', A, 'prop', 150000, '2026-12-20'); assert.deepEqual([r.total, r.tax.incl, r.ra.n], [A, true, 0]); d.tax.incl = true;
  // OTA collects, guest price with taxes (default)
  r = fromOta(d, 'bk', A, 'ota', undefined, '2026-12-20'); assert.deepEqual([r.total, r.tax.incl], [A, true]);
  // commission taken off, commission known
  d.ch.bk.rc = 1; r = fromOta(d, 'bk', A, 'ota', 150000, '2026-12-20'); assert.equal(r.total, 1150000);
  const b3 = mk(r, { cm: 150000, cms: 'cx' }); assert.equal(otaDue(d, b3), A); b3.cm = 160000; reTot(d, b3); assert.equal(b3.total, 1160000);
  // commission taken off, only the channel's rate known: guest price solved so that price - commission = amount
  for (const [rt, cb] of [[1, 'n'], [1, 'g'], [0, 'n'], [0, 'g']]) {
    d.ch.bk.rt = rt; d.ch.bk.cb = cb; r = fromOta(d, 'bk', A, 'ota', undefined, '2026-12-20'); const b = mk(r);
    assert.equal(r.tax.incl, !!rt); near((rt ? bill(d, b).gross : b.total) - commission(d, b), A);   // with taxes: guest price - commission; before taxes: the same on prices before taxes near(otaDue(d, b), bill(d, b).gross - commission(d, b));
  }
  // before taxes, nothing taken off: taxes added on top of the amount
  d.ch.bk = { col: 'ota', rt: 0 }; r = fromOta(d, 'bk', A, 'ota', undefined, '2026-12-20'); assert.equal(bill(d, mk(r)).gross, 1134000);
  // prices sent to OTAs
  assert.equal(otaPrice(d, '2026-12-20', A), A); d.tax.incl = false; assert.equal(otaPrice(d, '2026-12-20', A), 1134000); assert.equal(otaPrice(d, '2027-01-02', A), 1155000);
  d.tax.biz = 'hkd'; assert.equal(otaPrice(d, '2026-12-20', A), A);
});
