// Real accounts: demo replacement, server-side login, and what each role may read and change.
import { RDEF, mergeFrom, needs2fa, viewFor } from '../src/auth.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';
import { replaceDemoAccounts, resetPassword } from '../src/accounts.mjs';
import { preHash  } from '../src/auth.mjs';
import { codeAt, checkCode } from '../src/totp.mjs';

const hotel = g => ({ rooms: [{ id: 'r1', name: 'Deluxe', base: 0, units: ['101'], total: 1 }], book: [{ id: 'b1', guest: g, ci: '2026-12-20', co: '2026-12-21', ch: 'direct', rooms: [] }], cal: {}, guests: [], rp: [], rs: {}, map: { x: 1 }, log: [],
  ch: { booking: { on: false, allow: true, mk: 0, last: '' }, agoda: { on: false, allow: false, mk: 0, last: '' } }, cx: { url: 'https://x', token: 'isy_secret_' + g, last: '' } });
const demo = () => ({ users: [{ id: 'u0', un: 'admin', name: 'A', role: 'admin', ph: 'a'.repeat(64) }, { id: 'u10', un: 'sale.quan', name: 'Q', role: 'sale' }, { id: 'real1', un: 'thu.ha', name: 'H', role: 'sale', mgr: 'u9' }],
  tenants: [{ id: 't1', org: 'o1', name: 'One', note: 'internal' }, { id: 't2', org: 'o2', name: 'Two' }], orgs: [{ id: 'o1', sale: 'u10', note: 'secret note' }, { id: 'o2', sale: 'real1' }],
  inv: [{ id: 'i1', t: 't1' }, { id: 'i2', t: 't2' }], alog: [{ t: 1, u: 'x', n: 'X' }], plans: {}, data: { t1: hotel('G1'), t2: hotel('G2') } });
const sent = [];
const st = sqliteState(':memory:');
const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', sitePassword: 'gate', webRoot: new URL('../../', import.meta.url).pathname, dataKey: 'k'.repeat(40), pushSend: async (sub, body) => { if (/gone/.test(sub.endpoint)) throw Object.assign(new Error('gone'), { statusCode: 410 }); sent.push([sub.endpoint.split('/').pop(), JSON.parse(body)]); } } });
const app2fa = app.twoStep;
await new Promise(r => app.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.address().port;
after(() => app.close());

let n = 0, pw = {};
const call = (m, p, body, cookie, h = {}) => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...h }, body: body && JSON.stringify(body) });
// signs in the way a person does: sets up two-step login when asked, later sends a code (codes are single use, so tests look ahead with a fake clock step)
const seed = {}, step = {};
const nextCode = un => { const s = Math.floor(Date.now() / 30000); app2fa.used.clear(); return codeAt(seed[un], s); };
const login = async (un, p) => {
  let r = await call('POST', '/api/login', { un, pw: p });
  if (r.status === 200 && (await r.clone().json()).step) r = await call('POST', '/api/login', { un, pw: p, code: nextCode(un) });
  else if (r.status === 200) {
    const c = (r.headers.get('set-cookie') || '').split(';')[0], i = await (await call('GET', '/api/2fa', null, c)).json();
    if (i.required && !i.on) { seed[un] = (await (await call('POST', '/api/2fa', { op: 'start' }, c)).json()).secret; r = await call('POST', '/api/2fa', { op: 'on', code: nextCode(un) }, c); }
  }
  return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], raw: r.headers.get('set-cookie') || '' }; };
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
  const s = await call('GET', '/api/state'); assert.equal(s.status, 401); assert.deepEqual(await s.json(), { login: true, su: true });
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
  assert.equal(s.data.t1.book[0].guest, 'Desk'); assert.deepEqual(s.data.t1.cal, {}); assert.equal(s.data.t1.rooms[0].base, 0); assert.deepEqual(s.data.t1.rooms[0], before.data.t1.rooms[0]);   // the list of rooms belongs to the owner assert.deepEqual(s.users, before.users);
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
  await act(desk, d => { d.book.at(-1).st = 'x'; });                                                     // closed at check-out: the desk cannot cancel it any more
  await act(desk, d => { d.book.push({ id: 'b18', code: 'BK00018', guest: 'Secret Name', ci: '2026-12-22', co: '2026-12-23', ch: 'direct', st: 'ok', ph: '', rooms: [{ t: 'r1', u: '101' }] }); });
  await act(desk, d => { d.book.at(-1).st = 'x'; });
  assert.deepEqual(await feed(own), ['new', 'in', 'out', 'rs:clean', 'new', 'cancel']);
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
  for (const b of [{ ...ok, consent: false }, { ...ok, email: 'x' }, { ...ok, phone: 'abc' }, { ...ok, rooms: 99999 }, { ...ok, name: '' }]) assert.equal(await post(b), 400);
  assert.equal(await post({ ...ok, website: 'spam' }), 200); assert.equal((await st.leads.list()).length, 0);
  assert.equal(await post({ ...ok, rooms: '15', plan: 'connect', zalo: true }), 200); const l = (await st.leads.list())[0]; assert.equal(l.email, 'a@hotel.vn'); assert.ok(!/[<>]/.test(l.name)); assert.deepEqual([l.rooms, l.plan, l.zalo], [15, 'connect', 1]);
  const own = (await login('chu.demo', pw['chu.demo'])).cookie, adm = (await login('admin1', pw.admin1)).cookie;
  assert.equal((await call('GET', '/api/leads')).status, 401); assert.equal((await call('GET', '/api/leads', null, own)).status, 403);
  assert.equal((await (await call('GET', '/api/leads', null, adm)).json()).leads.length, 1);
  assert.equal((await (await call('POST', '/api/leads', { remove: l.id }, adm)).json()).leads.length, 0);
  assert.equal(await post({ ...ok, email: '', plan: 'x' }), 200); const l2 = (await st.leads.list())[0]; assert.deepEqual([l2.email, l2.plan, l2.rooms], ['', '', 0]);
  for (let i = 0; i < 3; i++) await post(ok); assert.equal(await post(ok), 429);
  await st.leads.purge(Date.now() + 1000); assert.equal((await st.leads.list()).length, 0);
});

test('two-step login: RFC vectors, Innsync admins only (hotel accounts never asked, old setups dropped), single use, backup codes, trusted device, reset', async () => {
  const S = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; for (const [t, c] of [[59, '287082'], [1111111109, '081804'], [2000000000, '279037']]) assert.ok(checkCode(S, c, t * 1000));
  assert.equal(checkCode(S, '287082', 200e3), 0);
  const T = [], s2 = sqliteState(':memory:'), doc = demo(); doc.nd = 1; doc.users = []; doc.data.t1.f2 = 1;
  const { wrapHash } = await import('../src/auth.mjs'); for (const [id, un, role, t, org] of [['o', 'own', 'owner', null, 'o1'], ['f', 'desk', 'front', 't1', null], ['h', 'keep', 'hk', 't1', null], ['a', 'adm', 'admin', '*', null], ['o2', 'own2', 'owner', null, 'o2']]) doc.users.push({ id, un, name: un, role, t, org, status: 'active', ph: await wrapHash(preHash(id, 'Pass-1234')) });
  await s2.put(0, JSON.stringify(doc));
  const a2 = createApp({ store: null, service: null, state: s2, config: { corsOrigin: '*', channexKey: '', webRoot: '/', trustProxy: true, dataKey: 'z'.repeat(40) } }); await new Promise(r => a2.listen(0, '127.0.0.1', r)); T.push(a2);
  const b2 = 'http://127.0.0.1:' + a2.address().port, C = (m, p, b, c) => fetch(b2 + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.' + (++n % 250), ...(c ? { Cookie: c } : {}) }, body: b && JSON.stringify(b) });
  const ck = r => r.headers.getSetCookie().map(x => x.split(';')[0]).join('; '), LG = (un, x = {}) => C('POST', '/api/login', { un, pw: 'Pass-1234', ...x });
  try {
    const keep = ck(await LG('keep')); assert.equal((await C('GET', '/api/state', null, keep)).status, 200);                  // housekeeping: not required
    const d0 = ck(await LG('desk')); let r = await C('GET', '/api/state', null, d0); assert.equal(r.status, 200);           // the old hotel switch (f2 = 1) no longer applies
    const o0 = ck(await LG('own')); assert.equal((await C('GET', '/api/state', null, o0)).status, 200); assert.equal((await C('POST', '/api/2fa', { op: 'start' }, o0)).status, 403);
    assert.equal((await (await C('GET', '/api/2fa', null, o0)).json()).required, false);
    const a0 = ck(await LG('adm')); r = await C('GET', '/api/state', null, a0); assert.equal(r.status, 403); assert.equal((await r.json()).setup2, true);   // admins must set it up
    for (const [m, p] of [['PUT', '/api/state'], ['POST', '/api/password'], ['GET', '/api/push']]) assert.equal((await C(m, p, m === 'GET' ? null : {}, a0)).status, 403);
    const c0 = a0;
    const { secret } = await (await C('POST', '/api/2fa', { op: 'start' }, c0)).json(), code = (d = 0) => codeAt(secret, Math.floor(Date.now() / 30000) + d);
    assert.equal((await C('POST', '/api/2fa', { op: 'on', code: '000000' === code() ? '111111' : '000000' }, c0)).status, 400);
    r = await C('POST', '/api/2fa', { op: 'on', code: code(-1) }, c0); const { codes } = await r.json(), c1 = ck(r); assert.equal(codes.length, 8);
    assert.equal((await C('GET', '/api/state', null, c0)).status, 401); r = await C('GET', '/api/state', null, c1); assert.equal(r.status, 200);
    const body = await r.text(), raw = (await s2.get()).doc; assert.ok(!body.includes(secret) && !raw.includes(secret) && !codes.some(x => raw.includes(x))); assert.ok(!/"tf":/.test(body)); assert.match(body, /"tfa":1/);
    assert.deepEqual(await (await LG('adm')).json(), { step: 'code' }); assert.equal((await LG('adm')).headers.get('set-cookie'), null);
    assert.equal((await LG('adm', { code: code(-1) })).status, 401);                                                          // already used during setup
    const cc = code(); r = await LG('adm', { code: cc, trust: true }); assert.equal(r.status, 200); const tr = ck(r).split('; ').find(x => x.startsWith('__Host-isyt'));
    assert.equal((await LG('adm', { code: cc })).status, 401);                                                                // replay (same code, even across a 30 s step)
    r = await C('POST', '/api/login', { un: 'adm', pw: 'Pass-1234' }, tr); assert.deepEqual(await r.json(), { ok: true });       // trusted device
    assert.equal((await C('POST', '/api/login', { un: 'adm', pw: 'bad' }, tr)).status, 401); assert.deepEqual(await (await C('POST', '/api/login', { un: 'adm', pw: 'Pass-1234' }, tr.slice(0, -2) + 'xx')).json(), { step: 'code' });
    assert.equal((await LG('adm', { code: codes[0].toUpperCase() })).status, 200); assert.equal((await LG('adm', { code: codes[0] })).status, 401);
    // saving the document neither shows nor loses the second step; nobody can slip one in
    let g = await (await C('GET', '/api/state', null, c1)).json(); g.doc.users.forEach(u => { u.tf = { s: 'x', b: [], at: 1 }; }); g.doc.data.t1.f2 = 0; assert.equal((await C('PUT', '/api/state', { v: g.v, doc: g.doc }, c1)).status, 200);
    let d = JSON.parse((await s2.get()).doc); assert.equal(d.users.find(u => u.id === 'a').tf.b.length, 7); assert.equal(d.users.find(u => u.id === 'f').tf, undefined);
    const f = ck(await LG('desk')); assert.equal((await C('GET', '/api/state', null, f)).status, 200);
    assert.equal((await C('POST', '/api/2fa', { op: 'reset', id: 'a' }, f)).status, 403);
    assert.deepEqual([needs2fa({ role: 'admin' }, d), needs2fa({ role: 'owner', org: 'o1' }, d), needs2fa({ role: 'front', t: 't1' }, d)], [true, false, false]);
    const o2 = ck(await LG('own2')); assert.equal((await C('POST', '/api/2fa', { op: 'reset', id: 'f' }, o2)).status, 403);
    const { reset2fa } = await import('../src/accounts.mjs'); assert.equal(await reset2fa(s2, 'adm'), true); assert.equal((await C('GET', '/api/state', null, c1)).status, 401);
    assert.equal((await (await C('POST', '/api/login', { un: 'adm', pw: 'Pass-1234' }, tr)).json()).ok, true);
    let last; const c3 = ck(await LG('adm')); await C('POST', '/api/2fa', { op: 'start' }, c3); for (let i = 0; i < 11; i++) last = await C('POST', '/api/2fa', { op: 'on', code: '12' }, c3); assert.equal(last.status, 429);
    // a hotel account that set it up before 19/12/2026 signs in with the password only, and the old setup is removed
    d = JSON.parse((await s2.get()).doc); d.users.find(u => u.id === 'o').tf = { s: 'x', b: [], at: 1 }; const v0 = (await s2.get()).v; await s2.put(v0, JSON.stringify(d));
    r = await LG('own'); assert.deepEqual(await r.json(), { ok: true }); assert.equal(JSON.parse((await s2.get()).doc).users.find(u => u.id === 'o').tf, undefined);
  } finally { for (const x of T) x.close(); }
});

test('cash book and shifts: append only, real name, closed shifts final, only for owner and front desk', async () => {
  const h = { rooms: [], book: [{ id: 'b1', ci: '2026-12-16', co: '2026-12-17', ch: 'direct', rooms: [], pay: [{ id: 'p0', k: 'dep', a: 5, m: 'Tiền mặt', d: '2026-12-16' }] }], cal: {}, guests: [], rp: [] };
  let doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], users: [], data: { t1: h } };
  const as = r => ({ id: 'x' + r, name: 'N ' + r, role: r, t: 't1', org: r === 'owner' ? 'o1' : null });
  const go = async (r, f) => { const n = structuredClone(viewFor(as(r), doc)); f(n.data.t1); doc = await mergeFrom(as(r), doc, n); return doc.data.t1; };
  const E = (id, x = {}) => ({ id, t: 1, d: '2026-12-16', k: 'out', a: 1000.4, m: 'Tiền mặt', c: 'Khác', n: '<b>hi', by: 'Boss', ...x });
  let d = await go('front', x => { x.cash = [E('c1')]; x.shift = [{ id: 's1', o: 5, ob: 100, by: 'zz' }]; x.book[0].pay.push({ id: 'p1', k: 'pay', a: 9, m: 'Tiền mặt', d: '2026-12-16', t: 3, by: 'Boss' }); });
  assert.equal(d.cash[0].by, 'N front'); assert.equal(d.cash[0].a, 1000); assert.ok(Date.now() - d.cash[0].t < 5000 && !/</.test(d.cash[0].n)); assert.equal(d.shift[0].by, 'N front');
  assert.equal(d.book[0].pay[1].by, 'N front'); assert.ok(d.book[0].pay[1].t > 1e12); assert.equal(d.book[0].pay[0].t, undefined);
  d = await go('front', x => { x.cash = [E('c2', { k: 'in' })]; }); assert.deepEqual(d.cash.map(x => x.id), ['c2', 'c1']);                    // removing has no effect
  d = await go('front', x => { x.cash[1].a = 1; x.cash[1].x = 5; }); assert.deepEqual([d.cash[1].a, d.cash[1].x], [1000, undefined]);
  await assert.rejects(go('front', x => x.shift.unshift({ id: 's2', o: 1, ob: 0 })), /chưa chốt/); await assert.rejects(go('front', x => x.cash.unshift(E('c3', { a: -5 }))), /Số tiền/);
  d = await go('front', x => { Object.assign(x.shift[0], { c: Date.now(), exp: 109, cnt: 100, n: 'thiếu', ob: 999 }); }); assert.deepEqual([d.shift[0].ob, d.shift[0].cnt, d.shift[0].cb], [100, 100, 'N front']);
  d = await go('front', x => { x.shift[0].cnt = 5; }); assert.equal(d.shift[0].cnt, 100);
  await assert.rejects(go('front', x => x.book[0].pay.pop()), /Ca đã chốt/); await assert.rejects(go('front', x => { x.book[0].pay[1].a = 1; }), /Ca đã chốt/);
  d = await go('front', x => { x.book[0].pay.shift(); x.shift.unshift({ id: 's2', o: 1, ob: 100 }); }); assert.equal(d.shift.length, 2);
  d = await go('owner', x => { x.cash[0].x = 1; }); assert.equal(d.cash[0].xb, 'N owner');
  for (const r of ['hk', 'revenue', 'viewer']) { assert.deepEqual(viewFor(as(r), doc).data.t1.cash, []); d = await go(r, x => { x.cash = []; x.shift = []; }); assert.equal(d.cash.length, 2); assert.equal(d.shift.length, 2); }
});

test('repeated wrong passwords are slowed down', async () => {
  let last; for (let i = 0; i < 11; i++) last = await login('chu.demo', 'x' + i); assert.equal(last.status, 429);
});

test('identity papers: only owner and front desk receive them; download log is append-only under the real account', () => {
  const g = { id: 'g1', name: 'Khach Mau', phone: '0900000000', nat: 'VN', idn: '000000000001', dob: '1990-01-01' };
  const doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], inv: [], users: [], data: { t1: { rooms: [{ id: 'r1', units: ['101'] }], book: [], cal: {}, guests: [g], dl: [{ id: 'd1', t: 1, u: 'u1', n: 'A', k: 'vn', c: 1 }] } } };
  const as = role => ({ id: 'x' + role, name: 'N ' + role, role, t: 't1', org: role === 'owner' ? 'o1' : null });
  for (const r of ['hk', 'revenue', 'viewer']) { const d = viewFor(as(r), doc).data.t1; assert.deepEqual(d.guests, r === 'viewer' ? [{ id: 'g1', name: 'Khach Mau' }] : []); assert.deepEqual(d.dl, []); }
  for (const r of ['owner', 'front']) assert.equal(viewFor(as(r), doc).data.t1.guests[0].idn, g.idn);
  return Promise.all(['hk', 'front'].map(async r => {
    const neu = structuredClone(viewFor(as(r), doc)); if (r === 'front') neu.data.t1.dl = [{ id: 'd2', t: 5, u: 'zz', n: 'Someone else', k: 'nn', c: 2 }];
    const d = (await mergeFrom(as(r), doc, neu)).data.t1;
    assert.equal(d.guests[0].idn, g.idn);
    assert.deepEqual(d.dl.map(x => [x.id, x.n]), r === 'front' ? [['d2', 'N front'], ['d1', 'A']] : [['d1', 'A']]);
  }));
});

test('hourly stays: arrival and departure time come from the server clock and cannot be changed', async () => {
  let doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], users: [], data: { t1: { rooms: [], book: [], cal: {}, guests: [], rp: [] } } };
  const me = { id: 'x', name: 'N', role: 'front', t: 't1', org: null };
  const go = async f => { const n = structuredClone(viewFor(me, doc)); f(n.data.t1.book); doc = await mergeFrom(me, doc, n); return doc.data.t1.book[0].hr; };
  const near = t => Math.abs(Date.now() - t) < 5000;
  let h = await go(b => b.push({ id: 'b1', ci: '2026-12-16', co: '2026-12-17', ch: 'direct', rooms: [], pay: [], hr: { i: Date.now() + 36e5, b: 2, g: 15, p: [300000, 80000], z: 1 } }));
  assert.ok(near(h.i)); assert.equal(h.z, undefined); const i = h.i;
  h = await go(b => { Object.assign(b[0].hr, { i: i + 9e6, p: [1, 1], o: 5 }); }); assert.equal(h.i, i); assert.deepEqual(h.p, [300000, 80000]); assert.ok(near(h.o)); const o = h.o;
  h = await go(b => { b[0].hr.o = o - 6e4; }); assert.equal(h.o, o);
  await assert.rejects(go(b => { b.push({ id: 'b2', ci: '2026-12-16', co: '2026-12-17', ch: 'direct', rooms: [], pay: [], hr: { i: 1, b: 2, g: 1, p: 'x' } }); }), /hourly/);
});

test('identity paper readers are served from this server and may be cached', async () => {
  const root = new URL('../../', import.meta.url).pathname;
  const { createApp } = await import('../src/app.mjs'); const { sqliteState } = await import('../src/state.mjs');
  const a = createApp({ store: null, service: null, state: sqliteState(':memory:'), config: { corsOrigin: '*', channexKey: '', webRoot: root, dataKey: 'k'.repeat(40), pushSend: async () => {} } });
  await new Promise(r => a.listen(0, r)); const u = `http://localhost:${a.address().port}`;
  for (const f of ['tesseract.min.js', 'worker.min.js', 'tesseract-core-simd-lstm.wasm.js', 'zxing.js', 'zxing_reader.wasm', 'vie.traineddata.gz']) {
    const r = await fetch(`${u}/ocr/1/${f}`); assert.equal(r.status, 200, f); assert.match(r.headers.get('cache-control'), /immutable/); assert.ok((await r.arrayBuffer()).byteLength > 4e4);
  }
  assert.equal((await fetch(u + '/ocr/README.md')).status, 404); assert.match((await fetch(u + '/')).headers.get('cache-control'), /no-cache/); a.close();
});

test('check-out: nothing unpaid without a named debt; closed bookings are locked for the front desk', async () => {
  const bk = (id, x = {}) => ({ id, code: 'BK1', ci: '2026-12-15', co: '2026-12-16', ch: 'direct', st: 'ok', ph: 'in', guest: 'A', rooms: [{ t: 'r1', u: '101' }], svc: [{ n: 'x', p: 100, q: 1 }], cost: [], pay: [], total: 900, tax: { s: 5, incl: false }, ...x });
  const gross = 1000 + 50 + 84;
  let doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], users: [], data: { t1: { rooms: [], tax: { svc: 5, vat: 8, vat2: 10, vatFrom: '2027-01-01' }, ch: { agoda: { col: 'ota' } }, cal: {}, guests: [], rp: [], rs: {}, book: [bk('b1'), bk('b2'), bk('b3'), bk('b4', { ch: 'agoda', svc: [] })] } } };
  const as = r => ({ id: 'x' + r, name: 'N ' + r, role: r, t: 't1', org: r === 'owner' ? 'o1' : null }), B = id => doc.data.t1.book.find(b => b.id === id);
  const go = async (r, f) => { const n = structuredClone(viewFor(as(r), doc)); f(n.data.t1, id => n.data.t1.book.find(b => b.id === id)); doc = await mergeFrom(as(r), doc, n); };
  const P = (id, a, k = 'pay') => ({ id, k, a, m: 'Tiền mặt', d: '2026-12-16' }), D = (a, x = {}) => ({ a, w: 'Cty <b>', tel: '0901234567', due: '2026-12-30', n: '', by: 'zz', ...x });
  await assert.rejects(go('front', (d, b) => { b('b1').ph = 'out'; }), /chưa thanh toán đủ/); await assert.rejects(go('owner', (d, b) => { b('b1').ph = 'out'; }), /chưa thanh toán đủ/);
  await assert.rejects(go('front', (d, b) => { Object.assign(b('b1'), { ph: 'out', debt: D(5) }); }), /chưa thanh toán đủ/); await assert.rejects(go('front', (d, b) => { Object.assign(b('b1'), { ph: 'out', debt: D(gross, { w: '' }) }); }), /người nợ/);
  await go('front', (d, b) => { Object.assign(b('b1'), { ph: 'out', pay: [P('p1', gross)], out: { t: 1, by: 'zz' } }); }); assert.equal(B('b1').out.by, 'N front'); assert.ok(B('b1').out.t > 1e12);
  await go('front', (d, b) => { Object.assign(b('b2'), { ph: 'out', pay: [P('p2', 134)], debt: D(1000) }); }); assert.equal(B('b2').debt.by, 'N front'); assert.ok(!/</.test(B('b2').debt.w));
  assert.equal(doc.data.t1.ev[0].d, 1000); assert.ok(viewFor(as('hk'), doc).data.t1.ev.every(e => e.d === undefined)); assert.doesNotMatch(JSON.stringify(viewFor(as('hk'), doc).data.t1.book), /debt|0901234567/);
  await go('front', (d, b) => { b('b4').ph = 'out'; }); assert.equal(B('b4').ph, 'out');                                         // the OTA collects
  // locked for the front desk, except further payments
  await go('front', (d, b) => { Object.assign(b('b2'), { total: 1, guest: 'Z', ph: 'in', debt: null, svc: [], co: '2026-12-20' }); b('b2').pay.push(P('p3', 400), P('p4', 9, 'fee')); });
  assert.deepEqual([B('b2').total, B('b2').guest, B('b2').ph, B('b2').debt.a, B('b2').svc.length, B('b2').co, B('b2').pay.length], [900, 'A', 'out', 1000, 1, '2026-12-16', 2]);
  await go('front', d => { d.book = d.book.filter(b => b.id !== 'b2'); }); assert.ok(B('b2'));
  await go('owner', (d, b) => { b('b2').total = 800; b('b2').debt = D(1); }); assert.deepEqual([B('b2').total, B('b2').debt.a], [800, 1000]);
  await go('owner', (d, b) => { b('b2').ph = 'in'; }); assert.equal(B('b2').debt, undefined); assert.equal(B('b2').out, undefined);
  // the owner can forbid debts at the front desk
  await go('owner', d => { d.nd = 0; }); await assert.rejects(go('front', (d, b) => { Object.assign(b('b3'), { ph: 'out', debt: D(gross) }); }), /không cho lễ tân/); await go('owner', (d, b) => { Object.assign(b('b3'), { ph: 'out', debt: D(gross) }); }); assert.equal(B('b3').debt.by, 'N owner');
});

test('minibar: housekeeping counts and front desk entries are never added up; housekeeping sees no guest or money', async () => {
  const day = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10), next = new Date(Date.now() + 31 * 36e5).toISOString().slice(0, 10);
  const b = { id: 'b1', code: 'BK00001', guest: 'Khach Mau', phone: '0900000000', ci: day, co: next, ch: 'direct', st: 'ok', ph: 'in', total: 1000000, rooms: [{ t: 'r1', u: '101' }], svc: [{ n: 'An sang', p: 100000, q: 1, d: day }], cost: [], pay: [{ id: 'p1', k: 'dep', a: 5, d: day, m: 'x' }] };
  let doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], inv: [], users: [], data: { t1: { rooms: [{ id: 'r1', units: ['101', '102'] }], book: [b], cal: {}, guests: [], rs: {}, cat: [{ n: 'Nuoc', p: 25000 }, { n: 'Bia', p: 35000 }], mb: { r: { r1: [{ n: 'Nuoc', q: 2 }, { n: 'Bia', q: 2 }] }, u: {} } } } };
  const as = role => ({ id: 'x' + role, name: 'N ' + role, role, t: 't1', org: role === 'owner' ? 'o1' : null });
  const act = async (role, f) => { const neu = structuredClone(viewFor(as(role), doc)); f(neu.data.t1); doc = await mergeFrom(as(role), doc, neu); return doc.data.t1; };
  const line = (d, n) => d.book[0].svc.filter(l => l.mb && l.n === n), chk = (id, it, u = '101') => ({ id, t: Date.now(), d: day, u, b: 'b1', by: 'forged', it });
  const v = JSON.stringify(viewFor(as('hk'), doc)); assert.ok(!/Khach Mau|0900000000|1000000/.test(v)); assert.ok(!('chk' in viewFor(as('viewer'), doc).data.t1) || !viewFor(as('viewer'), doc).data.t1.chk.length);
  let d = await act('front', x => { x.msg = [{ id: 'm1', t: Date.now(), u: '101', by: 'forged', r: 'hk', k: 'chk', x: 'zz' }]; });
  assert.deepEqual([d.msg[0].by, d.msg[0].r, d.msg[0].x], ['N front', 'front', '']); assert.ok(viewFor(as('hk'), doc).data.t1.ev.some(e => e.k === 'msg'));
  // prices and charges come from the server, the request is closed by the check
  d = await act('hk', x => { x.book[0].total = 1; x.book[0].svc = []; x.chk = [chk('c1', [{ n: 'Nuoc', q: 2 }, { n: 'Unknown', q: 5 }])]; });
  assert.deepEqual(line(d, 'Nuoc'), [{ d: day, n: 'Nuoc', p: 25000, q: 2, mb: 1, u: '101', hq: 2 }]); assert.equal(d.book[0].total, 1000000); assert.equal(d.book[0].svc.length, 2); assert.ok(d.msg[0].ok); assert.equal(d.chk[0].by, 'N hk');
  for (const r of ['front', 'owner']) assert.ok(viewFor(as(r), doc).data.t1.ev.some(e => e.k === 'chk' && e.x === 'Nuoc ×2'));
  // the same check sent twice, then a second look the same day: replaced, not added
  d = await act('hk', x => { x.chk = [chk('c1', [{ n: 'Nuoc', q: 2 }])]; }); assert.equal(line(d, 'Nuoc')[0].q, 2); assert.equal(d.chk.length, 1);
  d = await act('hk', x => { x.chk = [chk('c2', [{ n: 'Nuoc', q: 3 }]), ...x.chk]; }); assert.equal(line(d, 'Nuoc').length, 1); assert.equal(line(d, 'Nuoc')[0].q, 3);
  // the front desk entered beer first; housekeeping reports the same beer: still one line
  d = await act('front', x => { x.book[0].svc.push({ d: day, n: 'Bia', p: 35000, q: 2, mb: 1, u: '101', fq: 2, hq: 9 }); }); assert.equal(line(d, 'Bia')[0].hq, undefined);
  d = await act('hk', x => { x.chk = [chk('c3', [{ n: 'Nuoc', q: 3 }, { n: 'Bia', q: 2 }]), ...x.chk]; }); assert.equal(line(d, 'Bia').length, 1); assert.deepEqual([line(d, 'Bia')[0].q, line(d, 'Bia')[0].hq], [2, 2]);
  // the front desk lowers or removes an item: its number stays, the count is kept for stock
  d = await act('front', x => { x.book[0].svc = x.book[0].svc.filter(l => l.n !== 'Nuoc'); }); assert.deepEqual([line(d, 'Nuoc')[0].q, line(d, 'Nuoc')[0].hq], [0, 3]);
  d = await act('hk', x => { x.chk = [chk('c4', [{ n: 'Nuoc', q: 4 }, { n: 'Bia', q: 2 }]), ...x.chk]; }); assert.deepEqual([line(d, 'Nuoc')[0].q, line(d, 'Nuoc')[0].hq], [0, 4]);
  // duplicate lines from a browser are dropped; empty rooms are refused; after check-out nothing changes on the bill
  d = await act('front', x => { x.book[0].svc.push({ d: day, n: 'Bia', p: 35000, q: 5, mb: 1, u: '101' }); }); assert.equal(line(d, 'Bia').length, 1);
  await assert.rejects(act('hk', x => { x.chk = [chk('c5', [], '102'), ...x.chk]; }), /minibar/);
  doc = structuredClone(doc); Object.assign(doc.data.t1.book[0], { ph: 'out', out: { t: Date.now(), by: 'x' } }); const bill = JSON.stringify(doc.data.t1.book[0].svc);
  d = await act('hk', x => { x.chk = [chk('c6', [{ n: 'Bia', q: 4 }]), ...x.chk]; }); assert.equal(JSON.stringify(d.book[0].svc), bill); assert.equal(d.chk[0].late, 1);
  // notes: text reaches the other side, only that side can mark it as seen
  d = await act('hk', x => { x.msg = [{ id: 'm2', t: Date.now(), u: '101', k: 'n', x: 'Them <b>khan', r: 'owner' }, ...x.msg]; }); assert.equal(d.msg[0].r, 'hk'); assert.ok(!/</.test(d.msg[0].x));
  d = await act('hk', x => { x.msg[0].s = { hk: 1, front: 1, owner: 1 }; }); assert.ok(!d.msg[0].s);
  d = await act('front', x => { x.msg[0].s = { front: Date.now(), owner: 1 }; }); assert.deepEqual(Object.keys(d.msg[0].s), ['front']);      // the owner still has it as new
  d = await act('owner', x => { x.msg[0].s = { ...x.msg[0].s, owner: Date.now() }; }); assert.deepEqual(Object.keys(d.msg[0].s).sort(), ['front', 'owner']);
  // a note from one reaches the other two, never the sender; a minibar request reaches housekeeping only
  const got = (r, id) => viewFor(as(r), doc).data.t1.ev.some(e => e.k === 'msg' && e.x === id), all = ['owner', 'front', 'hk'];
  for (const r of all) { await act(r, x => { x.msg = [{ id: 'n' + r, t: Date.now(), u: '101', k: 'n', x: 'tin ' + r }, ...x.msg]; }); assert.deepEqual(all.filter(q => got(q, 'tin ' + r)), all.filter(q => q !== r)); }
  await act('owner', x => { x.msg = [{ id: 'q1', t: Date.now(), u: '101', k: 'chk' }, ...x.msg]; });
  assert.deepEqual(all.filter(r => viewFor(as(r), doc).data.t1.ev.some(e => e.q === 'chk' && e.u === 'xowner')), ['hk']);
});

test('room price: the front desk stops at the limit (a reason is optional), and every change is recorded', async () => {
  const mk = (id, x = {}) => ({ id, code: 'BK' + id, guest: 'Khach Mau', ci: '2026-12-21', co: '2026-12-23', ch: 'direct', rp: 'bar', st: 'ok', ph: '', total: 2000000, rooms: [{ t: 'r1', u: '101' }], svc: [], cost: [], pay: [], tax: { s: 5, incl: false }, ...x });
  let doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], inv: [], users: [], data: { t1: { rooms: [{ id: 'r1', base: 1000000, units: ['101', '102'] }], book: [mk('b1')], cal: {}, guests: [], rs: {}, rp: [{ id: 'bar', adj: 0, add: 0 }, { id: 'nr', adj: -10, add: 0 }], tax: { svc: 5, vat: 8, vat2: 10, vatFrom: '2027-01-01', incl: false }, hr: { on: 1, b: 2, g: 15, p: { r1: [300000, 50000] } } } } };
  const as = role => ({ id: 'x' + role, name: 'N ' + role, role, t: 't1', org: role === 'owner' ? 'o1' : null });
  const act = async (role, f) => { const neu = structuredClone(viewFor(as(role), doc)); f(neu.data.t1.book[0], neu.data.t1); doc = await mergeFrom(as(role), doc, neu); return doc.data.t1.book[0]; };
  const set = (v, n) => b => { b.total = v; b.pm = true; b.pl = [{ id: 'p' + v, t: 1, by: 'forged', r: 'owner', k: 'ok', a: 5, z: 6, n }, ...(b.pl || [])]; };
  const last = k => viewFor(as(k), doc).data.t1.ev[0] || {};
  await assert.rejects(act('front', b => { b.total = 1; b.pm = true; }), /quá mức/); await assert.rejects(act('front', set(1700000, 'quen')), /quá mức/);
  let b = await act('front', b => { b.total = 1; }); assert.equal(b.total, 2000000);                                   // no flag, no reason: the price table wins
  b = await act('front', set(1850000, 'Khach <quen')); assert.equal(b.total, 1850000); assert.equal(b.bt, 2000000);
  assert.deepEqual([b.pl[0].by, b.pl[0].r, b.pl[0].k, b.pl[0].a, b.pl[0].z, b.pl[0].s], ['N front', 'front', 'set', 2000000, 1850000, 2000000]); assert.ok(Math.abs(Date.now() - b.pl[0].t) < 5000);
  assert.deepEqual([last('owner').k, last('owner').f, last('owner').z], ['px', 2000000, 1850000]);
  await assert.rejects(act('front', set(1700000, 'lan hai')), /quá mức/);                                              // 10% counts from the first price, not from the last one
  b = await act('front', b => { b.pl = []; b.bt = 1; b.tax = { s: 0, incl: true }; }); assert.equal(b.pl.length, 1); assert.equal(b.bt, 2000000); assert.equal(b.tax.s, 5);
  b = await act('front', b => { b.co = '2026-12-25'; }).catch(e => e); assert.match(String(b), /quá mức/);                 // longer stay at the old price
  b = await act('front', b => { b.co = '2026-12-25'; b.total = 3700000 + 278000; b.bt = 4300000; }).catch(e => e); assert.ok(b.total >= 3700000 || /lý do/.test(String(b)));
  // a request changes nothing until the owner answers
  doc.data.t1.book = [mk('b1')]; b = await act('front', b => { b.ask = { id: 'a1', t: 1, by: 'zz', a: 1200000, n: 'Doan 5 phong' }; }); assert.equal(b.total, 2000000); assert.equal(b.ask.by, 'N front'); assert.equal(last('owner').k, 'ask');
  b = await act('front', b => { delete b.ask; b.total = 1200000; b.pm = true; b.pl = [{ id: 'q1', k: 'ok', n: 'x' }]; }).catch(e => e); assert.match(String(b), /quá mức/);
  b = await act('owner', b => { b.total = b.ask.a; b.pm = true; b.pl = [{ id: 'q2', t: Date.now(), k: 'ok', n: b.ask.n }]; delete b.ask; }); assert.equal(b.total, 1200000); assert.equal(b.pl[0].k, 'ok'); assert.ok(!b.ask); assert.equal(last('front').k, 'pok');
  b = await act('front', b => { b.ask = { id: 'a2', a: 5, n: 'nua' }; }); b = await act('owner', b => { delete b.ask; }); assert.equal(b.pl[0].k, 'no'); assert.equal(b.total, 1200000); assert.equal(last('front').k, 'pno');
  // new bookings: a typed price (pm) is kept, otherwise the plan price; hourly terms come from the hotel's settings
  await act('front', (x, d) => { d.book.push(mk('b2', { total: 5, pm: true, rp: 'nr', pl: [{ id: 'zzzzzzzzzzzz' }] }), mk('b3', { total: 1, ph: 'in', hr: { i: Date.now(), b: 9, g: 9, p: [1, 1] } })); });
  const [, b2, b3] = doc.data.t1.book; assert.deepEqual([b2.total, b2.pm, b2.bt, b2.pl[0].k, b2.pl[0].a, b2.pl[0].z, b2.pl[0].by], [5, 1, 5, 'in', 1800000, 5, 'N front']);   // a price typed at creation is kept, the plan price noted assert.deepEqual([b3.total, b3.hr.p, b3.hr.b], [300000, [300000, 50000], 2]);
  await act('front', (x, d) => { d.book = []; }); assert.equal(doc.data.t1.book.length, 3);
  // limit set by the owner, not by the front desk
  await act('front', (x, d) => { d.dc = 90; }); assert.equal(doc.data.t1.dc, undefined); await act('owner', (x, d) => { d.dc = 30; });
  doc.data.t1.book = [mk('b1')]; b = await act('front', set(1400000, 'ok')); assert.equal(b.total, 1400000);
});

test('hotel roles: the owner names them and sets the rights; the server enforces them', async () => {
  const b = { id: 'b1', code: 'BK00001', guest: 'Khach Mau', phone: '0900000000', email: '', note: 'x', ci: '2026-12-20', co: '2026-12-21', ch: 'direct', st: 'ok', ph: '', total: 1000000, pm: true, bt: 1000000, rooms: [{ t: 'r1', u: '101' }], svc: [], cost: [{ n: 'Taxi', a: 5 }], pay: [] };
  let doc = { tenants: [{ id: 't1', org: 'o1' }, { id: 't2', org: 'o2' }], orgs: [], inv: [], users: [{ id: 'own', un: 'own', name: 'O', role: 'owner', org: 'o1' }, { id: 'u1', un: 'user1', name: 'U', role: 'front', t: 't1', status: 'active' }], data: { t1: { rooms: [{ id: 'r1', units: ['101'], base: 1000000 }], book: [b], cal: {}, guests: [{ id: 'g1', name: 'Khach Mau', idn: '1' }], rs: {}, rp: [], cash: [], shift: [] }, t2: { rooms: [], book: [], cal: {} } } };
  const me = id => doc.users.find(u => u.id === id), act = async (id, f) => { const neu = structuredClone(viewFor(me(id), doc)); f(neu.data.t1, neu); doc = await mergeFrom(me(id), doc, neu); return doc.data.t1; };
  const def = structuredClone(RDEF);
  // staff cannot touch the roles, their own role or the bank account
  await act('u1', (d, n) => { d.roles = { ...def, front: { ...def.front, e: ['cfg', 'rates'], m: 1 } }; d.bank = { acc: '1' }; n.users = [{ ...me('u1'), role: 'viewer' }]; });
  assert.ok(!doc.data.t1.roles && !doc.data.t1.bank); assert.equal(me('u1').role, 'front');
  // a new role: sees and edits bookings, no identity papers, no cash, no costs
  let d = await act('own', (x, n) => { x.roles = { ...def, xquay1: { n: ' Quầy <b>', v: ['dash'], e: ['book', 'users', 'stat'], m: 0 } }; n.users.find(u => u.id === 'u1').role = 'xquay1'; });
  assert.deepEqual(d.roles.xquay1, { n: 'Quầy  b', v: ['dash', 'book', 'board'], e: ['book', 'board'] }); assert.equal(me('u1').role, 'xquay1');
  let v = viewFor(me('u1'), doc).data.t1; assert.deepEqual(v.guests, [{ id: 'g1', name: 'Khach Mau' }]); assert.deepEqual(v.book[0].cost, []); assert.equal(needs2fa(me('u1'), doc), false);
  d = await act('u1', x => { x.book[0].guest = 'Moi'; x.guests = [{ id: 'g1', name: 'Hacked', idn: '9' }, { id: 'g2', name: 'Khach 2', phone: '1' }]; x.cash = [{ id: 'c1', d: '2026-12-20', k: 'out', a: 1 }]; x.cal = { 'r1|2026-12-20': { rate: 1 } }; x.rooms[0].base = 1; });
  assert.equal(d.book[0].guest, 'Moi'); assert.deepEqual(d.book[0].cost, b.cost); assert.deepEqual(d.guests.map(g => g.name), ['Khach Mau', 'Khach 2']); assert.equal(d.guests[0].idn, '1'); assert.equal(d.cash.length, 0); assert.deepEqual(d.cal, {}); assert.equal(d.rooms[0].base, 1000000);
  const cut = x => { x.book[0].total = 500000; x.book[0].pl = [{ id: 'p' + Date.now(), n: 'khach quen' }]; };
  await assert.rejects(act('u1', cut), /duyệt/);
  // manager rights lift the price limit (no two-step login for hotel accounts); events carry the name the hotel uses
  await act('own', x => { x.roles.xquay1.m = 1; x.roles.xquay1.n = 'Quản lý ca'; }); assert.equal(needs2fa(me('u1'), doc), false); doc.data.t1.f2 = 1; assert.equal(needs2fa(me('u1'), doc), false); delete doc.data.t1.f2;
  d = await act('u1', cut); assert.equal(d.book[0].total, 500000); assert.equal(d.ev[0].rn, 'Quản lý ca');
  // settings yes, but not the owner's switches
  await act('own', x => { x.roles.xquay1 = { n: 'Cài đặt', v: [], e: ['cfg'] }; });
  d = await act('u1', x => { x.cat = [{ n: 'Nuoc', p: 1 }]; x.dc = 100; x.nd = 1; x.f2 = 0; x.bank = { acc: '1' }; x.book = []; x.roles = {}; });
  assert.equal(d.cat.length, 1); assert.ok(!('dc' in d) && !('f2' in d) && !('bank' in d)); assert.equal(d.book.length, 1); assert.equal(viewFor(me('u1'), doc).data.t1.book.length, 0);
  // statistics without bookings: money, no names
  await act('own', x => { x.roles.xquay1 = { n: 'Kế toán', v: ['stat'], e: [] }; }); v = viewFor(me('u1'), doc).data.t1.book[0]; assert.equal(v.guest + v.phone + v.note, ''); assert.equal(v.total, 500000);
  // a role in use cannot be removed; bad lists are refused; unknown roles may do nothing
  await assert.rejects(act('own', x => { delete x.roles.xquay1; }), /đang có tài khoản/);
  for (const r of [{}, { admin: def.front }, { ...def, xquay1: { n: 'lễ tân', v: ['dash'], e: [] } }, { ...def, xquay1: { n: 'A', v: [], e: [] } }]) await assert.rejects(act('own', x => { x.roles = r; }));
  await assert.rejects(act('own', (x, n) => { n.users.find(u => u.id === 'u1').role = 'xkhong1'; }), /đang có tài khoản/); await assert.rejects(act('own', (x, n) => { n.users.find(u => u.id === 'u1').role = 'admin'; }));
  v = viewFor({ ...me('u1'), role: 'xkhong1' }, doc).data.t1; assert.deepEqual([v.book, v.guests, v.cash, v.ev], [[], [], [], []]);
});

test('rooms with their own dates, plan and price: list price per room, booking dates follow the rooms, checks on the values', async () => {
  const { price } = await import('../src/price.mjs');
  const d = { rooms: [{ id: 'r1', base: 1000000, units: ['101', '102'] }, { id: 'r2', base: 2000000, units: ['201'] }], rp: [{ id: 'bar', adj: 0, add: 0 }, { id: 'nr', adj: -10, add: 0 }], cal: {}, los: [] };
  const b = { ci: '2026-12-21', co: '2026-12-23', rp: 'bar', ch: 'direct', rooms: [{ t: 'r1', ci: '2026-12-21', co: '2026-12-24', rp: 'nr', p: 1 }, { t: 'r2' }] };
  assert.equal(price(d, b), 3 * 900000 + 2 * 2000000);                       // room 1: 3 nights on its own plan, typed price ignored; room 2 follows the booking
  const mk = (rooms, x = {}) => ({ id: 'b1', code: 'BK1', guest: 'K', ci: '2026-12-21', co: '2026-12-23', ch: 'direct', rp: 'bar', st: 'ok', ph: '', total: 4000000, rooms, svc: [], cost: [], pay: [], tax: { s: 0, incl: false }, ...x });
  let doc = { tenants: [{ id: 't1', org: 'o1' }], orgs: [], inv: [], users: [], data: { t1: { ...d, book: [mk([{ t: 'r1', u: '101' }, { t: 'r2', u: '201' }])], guests: [], rs: {}, tax: { svc: 0, vat: 0, vat2: 0, vatFrom: '9999-12-31' } } } };
  const as = role => ({ id: 'x' + role, name: 'N ' + role, role, t: 't1', org: role === 'owner' ? 'o1' : null });
  const act = async (role, f) => { const neu = structuredClone(viewFor(as(role), doc)); f(neu.data.t1.book[0]); doc = await mergeFrom(as(role), doc, neu); return doc.data.t1.book[0]; };
  // the front desk keeps one room a night longer at the plan price: booking dates follow, the price follows the list
  let x = await act('front', b => { b.rooms[0].ci = '2026-12-21'; b.rooms[0].co = '2026-12-24'; b.rooms[1].ci = '2026-12-21'; b.rooms[1].co = '2026-12-23'; b.total = 1; });
  assert.deepEqual([x.ci, x.co, x.total], ['2026-12-21', '2026-12-24', 3 * 1000000 + 2 * 2000000]);
  // a typed price for one room within the limit is kept and recorded; beyond it the owner decides
  x = await act('front', b => { b.rooms[0].p = 950000; b.total = 3 * 950000 + 4000000; b.pm = true; b.pl = [{ id: 'pp1', t: Date.now(), k: 'set', n: '' }]; });
  assert.equal(x.total, 6850000); assert.equal(x.pl[0].k, 'set'); assert.equal(x.rooms[0].p, 950000);
  await assert.rejects(act('front', b => { b.rooms[0].p = 100000; b.total = 300000 + 4000000; b.pl = [{ id: 'pp2', k: 'set' }]; }), /quá mức/);
  // bad values never get in
  for (const f of [b => { b.rooms[0].co = '2026-12-20'; }, b => { b.rooms[0].p = -1; }, b => { b.rooms[0].ov = { x: 1 }; }, b => { b.rooms[0].rp = 'a b'; }])
    await assert.rejects(act('owner', f));
  // an approval request carries the rooms it asks for
  x = await act('front', b => { b.ask = { id: 'ask1', t: Date.now(), a: 4300000, n: '', rm: [{ ...b.rooms[0], p: 100000 }, b.rooms[1]] }; });
  assert.equal(x.ask.rm[0].p, 100000); assert.equal(x.total, 6850000);
});

test('OTA collects what it sold; nights added at the desk are owed by the guest', async () => {
  const { owed } = await import('../src/auth.mjs');
  const d = { tax: { svc: 0, vat: 0, vat2: 0, vatFrom: '9999', incl: true }, ch: { agoda: { col: 'ota' }, booking: { col: 'prop' } } };
  const b = { ch: 'agoda', total: 3000000, oa: 2000000, co: '2027-01-02', svc: [{ p: 100000, q: 1 }], pay: [{ k: 'pay', a: 400000, m: 'Tiền mặt' }, { k: 'pay', a: 1800000, m: 'OTA thu hộ' }] };
  assert.equal(owed(d, b), 700000);
  assert.equal(owed(d, { ...b, oa: undefined }), -300000);
  assert.equal(owed(d, { ...b, ch: 'booking' }), 3100000 - 2200000);
});
