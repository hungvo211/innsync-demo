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
