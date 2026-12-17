import test from 'node:test';
import assert from 'node:assert/strict';
import { sqliteState, pgState } from '../src/state.mjs';
import { histApi } from '../src/hist.mjs';
import { mergeFrom, RDEF, viewFor } from '../src/auth.mjs';

const doc = { tenants: [{ id: 't1', org: 'o1' }, { id: 't2', org: 'o2' }], users: [], data: { t1: { rooms: [], book: [], cal: {} }, t2: { rooms: [], book: [], cal: {} } } };
const as = (role, o) => ({ id: 'x' + role, un: role, name: role, role, t: 't1', org: role === 'owner' ? o || 'o1' : null }), own = as('owner');
const B = (n, p, ci, co, a, x = {}) => ({ k: 'b', n, p, ci, co, a, u: '101', ...x });

const run = open => async () => {
  const st = await open(); if (!st) return;
  const call = (u, b) => histApi(st.hist, u, doc, { t: 't1', ...b }), no = p => assert.rejects(p, e => e.status === 403);
  await st.hist.purge('t1');
  const rows = [B('Nguyễn Đức An', '+84 901 000 001', '2025-03-01', '2025-03-03', 2e6), B('Nguyễn Đức An', '0901000001', '2025-05-01', '2025-05-02', 1e6, { idn: '012345678901', note: 'di ung' }), B('Tran B', '', '2025-03-04', '2025-03-05', 9, { x: 1 }), { k: 'g', n: 'Le 50%', e: 'LE@x.vn' }];
  assert.deepEqual(await call(own, { op: 'add', im: 'i1', rows }), { added: 4 });
  assert.deepEqual(await call(own, { op: 'add', im: 'i2', rows }), { added: 0 });                                  // same file again
  let r = (await call(as('front'), { op: 'find', q: 'duc an' })).rows; assert.equal(r.length, 2); assert.equal(r[0].ci, '2025-05-01'); assert.equal(r[0].amt, 1e6); assert.ok(!/012345678901|di ung/.test(JSON.stringify(r)));
  assert.equal((await call(own, { op: 'find', q: '0901 000 001' })).rows.length, 2); assert.equal((await call(own, { op: 'find', q: '50%' })).rows.length, 1); assert.equal((await call(own, { op: 'find', q: '%%' })).rows.length, 0);
  assert.equal((await call(as('front'), { op: 'of', n: 'nguyen duc an', p: '0901000001' })).rows.length, 2); assert.equal((await call(as('front'), { op: 'of', n: 'Nguoi khac', p: '0901000001' })).rows.length, 0); assert.equal((await call(own, { op: 'of', n: 'Tran B' })).rows.length, 0);
  assert.deepEqual((await call(own, { op: 'months' })).rows, [{ m: '2025-05', n: 1, ng: 1, amt: 1e6 }, { m: '2025-03', n: 1, ng: 2, amt: 2e6 }]);
  for (const [u, op] of [['front', 'add'], ['front', 'undo'], ['front', 'forget'], ['front', 'months'], ['hk', 'find'], ['viewer', 'find'], ['admin', 'find']]) await no(call(as(u), { op, im: 'i1', rows: [], q: 'an', n: 'an' }));
  await no(call(as('owner', 'o2'), { op: 'find', q: 'duc an' })); await no(histApi(st.hist, own, doc, { t: 't2', op: 'find', q: 'duc an' }));
  await assert.rejects(call(own, { op: 'add', im: 'i1', rows: [B('A', '', '2025-03-05', '2025-03-01', 1)] }));
  assert.equal((await call(own, { op: 'forget', n: 'Nguyễn Đức An', p: '0901000001' })).changed, 2); assert.equal((await call(own, { op: 'find', q: '0901000001' })).rows.length, 0); assert.equal((await call(own, { op: 'months' })).rows.length, 2);
  assert.equal((await call(own, { op: 'forget', n: 'Tran B' })).changed, 1);
  assert.deepEqual(await call(own, { op: 'undo', im: 'i1' }), { removed: 4 }); await st.close();
};
test('old data: own table, no duplicates, no papers or notes, rights per role, undo and erase', run(async () => sqliteState(':memory:')));
test('old data on PostgreSQL', { skip: !process.env.TEST_PG }, run(() => pgState(process.env.TEST_PG)));

test('bookings brought over: no notifications, old payments stay out of shifts, only the owner can mark them', async () => {
  const day = new Date().toISOString().slice(0, 10), bk = (id, x) => ({ id, code: 'BK' + id, guest: 'Khach', ci: day, co: '2030-01-01', ch: 'direct', st: 'ok', ph: 'in', total: 1000, pm: true, rooms: [{ t: 'r1', u: '101' }], svc: [], cost: [], pay: [{ id: 'p' + id, k: 'dep', a: 500, d: day, m: 'x', im: 1, t: 5 }], ...x });
  let D = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], inv: [], users: [], data: { t1: { rooms: [{ id: 'r1', units: ['101'], base: 1000 }], book: [], cal: {}, guests: [], rs: {}, rp: [] } } };
  const act = async (u, f) => { const n = structuredClone(viewFor(u, D)); f(n.data.t1); D = await mergeFrom(u, D, n); return D.data.t1; };
  let d = await act(own, x => { x.book.push(bk('1', { im: 'i1', imc: 'OLD-1' })); }); assert.equal(d.ev.length, 0); assert.deepEqual([d.book[0].im, d.book[0].imc, d.book[0].pay[0].im, d.book[0].pay[0].t], ['i1', 'OLD-1', 1, undefined]);
  d = await act(as('front'), x => { x.book.push(bk('2', { im: 'i1' })); delete x.book[0].im; delete x.book[0].pay[0].im; x.book[0].pay.push({ id: 'n1', k: 'pay', a: 1, d: day, m: 'x', im: 1 }); });
  assert.equal(d.ev.filter(e => e.k === 'new').length, 1); const [a, b] = d.book; assert.equal(a.im, 'i1'); assert.equal(a.pay[0].im, 1); assert.ok(!a.pay[1].im && a.pay[1].t); assert.ok(!b.im && !b.pay[0].im && b.pay[0].t);
  assert.ok(RDEF.front);
});

test('old data is only served to signed-in people', async () => {
  const { createApp } = await import('../src/app.mjs'), st = sqliteState(':memory:'); await st.put(0, JSON.stringify({ ...doc, nd: 1 }));
  const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', webRoot: '.', dataKey: 'k'.repeat(40) } }); await new Promise(r => app.listen(0, r));
  const r = await fetch(`http://127.0.0.1:${app.address().port}/api/hist`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: 't1', op: 'find', q: 'an' }) });
  assert.equal(r.status, 401); app.close(); await st.close();
});
