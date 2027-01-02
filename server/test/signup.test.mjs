import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';
import { amount, choose, payable, today } from '../src/plans.mjs';
import { mergeFrom, viewFor } from '../src/auth.mjs';

const H = { prop: 'Nha nghi Mau', type: 'Homestay', city: 'Da Lat', region: 'Miền Nam', rooms: 12, plan: 'basic', cycle: 'Năm', name: 'Chu Mau', phone: '0900 000 001', email: 'chu@example.com', un: 'chumau', pw: 'mat-khau-9', terms: true };
async function boot(doc = {}) {
  const st = sqliteState(':memory:'); await st.put(0, JSON.stringify({ tenants: [], orgs: [], users: [{ id: 'adm', un: 'admin1', name: 'A', role: 'admin', t: '*', status: 'active' }], data: {}, inv: [], nd: 1, ...doc }));
  const app = createApp({ store: null, service: null, state: st, config: { corsOrigin: '*', channexKey: '', webRoot: '.', dataKey: 'k'.repeat(40) } }); await new Promise(r => app.listen(0, r));
  const url = `http://127.0.0.1:${app.address().port}`, post = (p, b, h = {}) => fetch(url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) });
  return { st, url, post, doc: async () => JSON.parse((await st.get()).doc), end: async () => { app.close(); await st.close(); } };
}

test('a hotel signs up by itself: checks, own data only, two-step login next', async () => {
  const s = await boot();
  assert.equal((await (await fetch(s.url + '/api/state')).json()).su, true); assert.equal((await (await fetch(s.url + '/api/signup')).json()).plans.pro.p, 1390000);
  for (const [k, v] of [['prop', ''], ['rooms', 0], ['rooms', 51], ['plan', 'constructor'], ['phone', 'abc'], ['email', 'x'], ['un', 'a b'], ['pw', '12345678'], ['pw', 'chumau'], ['terms', false]]) assert.equal((await s.post('/api/signup', { ...H, [k]: v })).status, 400, k);
  assert.equal((await s.post('/api/signup', H, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.post('/api/signup', { ...H, website: 'x' })).status, 200); assert.equal((await s.doc()).tenants.length, 0);
  const r = await s.post('/api/signup', { ...H, role: 'admin', status: 'active', price: 1 }); assert.equal(r.status, 200); const ck = r.headers.get('set-cookie'); assert.match(ck, /HttpOnly/);
  const d = await s.doc(), t = d.tenants[0], u = d.users.find(x => x.un === 'chumau'), o = d.orgs[0];
  assert.deepEqual([u.role, u.org, t.org, t.status, t.price, t.paidTo, o.tos.v], ['owner', o.id, o.id, 'trial', null, today(30), '2026-12-17.2']); assert.ok(!JSON.stringify(d).includes(H.pw)); assert.equal(d.data[t.id].rooms[0].units.length, 12);
  const me = await fetch(s.url + '/api/state', { headers: { Cookie: ck.split(';')[0] } }); assert.equal((await me.json()).dpa, true);   // no two-step login asked at sign-up
  for (const b of [H, { ...H, un: 'khac1' }, { ...H, email: 'b@example.com' }]) assert.equal((await s.post('/api/signup', b)).status, 400);
  await s.end();
  const c = await boot({ pf: { open: 0 } }); assert.equal((await (await fetch(c.url + '/api/state')).json()).su, false); assert.equal((await c.post('/api/signup', H)).status, 403); await c.end();
});

test('at most three new accounts per address and day', async () => {
  const s = await boot(), n = i => ({ ...H, un: 'chumau' + i, email: `c${i}@example.com` }); for (const i of [1, 2, 3]) assert.equal((await s.post('/api/signup', n(i))).status, 200);
  assert.equal((await s.post('/api/signup', n(4))).status, 429); assert.equal((await s.doc()).tenants.length, 3); await s.end();
});

test('prices, plan changes and payment requests', async () => {
  const { signUp, subApi } = await import('../src/plans.mjs'), doc = { tenants: [], orgs: [], users: [], data: {}, inv: [] }, me = await signUp(doc, H), t = doc.tenants[0];
  const T = (plan, cycle) => choose({ status: 'trial', paidTo: '2027-01-10', plan, cycle, price: null }, plan, cycle);
  assert.equal(amount(doc, T('basic', 'Quý'), 12), Math.round(249000 * 3 * 1.2)); assert.equal(amount(doc, T('connect', 'Quý'), 15), Math.round(575000 * 3 * 1.2)); assert.equal(amount(doc, T('resort', 'Quý'), 120), Math.round((2990000 + 70 * 35000 + 20 * 25000) * 3 * 1.2));
  assert.equal(amount(doc, T('basic', 'Tháng'), 12), Math.round(249000 * 3 * 1.2));                 // customers still on the old monthly term renew by the quarter
  assert.equal(amount(doc, T('basic', 'Năm'), 12), 249000 * 12);   // yearly: 12 × the listed price; the bonus months lengthen the term instead
  assert.throws(() => subApi(doc, { ...me, role: 'front' }, { op: 'plan', t: t.id }), e => e.status === 403); assert.throws(() => subApi(doc, { ...me, org: 'x' }, { op: 'plan', t: t.id }), e => e.status === 403);
  subApi(doc, me, { op: 'plan', t: t.id, plan: 'pro', cycle: 'Quý' }); assert.deepEqual([t.plan, t.cycle, t.dc], ['pro', 'Quý', 0]);
  // no payments before the company is entered
  assert.throws(() => subApi(doc, me, { op: 'pay', t: t.id }), e => e.status === 403); doc.pf = { bank: { bin: '970436', acc: '123456789', nm: 'CONG TY MAU' }, co: { name: 'Cong ty Mau' } }; assert.equal(payable(doc), false); assert.ok(!viewFor(me, doc).pf);
  doc.pf.who = 'p'; assert.equal(payable(doc), true); assert.equal(viewFor(me, doc).pf.who, 'p'); doc.pf.co.tax = '12'; assert.equal(payable(doc), false); doc.pf.who = 'c';
  doc.pf.co.tax = '0123456789'; assert.equal(payable(doc), true); assert.equal(viewFor(me, doc).pf.bank.acc, '123456789'); assert.ok(!viewFor({ id: 's', role: 'front', t: t.id }, doc).pf);
  const { pay } = subApi(doc, me, { op: 'pay', t: t.id, plan: 'pro', cycle: 'Năm', amt: 1 }); assert.equal(pay.amt, amount(doc, choose(t, 'pro', 'Năm'), 12)); assert.match(pay.ref, /^IS[A-Z2-9]{7}$/); assert.equal(t.cycle, 'Quý');
  subApi(doc, me, { op: 'sent', id: pay.id }); assert.throws(() => subApi(doc, me, { op: 'pay', t: t.id }), e => e.status === 409);
  // an owner cannot confirm the payment, change the price or the plan through the normal save
  const neu = structuredClone(viewFor(me, doc)); neu.pays[0].st = 'ok'; neu.tenants[0].status = 'active'; neu.tenants[0].price = 1; neu.pf.bank.acc = '999999999'; const out = await mergeFrom(me, doc, neu);
  assert.deepEqual([out.pays[0].st, out.tenants[0].status, out.tenants[0].price, out.pf.bank.acc], ['sent', 'trial', null, '123456789']);
  assert.equal(subApi(doc, me, { op: 'add', ...H, prop: 'Co so 2' }).t, doc.tenants[1].id); assert.equal(viewFor(me, doc).tenants.length, 2);
  const big = structuredClone(viewFor(me, doc)); big.data[t.id].log = ['x'.repeat(21e5)]; await assert.rejects(mergeFrom(me, doc, big), e => e.status === 413);
});

test('payments: admins hear about a reported transfer, the owner about the result', async () => {
  const { makePush } = await import('../src/push.mjs'), got = [];
  const push = makePush({ secret: 'k', contact: 'https://x.vn', state: { subs: { of: async ids => ids.map(uid => ({ uid, endpoint: uid, sub: JSON.stringify({ endpoint: uid, lang: 'vi' }) })) } }, send: async (s, b) => { got.push([s.endpoint, JSON.parse(b).title]); } });
  const doc = st => ({ tenants: [{ id: 't1', name: 'A', org: 'o1' }], users: [{ id: 'adm', role: 'admin' }, { id: 'own', role: 'owner', org: 'o1' }, { id: 'oth', role: 'owner', org: 'o2' }, { id: 'f', role: 'front', t: 't1' }], pays: [{ id: 'p1', t: 't1', amt: 5, ref: 'IS1', st }] });
  await push.paid([{ id: 'p1', st: 'new' }], doc('sent')); await push.paid([{ id: 'p1', st: 'sent' }], doc('sent')); await push.paid([{ id: 'p1', st: 'sent' }], doc('ok')); await push.paid([{ id: 'p1', st: 'sent' }], doc('no'));
  assert.deepEqual(got.map(x => x[0]), ['adm', 'own', 'own']); assert.match(got[1][1], /đã nhận/); assert.match(got[2][1], /chưa tìm thấy/);
});

test('data processing agreement: self sign-up waits for it, records cannot be changed by a save', async () => {
  const { DPA_V } = await import('../src/dpa.mjs'), { createHmac } = await import('node:crypto'), s = await boot();
  const ck = (await s.post('/api/signup', H)).headers.get('set-cookie').split(';')[0], C = { Cookie: ck }, get = p => fetch(s.url + p, { headers: C });
  // no two-step login for hotel owners; the agreement comes first
  assert.equal((await s.post('/api/2fa', { op: 'start' }, C)).status, 403);
  let r = await get('/api/state'); assert.equal(r.status, 403); assert.deepEqual(await r.json(), { dpa: true, owner: true, error: 'Cần đồng ý thỏa thuận xử lý dữ liệu' });
  assert.equal((await get('/api/hist')).status, 403);
  const g = await (await get('/api/dpa')).json(); assert.equal(g.v, DPA_V); assert.equal(g.need, true); assert.match(g.html, /Nha nghi Mau/); assert.match(g.html, /đang thành lập doanh nghiệp/);
  const B = { v: DPA_V, name: 'Ho kinh doanh <b>Mau</b>', tax: '', addr: '12 Duong Hoa, Da Lat', rep: 'Chu Mau', title: 'Chủ hộ', auth: true, ok: true };
  for (const [k, v] of [['ok', false], ['addr', ''], ['title', ''], ['tax', '12'], ['v', '2000-01-01']]) assert.notEqual((await s.post('/api/dpa', { ...B, [k]: v }, C)).status, 200, k);
  assert.equal((await s.post('/api/dpa', B, C)).status, 200);
  r = await get('/api/state'); assert.equal(r.status, 200); const j = await r.json(), o = j.doc.orgs[0];
  assert.deepEqual(o.ctr.map(c => [c.k, c.v]), [['dpa', DPA_V]]); assert.equal(o.tos.v, '2026-12-17.2'); assert.equal(o.addr, '12 Duong Hoa, Da Lat'); assert.match(o.ctr[0].h, /^[0-9a-f]{64}$/);
  const one = await (await get('/api/dpa?i=0')).json(); assert.match(one.html, /Ho kinh doanh &lt;b&gt;Mau&lt;\/b&gt;/); assert.ok(!one.html.includes('<b>Mau'));
  // a save from the browser cannot remove or rewrite the record
  const nd = structuredClone(j.doc); nd.orgs[0].ctr = []; nd.orgs[0].tos = { v: 'x' };
  assert.equal((await fetch(s.url + '/api/state', { method: 'PUT', headers: { ...C, 'Content-Type': 'application/json' }, body: JSON.stringify({ v: j.v, doc: nd }) })).status, 200);
  const d1 = await s.doc(); assert.equal(d1.orgs[0].ctr.length, 1); assert.equal(d1.orgs[0].tos.v, '2026-12-17.2');
  // a second signature of the same version does not add a record; owners created by Innsync are not stopped
  assert.equal((await s.post('/api/dpa', B, C)).status, 200); assert.equal((await s.doc()).orgs[0].ctr.length, 1);
  const { needDpa } = await import('../src/dpa.mjs'); d1.orgs.push({ id: 'o2', name: 'Cu' }); assert.equal(needDpa({ role: 'owner', org: 'o2' }, d1), false);
  assert.equal(needDpa({ role: 'front', t: d1.tenants[0].id }, { ...d1, orgs: [{ ...d1.orgs[0], ctr: [] }] }), true); assert.equal(needDpa({ role: 'admin' }, d1), false);
  void createHmac; await s.end();
});

test('forgot password: a request for the owner or Innsync, same answer for unknown names, cleared by a new password', async () => {
  const s = await boot(); try { assert.equal((await s.post('/api/signup', H)).status, 200);
  const d0 = await s.doc(), own = d0.users.find(x => x.un === 'chumau');
  for (const un of ['chumau', 'khongco', 'x']) { const r = await s.post('/api/forgot', { un }); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true }); }
  assert.equal((await s.post('/api/forgot', { un: 'chumau' }, { Origin: 'https://evil.example' })).status, 403);
  let d = await s.doc(); const t1 = d.users.find(x => x.id === own.id).fpw; assert.ok(t1 > 0); assert.equal(d.users.filter(x => x.fpw).length, 1);
  await s.post('/api/forgot', { un: 'chumau' }); d = await s.doc(); assert.equal(d.users.find(x => x.id === own.id).fpw, t1);   // asked again soon: no new alert
  // the admin sees the request; a browser cannot set or clear it; a new password set by the admin clears it
  const A = d.users.find(x => x.id === 'adm'); assert.equal(viewFor(A, d).users.find(x => x.id === own.id).fpw, t1);
  const keep = await mergeFrom(A, d, { ...d, users: d.users.map(u => u.id === own.id ? { ...u, fpw: 0, ph: 1 } : u) }); assert.equal(keep.users.find(x => x.id === own.id).fpw, t1);
  const reset = await mergeFrom(A, d, { ...d, users: d.users.map(u => u.id === own.id ? { ...u, ph: 'a'.repeat(64) } : u) }), r = reset.users.find(x => x.id === own.id);
  assert.equal(r.fpw, undefined); assert.equal(r.must, 1);
  } finally { await s.end(); }
});

// payment terms and offers are data the admin edits; every payment uses the same rules
test('terms and offers: bonus months, discounts, offers the admin gives, limits', async () => {
  const { quote, publicOffer, offers } = await import('../src/plans.mjs'), doc = { tenants: [], users: [], data: {} };
  const t = { status: 'trial', paidTo: '2027-01-31', plan: 'connect', cycle: 'Năm', price: null };
  const q = (x, c, day, n = 15) => quote(doc, x, 'connect', c, n, day);
  // defaults: 1 year gives 2 months, 2 years 6, one more from 01/01 to 31/03 and from 01/10 to 31/12 for new customers; monthly +20%, no offers
  assert.deepEqual([q(t, 'Năm', '2027-01-05').use, q(t, 'Năm', '2027-05-05').use, q(t, '2 năm', '2027-11-05').use, q(t, '2 năm', '2027-05-05').use], [15, 14, 31, 30]);
  assert.deepEqual([q(t, 'Năm', '2027-01-05').amt, q(t, '2 năm', '2027-01-05').amt, q(t, 'Quý', '2027-01-05').amt, q(t, 'Quý', '2027-01-05').use], [6900000, 13800000, 2070000, 3]);   // a quarter gets no season month
  assert.equal(q(t, 'Năm', '2027-01-05').to, '2028-04-30');                                        // 31/01 + 15 months, clamped to the month's last day
  // renewing the same term: 1 month (1 year), and the season month is for new customers only
  assert.deepEqual([q({ ...t, status: 'active' }, 'Năm', '2027-01-05').gift, q({ ...t, status: 'active', cycle: '2 năm' }, '2 năm', '2027-05-05').gift], [1, 4]);
  // offers the admin gives one customer: switching (up to 3 months) and group (−10%) are one group, the best counts; referral adds up
  assert.equal(offers(doc, t, 'connect', 'Năm', '2027-05-05').length, 0);
  const g = { ...t, pg: [{ id: 'chuyen', v: 2 }, { id: 'gioithieu' }] }; assert.deepEqual([q(g, 'Năm', '2027-05-05').gift, q(g, 'Năm', '2027-05-05').amt], [5, 6900000]);
  const g2 = { ...t, pg: [{ id: 'chuyen', v: 9 }] }; assert.equal(q(g2, 'Năm', '2027-05-05').gift, 5);  // a value above the offer's maximum is capped at it
  // the admin changes the data: a new 20% off the first 6 months of yearly Connect, the 2-year term gets 8 months
  doc.promos = [{ id: 'he', n: 'Hè', on: 1, from: '2027-06-01', to: '2027-08-31', k: 'p', v: 20, m: 6, cy: ['Năm'], pl: ['connect'], nw: 0, auto: 1, g: '' }];
  doc.terms = [{ k: 'Tháng', n: 'Trả tháng', pay: 1, sur: 25, gift: 0, rg: 0, pr: 0 }, { k: 'Năm', n: 'Trả 1 năm', pay: 12, sur: 0, gift: 2, rg: 1, pr: 1 }, { k: '2 năm', n: 'Trả 2 năm', pay: 24, sur: 0, gift: 8, rg: 4, pr: 1 }];
  assert.deepEqual([q(t, 'Năm', '2027-07-01').amt, q(t, 'Năm', '2027-07-01').use, q(t, 'Năm', '2027-09-01').amt, q(t, '2 năm', '2027-07-01').use, q(t, 'Tháng', '2027-07-01').amt, q(t, 'Quý', '2027-07-01').use], [575000 * 6 * .8 + 575000 * 6, 14, 6900000, 32, Math.round(575000 * 3 * 1.25), 3]);   // a saved monthly term became the quarter
  assert.equal(quote(doc, t, 'basic', 'Năm', 15, '2027-07-01').amt, 249000 * 12);                  // only for the plans it names
  // limits: free months never above the share of months paid, and never below the plan's floor price on average
  doc.pcap = 10; assert.equal(q(t, '2 năm', '2027-07-01').gift, 2); doc.pcap = 50;
  doc.plans = { connect: { p: 450000, inc: 10, r: 25000, r2: 25000, s: 99, c: 99, mx: 80, fl: 520000 } }; doc.pv = 5; assert.equal(q(t, 'Năm', '2027-09-01').gift, 1); delete doc.plans; delete doc.pv;
  // what the website and the sign-up page see: running offers that apply by themselves, no floor prices, no offers given by hand
  doc.promos.push({ id: 'tay', n: 'x', on: 1, k: 'm', v: 1, cy: ['Năm'], auto: 0 }); doc.plans = { connect: { p: 1, inc: 1, r: 1, r2: 1, s: 1, c: 1, mx: 1, fl: 9 } };
  const P = publicOffer(doc); assert.deepEqual([P.promos.map(p => p.id), P.plans.connect.fl, P.terms.length], [['he'], undefined, 3]);
});

test('a yearly payment buys the months paid plus the bonus months; only the admin edits terms and offers', async () => {
  const { signUp, subApi } = await import('../src/plans.mjs'), doc = { tenants: [], orgs: [], users: [], data: {}, inv: [], pf: { who: 'p', co: { name: 'A' }, bank: { bin: '970436', acc: '123456789', nm: 'A' } } }, me = await signUp(doc, H), t = doc.tenants[0];
  const { pay } = subApi(doc, me, { op: 'pay', t: t.id, plan: 'connect', cycle: '2 năm' }); const mon = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
  assert.deepEqual([pay.cycle, pay.pay, pay.gift, mon(pay.from, pay.to), pay.amt], ['2 năm', 24, pay.gift, 24 + pay.gift, 450000 * 24 + 2 * 25000 * 24]);
  assert.ok(pay.gift === 6 || pay.gift === 7);
  const neu = structuredClone(viewFor(me, doc)); neu.promos = [{ id: 'x', n: 'x', on: 1, k: 'p', v: 50, cy: ['Năm'], auto: 1 }]; neu.terms = []; neu.pcap = 100;
  const out = await mergeFrom(me, doc, neu); assert.deepEqual([out.promos, out.terms, out.pcap], [undefined, undefined, undefined]);
});

test('a plan list saved with older defaults takes the current price list; the admin\'s own plans stay', async () => {
  const { plansOf, PV } = await import('../src/plans.mjs');
  const old = { basic: { p: 244000, inc: 20, r: 12000, s: 3, c: 0, mx: 30 }, connect: { p: 795000, inc: 10, r: 25000, s: 5, c: 3, mx: 40 }, vip: { p: 5000000, inc: 50, r: 0, s: 99, c: 99, mx: 0 } };
  const a = plansOf({ plans: old, pv: 4 });
  assert.deepEqual([a.basic.p, a.basic.mx, a.connect.p, a.connect.mx, a.pro.p, a.vip.p], [249000, 50, 450000, 80, 1390000, 5000000]);
  const b = plansOf({ plans: old, pv: PV }); assert.equal(b.basic.p, 244000);                  // saved with the current defaults: the admin's edits count
  assert.equal(plansOf({}).basic.p, 249000);
});
