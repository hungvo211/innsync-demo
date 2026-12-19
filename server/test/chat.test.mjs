// Guest messages: rights per role, the guest's private page, waiting time, links that expire or are revoked, sealed text, clean-up.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { sqliteState, pgState } from '../src/state.mjs';
import { preHash, wrapHash } from '../src/auth.mjs';
import { chatApi, guestApi, tidy, text } from '../src/chat.mjs';
import { makeSealer } from '../src/crypto.mjs';

const day = n => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const bk = (id, x = {}) => ({ id, code: 'BK' + id, guest: 'Nguyễn Văn An', phone: '0901', email: 'a@x.vn', ci: day(-1), co: day(2), ch: 'direct', st: 'ok', ph: 'in', rooms: [{ t: 'r1', u: '101' }], svc: [], pay: [], ...x });
const hotel = () => ({ rooms: [{ id: 'r1', name: 'Deluxe', units: ['101'] }], book: [bk('b1'), bk('b2', { st: 'x' }), bk('b3', { co: day(-10), ci: day(-12), ph: 'out' })], cal: {}, guests: [], rs: {} });
const doc = () => ({ nd: 1, tenants: [{ id: 't1', org: 'o1', name: 'Đồi Sương' }, { id: 't2', org: 'o2', name: 'Two' }], orgs: [], plans: {}, inv: [], users: [], data: { t1: hotel(), t2: hotel() } });
const as = (role, x = {}) => ({ id: 'u' + role, un: role, name: 'Tên ' + role, role, t: role === 'owner' ? null : 't1', org: role === 'owner' ? 'o1' : null, ...x });
const sealer = makeSealer('c'.repeat(40));
const no = (p, s = 403) => assert.rejects(p, e => e.status === s);

const run = open => async () => {
  const st = await open(); if (!st) return; const C = st.chat, D = doc();
  await C.purge('t1'); await C.purge('t2');
  const api = (u, b) => chatApi(C, sealer, u, D, { t: 't1', ...b }, 'https://app.x'), own = as('owner'), desk = as('front');
  // who may do what
  await no(api(as('hk'), { op: 'get', b: 'b1' })); await no(api(as('admin', { t: '*' }), { op: 'get', b: 'b1' }));
  await no(api(as('owner', { org: 'o2' }), { op: 'get', b: 'b1' })); await no(api(as('viewer'), { op: 'send', b: 'b1', x: 'hi' }));
  assert.deepEqual((await api(as('viewer'), { op: 'get', b: 'b1' })).msgs, []);
  await no(api(own, { op: 'get', b: 'zz' }), 404); await no(api(own, { op: 'link', b: 'b2' }), 400); await no(api(own, { op: 'link', b: 'b3' }), 400);
  await no(api(desk, { op: 'send', b: 'b1', d: 'in', ch: 'web', x: 'x' }), 400); await no(api(desk, { op: 'send', b: 'b1', x: '   ' }), 400);
  // Basic plan: no guest page or messages, unless the admin switches the module on for that hotel
  D.tenants[0].plan = 'basic'; await no(api(own, { op: 'get', b: 'b1' }));
  D.tenants[0].feat = { msg: { s: 'on' } }; assert.equal((await api(own, { op: 'get', b: 'b1' })).msgs.length, 0); delete D.tenants[0].feat; D.tenants[0].plan = 'connect';
  // the hotel makes a link; the guest opens it and writes
  const L = await api(desk, { op: 'link', b: 'b1' }), k = L.url.split('#')[1]; assert.match(L.url, /^https:\/\/app\.x\/g#[\w-]{24}$/);
  assert.ok(L.until > Date.now() + 2 * 864e5);
  let g = await guestApi(C, sealer, D, { k }); assert.equal(g.hotel, 'Đồi Sương'); assert.equal(g.code, 'BKb1'); assert.equal(g.guest, 'An'); assert.deepEqual(g.rooms, ['Deluxe']);
  assert.ok(!/0901|a@x\.vn/.test(JSON.stringify(g)));                                                    // no phone, no email on the guest page
  await guestApi(C, sealer, D, { k, op: 'send', x: 'Cho tôi thêm 2 gối <b>\u0000' });
  assert.deepEqual(await C.sum(['t1', 't2']), [{ t: 't1', n: 1, w: (await C.thread('t1', 'b1')).lin }]);
  let r = await api(own, { op: 'list' }); assert.equal(r.rows.length, 1); assert.equal(r.rows[0].st, 'new'); assert.equal(r.rows[0].x, 'Cho tôi thêm 2 gối <b>');
  // records from other channels and internal notes never reach the guest page
  await api(desk, { op: 'send', b: 'b1', d: 'in', ch: 'zalo', x: 'Khách nhắn Zalo: đến 23h' });
  await api(desk, { op: 'send', b: 'b1', d: 'note', x: 'Khách VIP' });
  assert.equal((await C.thread('t1', 'b1')).n, 2);
  await api(desk, { op: 'send', b: 'b1', x: 'Dạ, buồng phòng mang lên ngay ạ' });
  const th = await C.thread('t1', 'b1'); assert.equal(th.st, 'open'); assert.equal(th.n, 0);
  g = await guestApi(C, sealer, D, { k }); assert.deepEqual(g.msgs.map(m => m.d + ':' + m.x), ['in:Cho tôi thêm 2 gối <b>', 'out:Dạ, buồng phòng mang lên ngay ạ']);
  r = await api(desk, { op: 'get', b: 'b1' }); assert.equal(r.msgs.length, 4); assert.equal(r.msgs[3].by, 'Tên front'); assert.equal(r.link.url, L.url);
  assert.deepEqual((await api(own, { op: 'sum' })).hotels, []);
  await api(desk, { op: 'st', b: 'b1', s: 'done' }); assert.equal((await api(own, { op: 'list', f: 'open' })).rows.length, 0); assert.equal((await api(own, { op: 'list', f: 'done' })).rows.length, 1);
  // waiting too long: escalated once
  await guestApi(C, sealer, D, { k, op: 'send', x: 'Còn ai không?' }); assert.equal((await C.thread('t1', 'b1')).st, 'new');
  assert.equal((await C.late(Date.now() + 1)).length, 1); assert.equal((await C.late(Date.now() + 1)).length, 0);
  // a new link replaces the old one; revoking, cancelling and expiry close the page
  const k2 = (await api(own, { op: 'link', b: 'b1' })).url.split('#')[1]; await no(guestApi(C, sealer, D, { k }), 404); assert.equal((await guestApi(C, sealer, D, { k: k2 })).code, 'BKb1');
  D.data.t1.book[0].st = 'x'; await no(guestApi(C, sealer, D, { k: k2 }), 404); D.data.t1.book[0].st = 'ok';
  await api(own, { op: 'unlink', b: 'b1' }); await no(guestApi(C, sealer, D, { k: k2 }), 404); await no(guestApi(C, sealer, D, { k: 'short' }), 404);
  const k3 = (await api(own, { op: 'link', b: 'b1' })).url.split('#')[1]; await C.setLink('t1', 'b1', (await C.thread('t1', 'b1')).tk, '', Date.now() - 1); await no(guestApi(C, sealer, D, { k: k3 }), 404);
  // requests from the guest page: checked against fixed choices and the hotel's own services, answered by the desk
  const k4 = (await api(own, { op: 'link', b: 'b1' })).url.split('#')[1], gq = r => guestApi(C, sealer, D, { k: k4, op: 'req', r });
  D.data.t1.cat = [{ n: 'Đón sân bay', p: 350000, g: 1 }, { n: 'Bia', p: 35000 }]; D.data.t1.gp = { wifi: 'DoiSuong', wpw: 'thong203' };
  g = await guestApi(C, sealer, D, { k: k4 }); assert.deepEqual(g.cat, [{ n: 'Đón sân bay', p: 350000 }]); assert.equal(g.info.wifi, 'DoiSuong'); assert.equal(g.unit, '101'); assert.equal(g.step, 4);
  await no(gq({ k: 'svc', n: 'Bia' }), 400); await no(gq({ k: 'rq', x: 'Mang bia lên' }), 400); await no(gq({ k: 'prep', pil: 'soft', dr: 'tea', wm: 'norm', oc: 'rest' }), 400);    // not on offer / not a choice / already in house
  await gq({ k: 'svc', n: 'Đón sân bay', q: 2 }); await gq({ k: 'rq', x: 'Thêm khăn' });
  r = await api(desk, { op: 'get', b: 'b1' }); const sv = r.msgs.find(m => m.k === 'svc'); assert.deepEqual([sv.rs, sv.x, sv.j], ['wait', 'Đón sân bay × 2, 700.000₫', { n: 'Đón sân bay', p: 350000, q: 2 }]);
  await no(api(as('viewer'), { op: 'ans', b: 'b1', id: sv.id, ok: 1 }));
  await api(desk, { op: 'ans', b: 'b1', id: sv.id, ok: 1 }); await no(api(desk, { op: 'ans', b: 'b1', id: sv.id, ok: 1 }), 409);
  g = await guestApi(C, sealer, D, { k: k4 }); assert.equal(g.msgs.find(m => m.k === 'svc').rs, 'ok'); assert.match(g.msgs.at(-1).x, /^Đã xác nhận: Đón sân bay/);
  D.data.t1.book[0].ph = ''; D.data.t1.book[0].ci = day(3); D.data.t1.book[0].co = day(5);
  await gq({ k: 'prep', pil: 'firm', dr: 'no', wm: 'bag', oc: 'bday' }); await gq({ k: 'ci', eta: '21:30', pax: 3 }); await no(gq({ k: 'ci', eta: '21:15', pax: 3 }), 400);
  g = await guestApi(C, sealer, D, { k: k4 }); assert.equal(g.unit, ''); assert.equal(g.step, 1);
  const pr = (await api(desk, { op: 'get', b: 'b1' })).msgs.find(m => m.k === 'prep'); assert.equal(pr.x, 'Gối cao, cứng, Không cần đồ uống, Chăn dày và túi sưởi, Sinh nhật');
  await api(desk, { op: 'ans', b: 'b1', id: pr.id, ok: 1 }); assert.equal((await guestApi(C, sealer, D, { k: k4 })).step, 3);
  D.tenants[0].plan = 'basic'; await no(guestApi(C, sealer, D, { k: k4 }), 404); D.tenants[0].plan = 'connect';
  D.data.t1.book[0].ph = 'out'; await no(gq({ k: 'rq', x: 'Thêm khăn' }), 400); await gq({ k: 'fb', v: 2, x: 'Phòng hơi ồn' });
  // stored text is sealed; bookings that are gone take their messages with them
  assert.equal(text('a\r\n\n\n\nb\u0007'), 'a\n\nb');
  D.data.t1.book.splice(0, 1); assert.equal(await tidy(C, D), 1); assert.equal((await api(own, { op: 'list' })).rows.length, 0);
  await st.close();
};
test('guest messages on SQLite', run(async () => sqliteState(':memory:')));
test('guest messages on PostgreSQL', { skip: !process.env.TEST_PG }, run(() => pgState(process.env.TEST_PG)));

test('over HTTP: staff route, public guest route, push to the hotel, sealed at rest', async () => {
  const st = sqliteState(':memory:'), D = doc(), sent = [];
  for (const [id, un, role, t, org] of [['o', 'own', 'owner', null, 'o1'], ['h', 'keep', 'hk', 't1', null]]) D.users.push({ id, un, name: un, role, t, org, status: 'active', ph: await wrapHash(preHash(id, 'Pass-1234')) });
  await st.put(0, JSON.stringify(D));
  const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', webRoot: new URL('../../', import.meta.url).pathname, publicUrl: 'https://app.innsync.vn', dataKey: 'q'.repeat(40), pushSend: async (s, b) => sent.push(JSON.parse(b)) } });
  await new Promise(r => app.listen(0, '127.0.0.1', r)); after(() => app.close());
  const base = 'http://127.0.0.1:' + app.address().port, host = new URL(base).host;
  const call = (p, b, c, h = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://' + host, ...(c ? { Cookie: c } : {}), ...h }, body: JSON.stringify(b) });
  const ck = async un => (await call('/api/login', { un, pw: 'Pass-1234' })).headers.getSetCookie().map(x => x.split(';')[0]).join('; ');
  const own = await ck('own'), keep = await ck('keep');
  assert.equal((await call('/api/push', { sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + 'a'.repeat(40), keys: { p256dh: 'B'.repeat(87), auth: 'c'.repeat(22) } } }, own)).status, 200);
  assert.equal((await call('/api/chat', { t: 't1', op: 'get', b: 'b1' }, keep)).status, 403);
  assert.equal((await call('/api/chat', { t: 't1', op: 'get', b: 'b1' })).status, 401);
  const L = await (await call('/api/chat', { t: 't1', op: 'link', b: 'b1' }, own)).json(); assert.match(L.url, /^https:\/\/app\.innsync\.vn\/g#/);
  const k = L.url.split('#')[1];
  assert.equal((await call('/api/g', { k, op: 'get' }, null, { Origin: 'https://evil.example' })).status, 403);
  let r = await call('/api/g', { k, op: 'get' }); assert.equal(r.status, 200); assert.equal((await r.json()).hotel, 'Đồi Sương');
  r = await call('/api/g', { k, op: 'send', x: 'Bí mật 123' }); assert.deepEqual(Object.keys(await r.json()).sort(), ['at', 'id', 'ok']);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(sent.length, 1); assert.equal(sent[0].title, 'Tin nhắn mới của khách'); assert.ok(!/Nguyễn|Bí mật/.test(JSON.stringify(sent[0]))); assert.match(sent[0].id, /^chat\.t1\.b1\./);
  const raw = JSON.stringify((await st.chat.msgs('t1', 'b1', 10))); assert.ok(!raw.includes('Bí mật') && raw.includes('e:'));
  assert.equal((await call('/api/g', { k: 'x'.repeat(24), op: 'get' })).status, 404);
  const page = await fetch(base + '/g'); assert.equal(page.status, 200); assert.match(await page.text(), /\/api\/g/);
  await st.close();
});
