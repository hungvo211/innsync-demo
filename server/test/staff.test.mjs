// Time clock: shift-bound sign-in, clock in and out with the hotel's code, handover with cash, long sessions for owners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';
import { preHash, wrapHash } from '../src/auth.mjs';
import { makeClock, vnDay, lateChecks, shiftAt } from '../src/staff.mjs';

const K = 'k'.repeat(40), clock = makeClock(K), st = sqliteState(':memory:');
const hotel = () => ({ rooms: [{ id: 'r1', name: 'D', base: 1, units: ['101'], total: 1 }], book: [], cal: {}, guests: [], rp: [], rs: {}, shift: [{ id: 'sh0', o: Date.now() - 36e5, by: 'Lan', ob: 100000 }] });
const now = Date.now(), hm = t => new Date(t + 7 * 36e5).toISOString().slice(11, 16), today = vnDay(now);
test('time clock', async t => {
  const U = [['o1', 'chu', 'owner'], ['f1', 'lan', 'front'], ['f2', 'mai', 'front'], ['h1', 'hoa', 'hk']];
  const users = await Promise.all(U.map(async ([id, un, role]) => ({ id, un, name: un, role, ...(role === 'owner' ? { org: 'o1' } : { t: 't1' }), ph: await wrapHash(preHash(id, 'Mat-khau-1')) })));
  const doc = { tenants: [{ id: 't1', org: 'o1', name: 'KS' }], orgs: [{ id: 'o1', name: 'C' }], users, data: { t1: hotel() }, plans: [], inv: [], nd: 1, pv: 2 };
  // a shift around now for lan and mai, none for hoa
  doc.data.t1.att = { on: 1, pre: 15, post: 60, sh: [{ id: 'x', n: 'Ca thử', s: hm(now - 2 * 36e5), e: hm(now + 2 * 36e5) }] };
  doc.data.t1.ros = { [vnDay(now - 2 * 36e5)]: { f1: 'x', f2: 'x' } };
  await st.put(0, JSON.stringify(doc));
  const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', webRoot: new URL('../../', import.meta.url).pathname, dataKey: K, pushSend: async () => {} } });
  t.after(() => app.closeAllConnections?.() || app.close()); await new Promise(r => app.listen(0, r)); app.unref?.(); const base = 'http://127.0.0.1:' + app.address().port;
  const call = (m, p, b, c) => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}) }, body: b && JSON.stringify(b) });
  const login = async un => { const id = U.find(x => x[1] === un)[0], r = await call('POST', '/api/login', { un, pw: 'Mat-khau-1' }); return { r, c: (r.headers.get('set-cookie') || '').split(';')[0], age: +((r.headers.get('set-cookie') || '').match(/Max-Age=(\d+)/) || [])[1] }; };
  const doc1 = async () => JSON.parse((await st.get()).doc);
  // owner: long session; housekeeping without a shift: refused
  const o = await login('chu'); assert.equal(o.r.status, 200); assert.ok(o.age > 80 * 86400, 'owner 90 days');
  const h = await login('hoa'); assert.equal(h.r.status, 403); assert.match((await h.r.json()).error, /chưa được xếp ca/);
  // desk: session ends with the shift window, nothing until clocked in
  const a = await login('lan'), b = await login('mai'); assert.equal(a.r.status, 200); assert.ok(a.age <= 3 * 3600 + 60 && a.age > 2.9 * 3600, 'until shift end + post: ' + a.age);
  let r = await call('GET', '/api/state', null, a.c); assert.equal(r.status, 403); const g = await r.json(); assert.equal(g.clock, true); assert.equal(g.w.n, 'Ca thử');
  assert.equal((await call('POST', '/api/clock', { op: 'in', code: '000000' }, a.c)).status, 400);
  // the clock screen: owner of the hotel, or a registered device without any account
  assert.equal((await call('GET', '/api/clock?op=qr&t=t1', null, a.c)).status, 401);
  const kr = await call('POST', '/api/clock', { op: 'kiosk', t: 't1' }, o.c); assert.equal(kr.status, 200); const kc = kr.headers.get('set-cookie').split(';')[0];
  const q = await (await call('GET', '/api/clock?op=qr', null, kc)).json(); assert.equal(q.c, clock.now('t1').c); assert.equal(q.name, 'KS');
  assert.equal((await call('POST', '/api/clock', { op: 'in', code: q.c }, a.c)).status, 200);
  assert.equal((await call('POST', '/api/clock', { op: 'in', code: q.c }, b.c)).status, 200);
  r = await call('GET', '/api/state', null, a.c); assert.equal(r.status, 200); const s = await r.json();
  assert.deepEqual(s.doc.data.t1.tc.map(x => x.u), ['f1'], 'staff see only their own records'); assert.deepEqual(s.doc.data.t1.att.k, []);
  // staff cannot change roster, settings or records through a save
  const nd = structuredClone(s.doc); nd.data.t1.ros = {}; nd.data.t1.att.on = 0; nd.data.t1.tc = [];
  assert.equal((await call('PUT', '/api/state', { v: s.v, doc: nd }, a.c)).status, 200);
  let d = await doc1(); assert.equal(d.data.t1.att.on, 1); assert.equal(d.data.t1.tc.length, 2); assert.ok(d.data.t1.ros[vnDay(now - 2 * 36e5)]);
  // a colleague is on duty: lan must hand over before clocking out; mai counts the cash and accepts
  const c2 = clock.now('t1').c;
  assert.equal((await call('POST', '/api/clock', { op: 'out', code: c2 }, a.c)).status, 409);
  assert.equal((await call('POST', '/api/clock', { op: 'ho', to: 'f2', cnt: 250000, exp: 260000, note: 'Phòng 101 chưa trả chìa' }, a.c)).status, 200);
  const hb = await (await call('GET', '/api/clock', null, b.c)).json(); assert.equal(hb.ho.length, 1); assert.equal(hb.ho[0].cnt, 250000);
  assert.equal((await call('POST', '/api/clock', { op: 'take', id: hb.ho[0].id }, b.c)).status, 400);
  assert.equal((await call('POST', '/api/clock', { op: 'take', id: hb.ho[0].id, cnt: 240000 }, b.c)).status, 200);
  d = await doc1(); const t1 = d.data.t1;
  assert.equal(t1.ho[0].diff, -10000); assert.equal(t1.shift[1].c > 0, true); assert.equal(t1.shift[1].cnt, 250000); assert.equal(t1.shift[0].by, 'mai'); assert.equal(t1.shift[0].ob, 240000);
  assert.ok(t1.ev.some(e => e.k === 'hok' && e.z === -10000)); assert.ok(t1.ev.some(e => e.k === 'ho' && e.to === 'f2'));
  r = await call('POST', '/api/clock', { op: 'out', code: clock.now('t1').c }, a.c); assert.equal(r.status, 200); assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
  assert.ok((await doc1()).data.t1.tc.find(x => x.u === 'f1').out);
  // after clocking out the account is closed for this shift
  const a2 = await login('lan'); assert.equal((await call('GET', '/api/state', null, a2.c)).status, 403);
  // late arrival is reported once
  // the shift belongs to the day it starts on, which is yesterday shortly after midnight
  const sd = vnDay(now - 30 * 6e4), dl = await doc1(); dl.data.t1.att.sh[0].s = hm(now - 30 * 6e4); dl.data.t1.att.sh[0].e = hm(now + 5 * 36e5); dl.data.t1.ros = { [sd]: { h1: 'x' } };
  const E = lateChecks(dl); assert.deepEqual(E.map(x => x[1].k), ['late']); dl.data.t1.ev = [{ k: 'late', x: E[0][1].x }]; assert.equal(lateChecks(dl).length, 0);
  assert.ok(shiftAt(dl.data.t1, 'h1', now));
  // hotels that do not use the time clock work as before (12 hours for the desk)
  const d3 = await doc1(); d3.data.t1.att.on = 0; await st.put((await st.get()).v, JSON.stringify(d3));
  const m = await login('mai'); assert.equal(m.r.status, 200); assert.ok(Math.abs(m.age - 12 * 3600) <= 2, String(m.age));   // the age is counted from a clock that can tick over during the call assert.equal((await call('GET', '/api/state', null, m.c)).status, 200);
  app.close();
});
