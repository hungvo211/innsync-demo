// Real accounts: demo replacement, server-side login, and what each role may read and change.
import { viewFor, mergeFrom } from '../src/auth.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';
import { replaceDemoAccounts, resetPassword } from '../src/accounts.mjs';
import { preHash } from '../src/auth.mjs';

const hotel = g => ({ rooms: [{ id: 'r1', name: 'Deluxe', base: 1000000, units: ['101'], total: 1 }], book: [{ id: 'b1', guest: g, ci: '2026-12-20', co: '2026-12-21', ch: 'direct', rooms: [] }], cal: {}, guests: [], rp: [], rs: {}, map: { x: 1 }, log: [],
  ch: { booking: { on: false, allow: true, mk: 0, last: '' }, agoda: { on: false, allow: false, mk: 0, last: '' } }, cx: { url: 'https://x', token: 'isy_secret_' + g, last: '' } });
const demo = () => ({ users: [{ id: 'u0', un: 'admin', name: 'A', role: 'admin', ph: 'a'.repeat(64) }, { id: 'u10', un: 'sale.quan', name: 'Q', role: 'sale' }, { id: 'real1', un: 'thu.ha', name: 'H', role: 'sale', mgr: 'u9' }],
  tenants: [{ id: 't1', org: 'o1', name: 'One', note: 'internal' }, { id: 't2', org: 'o2', name: 'Two' }], orgs: [{ id: 'o1', sale: 'u10', note: 'secret note' }, { id: 'o2', sale: 'real1' }],
  inv: [{ id: 'i1', t: 't1' }, { id: 'i2', t: 't2' }], alog: [{ t: 1, u: 'x', n: 'X' }], plans: {}, data: { t1: hotel('G1'), t2: hotel('G2') } });
const sent = [];
const st = sqliteState(':memory:');
const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', sitePassword: 'gate', webRoot: new URL('../../', import.meta.url).pathname, dataKey: 'k'.repeat(40), pushSend: async (sub, body) => { if (/gone/.test(sub.endpoint)) throw Object.assign(new Error('gone'), { statusCode: 410 }); sent.push([sub.endpoint.split('/').pop(), JSON.parse(body)]); } } });
await new Promise(r => app.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.address().port;
after(() => app.close());

let n = 0, pw = {};
const call = (m, p, body, cookie, h = {}) => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...h }, body: body && JSON.stringify(body) });
const login = async (un, p) => { const r = await call('POST', '/api/login', { un, pw: p }); return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], raw: r.headers.get('set-cookie') || '' }; };
const get = async c => (await call('GET', '/api/state', null, c)).json();
const put = async (c, v, doc) => (await call('PUT', '/api/state', { v, doc }, c)).status;
const stored = async () => JSON.parse((await st.get()).doc);
const ready = async un => { const a = await login(un, pw[un]), np = 'New-pass-' + (++n); const r = await call('POST', '/api/password', { old: pw[un], new: np }, a.cookie); assert.equal(r.status, 200); pw[un] = np; return r.headers.get('set-cookie').split(';')[0]; };

test('site password applies until real accounts exist, then server login takes over', async () => {
  await assert.rejects(replaceDemoAccounts(st), /chua co du lieu/i);
  await st.put(0, JSON.stringify(demo()));
  assert.equal((await fetch(base + '/')).status, 401);
  const r = await replaceDemoAccounts(st), d = await stored();
  assert.deepEqual(r.created.map(x => x.un), ['admin1', 'admin2', 'chu.demo']); assert.deepEqual(r.kept, ['thu.ha']);
  for (const x of r.created) { pw[x.un] = x.pw; assert.ok(!JSON.stringify(d).includes(x.pw)); assert.match(d.users.find(u => u.un === x.un).ph, /^s1\$/); }
  assert.equal(new Set(Object.values(pw)).size, 3); assert.equal(d.orgs[0].sale, null); assert.equal(d.users.find(u => u.id === 'real1').mgr, null);
  assert.deepEqual(d.data, demo().data);
  await assert.rejects(replaceDemoAccounts(st), /da ton tai/i);
  assert.equal((await fetch(base + '/')).status, 200);                                             // login page is public
  const s = await call('GET', '/api/state'); assert.equal(s.status, 401); assert.deepEqual(await s.json(), { login: true });
  assert.equal((await call('GET', '/api/state', null, null, { Authorization: 'Basic ' + Buffer.from('x:gate').toString('base64') })).status, 401);
  assert.equal(await put(null, 2, demo()), 401);
});

test('login, forced first password change, logout, forged and stale cookies', async () => {
  assert.equal((await login('admin', 'Demo@2026')).status, 401);
  assert.equal((await login('admin1', 'wrong')).status, 401);
  const a = await login('admin1', pw.admin1); assert.equal(a.status, 200); assert.match(a.raw, /HttpOnly; Secure; SameSite=Strict/);
  const g = await get(a.cookie); assert.equal(g.doc.users.find(u => u.id === g.me).must, 1);
  assert.equal(await put(a.cookie, g.v, g.doc), 403);
  assert.equal((await call('POST', '/api/password', { old: 'nope', new: 'abcdefgh1' }, a.cookie)).status, 400);
  assert.equal((await call('POST', '/api/password', { old: pw.admin1, new: 'short' }, a.cookie)).status, 400);
  const c = await ready('admin1');
  assert.equal((await call('GET', '/api/state', null, a.cookie)).status, 401);                     // old session ends with the old password
  assert.equal((await call('GET', '/api/state', null, c)).status, 200);
  assert.equal((await call('GET', '/api/state', null, c.slice(0, -2) + 'xx')).status, 401);
  assert.equal((await call('PUT', '/api/state', {}, c, { Origin: 'https://evil.example' })).status, 403);
  assert.match((await call('POST', '/api/logout', {}, c)).headers.get('set-cookie'), /Max-Age=0/);
});

test('owner sees and changes only the own hotel group; hashes never leave the server', async () => {
  const c = await ready('chu.demo'), g = await get(c), d = g.doc;
  assert.deepEqual(d.tenants.map(t => t.id), ['t1']); assert.deepEqual(Object.keys(d.data), ['t1']); assert.deepEqual(d.orgs.map(o => [o.id, o.note]), [['o1', '']]);
  assert.deepEqual(d.inv.map(x => x.id), ['i1']); assert.equal(d.alog, undefined); assert.deepEqual(d.users.map(u => u.un), ['chu.demo']);
  assert.ok(!/s1\$|G2|internal|secret note/.test(JSON.stringify(g)));
  const before = await stored();
  d.data.t1.book[0].guest = 'Changed'; d.data.t1.ch.booking.on = true; d.data.t1.ch.agoda = { on: true, allow: true }; d.data.t1.cx.token = 'stolen';
  d.data.t2 = hotel('HACK'); d.tenants[0].plan = 'Free'; d.tenants.push({ id: 't9' }); d.users[0].role = 'admin';
  d.users.push({ id: 'n1', un: 'letan.moi', name: 'LT', role: 'front', t: 't1', ph: preHash('n1', 'Letan-123') });
  assert.equal(await put(c, g.v, d), 200);
  const s = await stored();
  assert.equal(s.data.t1.book[0].guest, 'Changed'); assert.equal(s.data.t1.ch.booking.on, true); assert.deepEqual(s.data.t1.ch.agoda, before.data.t1.ch.agoda);
  assert.equal(s.data.t1.cx.token, 'isy_secret_G1'); assert.deepEqual(s.data.t2, before.data.t2); assert.deepEqual(s.tenants, before.tenants);
  assert.equal(s.users.find(u => u.un === 'chu.demo').role, 'owner'); assert.equal(s.users.length, before.users.length + 1);
  assert.equal(s.users.find(u => u.id === 'n1').must, 1);
  assert.equal(await put(c, g.v, d), 409);
  const bad = async f => { const x = await get(c); f(x.doc); return put(c, x.v, x.doc); };
  assert.equal(await bad(x => x.users.push({ id: 'n2', un: 'boss', name: 'B', role: 'admin', t: '*' })), 403);
  assert.equal(await bad(x => x.users.push({ id: 'n3', un: 'other', name: 'B', role: 'front', t: 't2' })), 403);
  assert.equal(await bad(x => x.users.push({ id: 'n4', un: 'admin1', name: 'B', role: 'front', t: 't1' })), 400);
  assert.equal(await bad(x => x.data.t1.book.push({ id: "x');alert(1)//", ci: '2026-01-01', co: '2026-01-02', ch: 'direct', rooms: [] })), 400);
});

test('front desk: bookings yes; prices, users and other hotels no', async () => {
  pw['letan.moi'] = 'Letan-123'; const c = await ready('letan.moi'), g = await get(c), d = g.doc, before = await stored();
  assert.deepEqual(Object.keys(d.data), ['t1']); assert.deepEqual(d.inv, []);
  d.data.t1.book[0].guest = 'Desk'; d.data.t1.cal = { 'r1|2026-12-20': { rate: 1 } }; d.data.t1.rooms[0].base = 1; d.data.t1.rooms[0].units = ['101', '102']; d.users = [];
  assert.equal(await put(c, g.v, d), 200);
  const s = await stored();
  assert.equal(s.data.t1.book[0].guest, 'Desk'); assert.deepEqual(s.data.t1.cal, {}); assert.equal(s.data.t1.rooms[0].base, 1000000); assert.equal(s.data.t1.rooms[0].total, 2); assert.deepEqual(s.users, before.users);
});

test('activity feed: written by the server, each role gets only its own kind, no guest names', async () => {
  const own = (await login('chu.demo', pw['chu.demo'])).cookie, desk = (await login('letan.moi', pw['letan.moi'])).cookie;
  let g = await get(own); g.doc.users.push({ id: 'n9', un: 'buong.phong', name: 'HK', role: 'hk', t: 't1', ph: preHash('n9', 'Buong-123') }); assert.equal(await put(own, g.v, g.doc), 200);
  pw['buong.phong'] = 'Buong-123'; const hk = await ready('buong.phong');
  const act = async (c, f) => { const x = await get(c); f(x.doc.data.t1); assert.equal(await put(c, x.v, x.doc), 200); };
  const t0 = Date.now(), feed = async c => (await get(c)).doc.data.t1.ev.filter(e => e.t >= t0).map(e => e.k + (e.s ? ':' + e.s : '')).reverse();
  await act(desk, d => { d.book.push({ id: 'b7', code: 'BK00007', guest: 'Secret Name', ci: '2026-12-20', co: '2026-12-21', ch: 'direct', st: 'ok', ph: '', rooms: [{ t: 'r1', u: '101' }] }); d.ev = [{ id: 'fake', t: 9e15, u: 'x', k: 'new' }]; });
  await act(desk, d => { d.book.at(-1).ph = 'in'; });
  await act(desk, d => { d.book.at(-1).ph = 'out'; d.rs['101'] = { st: 'dirty' }; });
  await act(hk, d => { d.rs['101'] = { st: 'clean' }; });
  await act(desk, d => { d.rs['102'] = { st: 'dirty' }; });
  await act(desk, d => { d.book.at(-1).st = 'x'; });
  assert.deepEqual(await feed(own), ['new', 'in', 'out', 'rs:clean', 'cancel']);
  assert.deepEqual(await feed(desk), ['rs:clean']);
  assert.deepEqual(await feed(hk), ['out', 'rs:dirty']);
  const ev = (await stored()).data.t1.ev; assert.ok(!/Secret|fake/.test(JSON.stringify(ev)));
  const x = await get(desk); x.doc.data.t1.rs["1')"] = { st: 'dirty' }; assert.equal(await put(desk, x.v, x.doc), 400);
});

test('push: goes only to the people concerned, without guest names; foreign addresses refused', async () => {
  const own = (await login('chu.demo', pw['chu.demo'])).cookie, desk = (await login('letan.moi', pw['letan.moi'])).cookie, hk = (await login('buong.phong', pw['buong.phong'])).cookie;
  const sub = n => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + n, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } }), post = async (c, b) => (await call('POST', '/api/push', b, c)).status;
  assert.equal((await call('GET', '/api/push')).status, 401); assert.match((await (await call('GET', '/api/push', null, hk)).json()).key, /^B[\w-]{86}$/);
  for (const e of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/x', 'https://fcm.googleapis.com.evil.example/x']) assert.equal(await post(hk, { sub: { ...sub('x'), endpoint: e } }), 400);
  assert.equal(await post(own, { sub: sub('own') }), 200); assert.equal(await post(desk, { sub: sub('desk'), lang: 'en' }), 200); assert.equal(await post(hk, { sub: sub('hk') }), 200); assert.equal(await post(hk, { sub: sub('gone') }), 200);
  const act = async (c, f) => { const x = await get(c); f(x.doc.data.t1); sent.length = 0; assert.equal(await put(c, x.v, x.doc), 200); await new Promise(r => setTimeout(r, 60)); return sent.map(x => x[0] + ': ' + x[1].title).sort(); };
  assert.deepEqual(await act(desk, d => d.book.push({ id: 'b8', code: 'BK00008', guest: 'Secret Name', ci: '2026-12-20', co: '2026-12-21', ch: 'direct', st: 'ok', ph: 'in', rooms: [{ t: 'r1', u: '101' }] })), ['own: Đặt phòng mới BK00008']);
  assert.deepEqual(await act(desk, d => { d.book.at(-1).ph = 'out'; d.rs['101'] = { st: 'dirty' }; }), ['hk: Phòng 101 đã trả, cần dọn', 'own: Trả phòng BK00008']);
  assert.ok(!/Secret/.test(JSON.stringify(sent))); assert.equal((await st.subs.of([(await get(hk)).me])).length, 1);          // dead address dropped
  assert.deepEqual(await act(hk, d => { d.rs['101'] = { st: 'clean' }; }), ['desk: Room 101: Clean', 'own: Phòng 101: Đã dọn']);
  assert.equal(await post(desk, { remove: sub('hk').endpoint }), 200); assert.equal((await st.subs.of([(await get(hk)).me])).length, 1);   // not somebody else's
  assert.equal(await post(desk, { remove: sub('desk').endpoint }), 200); assert.deepEqual(await act(hk, d => { d.rs['101'] = { st: 'repair' }; }), ['own: Phòng 101: Cần sửa chữa']);
});

test('admin: full view without hashes, can reset and lock, cannot lose the own account or rewrite the log', async () => {
  const c = (await login('admin1', pw.admin1)).cookie, desk = (await login('letan.moi', pw['letan.moi'])).cookie;
  let g = await get(c); assert.equal(g.doc.tenants.length, 2); assert.ok(!/s1\$/.test(JSON.stringify(g)));
  const hashes = (await stored()).users.map(u => u.ph);
  g.doc.alog = [{ t: 2, u: 'someone', n: 'Fake' }]; g.doc.users.find(u => u.id === g.me).role = 'viewer'; delete g.doc.nd;
  assert.equal(await put(c, g.v, g.doc), 200);
  let s = await stored(); assert.deepEqual(s.users.map(u => u.ph), hashes); assert.equal(s.nd, 1);
  assert.equal(s.users.find(u => u.id === g.me).role, 'admin'); assert.deepEqual(s.alog.map(x => x.n), ['Quản trị 1', 'X']);
  g = await get(c); g.doc.users.find(u => u.un === 'letan.moi').status = 'locked'; assert.equal(await put(c, g.v, g.doc), 200);
  assert.equal((await call('GET', '/api/state', null, desk)).status, 401); assert.equal((await login('letan.moi', pw['letan.moi'])).status, 403);
  g = await get(c); g.doc.users = g.doc.users.filter(u => u.id !== g.me); assert.equal(await put(c, g.v, g.doc), 403);
  const np = await resetPassword(st, 'admin2'); assert.equal((await login('admin2', np)).status, 200);
  await assert.rejects(resetPassword(st, 'khong.co'), /khong co/i);
  g = await get(c); const h = g.doc.users.find(u => u.un === 'thu.ha'); h.ph = preHash(h.id, 'Sale-12345'); assert.equal(await put(c, g.v, g.doc), 200);
  assert.equal((await login('thu.ha', 'Sale-12345')).status, 403);                                // platform roles other than admin stay closed
});

test('trial requests: consent needed, bots ignored, only admins read and delete them', async () => {
  const ok = { name: 'Khách sạn <b>Biển</b>', email: 'A@Hotel.vn', phone: '0901 234 567', consent: true, lang: 'vi' }, post = (b, o = base) => call('POST', '/api/lead', b, null, { Origin: o }).then(r => r.status);
  assert.equal(await post(ok, 'https://evil.example'), 403);
  for (const b of [{ ...ok, consent: false }, { ...ok, email: 'x' }, { ...ok, phone: 'abc' }, { ...ok, name: '' }]) assert.equal(await post(b), 400);
  assert.equal(await post({ ...ok, website: 'spam' }), 200); assert.equal((await st.leads.list()).length, 0);
  assert.equal(await post(ok), 200); const l = (await st.leads.list())[0]; assert.equal(l.email, 'a@hotel.vn'); assert.ok(!/[<>]/.test(l.name));
  const own = (await login('chu.demo', pw['chu.demo'])).cookie, adm = (await login('admin1', pw.admin1)).cookie;
  assert.equal((await call('GET', '/api/leads')).status, 401); assert.equal((await call('GET', '/api/leads', null, own)).status, 403);
  assert.equal((await (await call('GET', '/api/leads', null, adm)).json()).leads.length, 1);
  assert.equal((await (await call('POST', '/api/leads', { remove: l.id }, adm)).json()).leads.length, 0);
  for (let i = 0; i < 4; i++) await post(ok); assert.equal(await post(ok), 429);
  await st.leads.purge(Date.now() + 1000); assert.equal((await st.leads.list()).length, 0);
});

test('repeated wrong passwords are slowed down', async () => {
  let last; for (let i = 0; i < 11; i++) last = await login('chu.demo', 'x' + i); assert.equal(last.status, 429);
});

test('identity papers: only owner and front desk receive them; download log is append-only under the real account', () => {
  const g = { id: 'g1', name: 'Khach Mau', phone: '0900000000', nat: 'VN', idn: '000000000001', dob: '1990-01-01' };
  const doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], inv: [], users: [], data: { t1: { rooms: [{ id: 'r1', units: ['101'] }], book: [], cal: {}, guests: [g], dl: [{ id: 'd1', t: 1, u: 'u1', n: 'A', k: 'vn', c: 1 }] } } };
  const as = role => ({ id: 'x' + role, name: 'N ' + role, role, t: 't1', org: role === 'owner' ? 'o1' : null });
  for (const r of ['hk', 'revenue', 'viewer']) { const d = viewFor(as(r), doc).data.t1; assert.deepEqual(d.guests, [{ id: 'g1', name: 'Khach Mau' }]); assert.deepEqual(d.dl, []); }
  for (const r of ['owner', 'front']) assert.equal(viewFor(as(r), doc).data.t1.guests[0].idn, g.idn);
  return Promise.all(['hk', 'front'].map(async r => {
    const neu = structuredClone(viewFor(as(r), doc)); if (r === 'front') neu.data.t1.dl = [{ id: 'd2', t: 5, u: 'zz', n: 'Someone else', k: 'nn', c: 2 }];
    const d = (await mergeFrom(as(r), doc, neu)).data.t1;
    assert.equal(d.guests[0].idn, g.idn);
    assert.deepEqual(d.dl.map(x => [x.id, x.n]), r === 'front' ? [['d2', 'N front'], ['d1', 'A']] : [['d1', 'A']]);
  }));
});
