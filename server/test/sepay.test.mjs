// SePay: owner creates the hotel's key; signed incoming transfers are recorded once and matched by booking code; nobody else sees the key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';
import { preHash, wrapHash } from '../src/auth.mjs';

const K = 'k'.repeat(40), st = sqliteState(':memory:');
test('SePay webhook', async t => {
  const U = [['o1', 'chu', 'owner'], ['f1', 'lan', 'front']];
  const users = await Promise.all(U.map(async ([id, un, role]) => ({ id, un, name: un, role, ...(role === 'owner' ? { org: 'o1' } : { t: 't1' }), ph: await wrapHash(preHash(id, 'Mat-khau-1')) })));
  const bk = { id: 'b1', code: 'BK00012', ota: '', gid: '', guest: 'An', rooms: [{ t: 'r1', u: '101' }], ci: '2026-12-25', co: '2026-12-27', ch: 'direct', rp: 'bar', st: 'ok', ph: '', total: 2000000, pay: [], svc: [], cost: [] };
  await st.put(0, JSON.stringify({ tenants: [{ id: 't1', org: 'o1', name: 'KS' }], orgs: [{ id: 'o1', name: 'C' }], users, data: { t1: { rooms: [{ id: 'r1', name: 'D', base: 1, units: ['101'], total: 1 }], cal: {}, guests: [], rp: [], rs: {}, ch: {}, book: [bk] } }, plans: [], inv: [], nd: 1, pv: 2 }));
  const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', webRoot: new URL('../../', import.meta.url).pathname, dataKey: K, pushSend: async () => {} } });
  t.after(() => app.closeAllConnections?.() || app.close()); await new Promise(r => app.listen(0, r)); const base = 'http://127.0.0.1:' + app.address().port;
  const call = (m, p, b, c, h = {}) => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}), ...h }, body: typeof b === 'string' ? b : b && JSON.stringify(b) });
  const login = async un => (await call('POST', '/api/login', { un, pw: 'Mat-khau-1' })).headers.get('set-cookie').split(';')[0];
  const doc1 = async () => JSON.parse((await st.get()).doc);
  const o = await login('chu'), f = await login('lan');
  assert.equal((await call('POST', '/api/sepay', { op: 'key', t: 't1' }, f)).status, 403);
  const kr = await (await call('POST', '/api/sepay', { op: 'key', t: 't1' }, o)).json(); assert.ok(kr.key.length >= 30); assert.match(kr.url, /\/api\/sepay\/t1$/);
  assert.ok(!JSON.stringify((await doc1()).data.t1.sp).includes(kr.key), 'key stored sealed');
  const hook = (body, key = kr.key, ts = Math.floor(Date.now() / 1000)) => { const raw = JSON.stringify(body); return call('POST', '/api/sepay/t1', raw, null, { 'X-SePay-Timestamp': String(ts), 'X-SePay-Signature': 'sha256=' + createHmac('sha256', key).update(`${ts}.${raw}`).digest('hex') }); };
  const tx = { id: 92704, gateway: 'ACB', transactionDate: '2026-12-22 11:08:33', accountNumber: '0123456789', code: null, content: 'NGUYEN AN CK BK00012 coc phong', transferType: 'in', transferAmount: 500000, referenceCode: 'FT1' };
  assert.equal((await hook(tx, 'wrong')).status, 401);
  assert.equal((await hook(tx, kr.key, Math.floor(Date.now() / 1000) - 1000)).status, 401);
  let r = await hook(tx); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { success: true });
  assert.equal((await hook(tx)).status, 200);                                    // retry: recorded once
  assert.equal((await hook({ ...tx, id: 1, transferType: 'out' })).status, 200);
  await hook({ ...tx, id: 92705, content: 'AGODA PAYOUT 20261222', transferAmount: 18581000 });
  let d = (await doc1()).data.t1;
  assert.equal(d.bt.length, 2); assert.equal(d.bt.find(x => x.id === '92704').st, 'auto'); assert.equal(d.bt.find(x => x.id === '92705').st, 'new');
  assert.deepEqual(d.book[0].pay.map(p => [p.k, p.a, p.sp]), [['dep', 500000, '92704']]);
  assert.ok(d.ev.some(e => e.k === 'bank' && e.x === 'BK00012'));
  // front desk: no bank list, no key; cannot remove the bank-confirmed payment
  let s = await (await call('GET', '/api/state', null, f)).json(); assert.deepEqual(s.doc.data.t1.bt, []); assert.equal(s.doc.data.t1.sp, undefined);
  const nd = structuredClone(s.doc); nd.data.t1.book[0].pay = []; assert.equal((await call('PUT', '/api/state', { v: s.v, doc: nd }, f)).status, 200);
  assert.equal((await doc1()).data.t1.book[0].pay.length, 1);
  // owner sees the list without the key, and unmatches
  s = await (await call('GET', '/api/state', null, o)).json(); assert.equal(s.doc.data.t1.bt.length, 2); assert.equal(s.doc.data.t1.sp.k, undefined); assert.equal(s.doc.data.t1.sp.on, 1);
  const od = structuredClone(s.doc); od.data.t1.book[0].pay = []; const x = od.data.t1.bt.find(q => q.id === '92704'); x.st = 'new'; delete x.b; od.data.t1.bt = od.data.t1.bt.filter(q => q.id === '92704');
  assert.equal((await call('PUT', '/api/state', { v: s.v, doc: od }, o)).status, 200);
  d = (await doc1()).data.t1; assert.equal(d.book[0].pay.length, 0); assert.equal(d.bt.length, 2, 'lines are never removed'); assert.equal(d.bt.find(q => q.id === '92704').st, 'new');
  // turning off refuses notices
  await call('POST', '/api/sepay', { op: 'off', t: 't1' }, o); assert.equal((await hook({ ...tx, id: 5 })).status, 404);
});
