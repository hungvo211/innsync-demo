// End to end: the real CMS code (index.html) <-> Innsync server <-> mock Channex.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startMock } from './mock-channex.mjs';
import { makeClient } from '../src/channex.mjs';
import { openStore } from '../src/store.mjs';
import { makeService } from '../src/service.mjs';
import { createApp } from '../src/app.mjs';

let mock, store, app, base, token, ctx, pid;
const SECRET = 'whsec-e2e';

before(async () => {
  mock = await startMock();
  const cfg = { adminToken: 'adm', webhookSecret: SECRET, publicUrl: '', corsOrigin: '*' };
  store = openStore(':memory:', 'e2e-data-key-with-enough-length');
  app = createApp({ store, service: makeService({ store, client: makeClient({ key: 'test-key', base: mock.base }), config: cfg }), config: cfg });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;

  // load the real CMS in a sandbox with a stubbed DOM
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  // index.html is a bilingual bundle: the app source sits in a text/plain block that a small loader runs
  const code = html.match(/<script type="text\/plain" id="src-vi">([\s\S]*?)<\/script>/)[1];
  const el = { innerHTML: '', value: '', textContent: '', className: '' };
  globalThis.document = { documentElement: { lang: '', style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {} }, querySelector: () => el, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {}, appendChild() {}, click() {}, remove() {} }), body: { appendChild() {} } };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.window = { crypto: globalThis.crypto };
  const si = globalThis.setInterval; globalThis.setInterval = (f, t) => { const h = si(f, t); h.unref?.(); return h; };
  ctx = (0, eval)('(async()=>{' + code + `
    S.cur='u1';ctx();
    return {S:()=>S,T:()=>T,exec:(f)=>f(),ctx,cxPush,cxPull,cxTest,cxApply,cxDays,cap,booked,cell,CXC,fmt,D0,dayAdd,CHS,rpPrice,cxOn,setDays:(a,b,p,pm='abs')=>{XS={t:'price',a,b,w:1,f:{p},pm};xGo();const open=!!XS;XS=null;return !open}};
  })()`);
  ctx = await ctx;
  const T = ctx.T();
  // provision the same rooms/plans the CMS has
  const link = await fetch(base + '/admin/tenants', { method: 'POST', headers: { Authorization: 'Bearer adm', 'Content-Type': 'application/json' }, body: JSON.stringify({
    id: 'sunrise', name: 'Sunrise E2E', currency: 'VND',
    rooms: T.rooms.map(r => ({ id: r.id, title: r.name, count: r.total, adults: 2, base: r.base })),
    plans: T.rp.map(p => ({ id: p.id, title: p.name, adj: p.adj, add: p.add })) }) }).then(r => r.json());
  token = link.token; pid = link.channexPropertyId;
  ctx.CXC().url = base; ctx.CXC().token = token;
});
after(() => { app.close(); mock.close(); store.close(); });

test('CMS detects that the server is configured and status works', async () => {
  assert.equal(ctx.cxOn(), true);
  await ctx.cxTest();
  assert.match(ctx.CXC().last, /Kết nối tốt/);
});

test('CMS pushes real availability and plan-aware rates to Channex', async () => {
  const T = ctx.T();
  await ctx.cxPush(true);
  assert.equal(ctx.CXC().err, '');
  assert.equal(T.dirty, 0);
  const d0 = ctx.fmt(ctx.D0);
  const r1 = T.rooms[0];
  const av = mock.st.av.find(v => v.date === d0 && v.room_type_id === store.maps('sunrise').room[r1.id]);
  assert.equal(av.availability, Math.max(0, ctx.cap(r1, d0) - ctx.booked(r1.id, d0)));
  const rp = id => store.maps('sunrise').plan[`${r1.id}|${id}`];
  const bar = mock.st.rs.filter(v => v.rate_plan_id === rp('bar') && v.date === d0).pop();
  const nr = mock.st.rs.filter(v => v.rate_plan_id === rp('nr') && v.date === d0).pop();
  assert.equal(Number(bar.rate), ctx.rpPrice(r1.id, d0, 'bar'));
  assert.equal(Number(nr.rate), ctx.rpPrice(r1.id, d0, 'nr'));
  assert.ok(Number(nr.rate) < Number(bar.rate));
});

test('CMS refuses invalid prices before they can reach Channex', async () => {
  const T = ctx.T(), k = ctx.dayAdd(ctx.fmt(ctx.D0), 3), r = T.rooms[0];
  const before = ctx.cell(r, k).rate;
  const k2 = ctx.dayAdd(k, 2), keep = JSON.stringify(T.cal), dirty = T.dirty;
  for (const bad of ['-100', '0,5', '200000', 'abc', '']) assert.equal(ctx.setDays([r.id, k], [r.id, k2], bad), false, bad);
  assert.equal(ctx.setDays([r.id, k], [r.id, k2], '95', 'down'), false);
  assert.equal(JSON.stringify(T.cal), keep); assert.equal(ctx.cell(r, k).rate, before);
  // a valid price reaches every selected day, and only those
  const next = ctx.cell(r, ctx.dayAdd(k, 3)).rate;
  assert.equal(ctx.setDays([r.id, k2], [r.id, k], '1.250'), true);
  for (const i of [0, 1, 2]) assert.equal(ctx.cell(r, ctx.dayAdd(k, i)).rate, 1250000);
  assert.equal(ctx.cell(r, ctx.dayAdd(k, 3)).rate, next);
  ctx.T().cal = JSON.parse(keep); ctx.T().dirty = dirty;
});

test('weekend price: off unless the hotel switches it on, same sum in app and server', async () => {
  const { price } = await import('../src/price.mjs'), T = ctx.T(), r = T.rooms[0], was = T.we, cal = T.cal, b = { ci: '2026-12-21', co: '2026-12-28', rooms: [{ t: r.id }], rp: 'bar', ch: 'booking' };
  const app = () => [0, 1, 2, 3, 4, 5, 6].reduce((a, i) => a + ctx.cell(r, ctx.dayAdd(b.ci, i)).rate, 0);
  T.cal = {}; delete T.we; assert.equal(app(), r.base * 7); assert.equal(price(T, b), app());
  T.we = { on: 1, d: [5, 6, 0], p: 20 }; T.cal = { [r.id + '|2026-12-26']: { rate: 900000 } };
  assert.equal(ctx.cell(r, '2026-12-25').rate, Math.round(r.base * 1.2 / 1000) * 1000); assert.equal(ctx.cell(r, '2026-12-26').rate, 900000); assert.equal(ctx.cell(r, '2026-12-24').rate, r.base);
  assert.equal(price(T, b), app()); T.we.on = 0; assert.equal(ctx.cell(r, '2026-12-25').rate, r.base);
  T.cal = cal; if (was) T.we = was; else delete T.we;
});

test('inbound new booking from Channex becomes a CMS booking with rooms assigned', async () => {
  const T = ctx.T(), n0 = T.book.length, maps = store.maps('sunrise');
  const rt = maps.room['r2'], rpBar = maps.plan['r2|bar'];
  const ci = ctx.dayAdd(ctx.fmt(ctx.D0), 20), co = ctx.dayAdd(ctx.fmt(ctx.D0), 22);
  const rev = mock.st.addRevision(pid, { ota_name: 'Agoda', ota_reservation_code: 'AGD-777', arrival_date: ci, departure_date: co, amount: '5200000.00',
    rooms: [{ room_type_id: rt, rate_plan_id: rpBar, days: { [ci]: '2600000.00' }, occupancy: { adults: 2 } }] });
  const free0 = ctx.cap(T.rooms[1], ci) - ctx.booked('r2', ci);
  const n = await ctx.cxPull(false);   // manual pull: asks the server to read the Channex feed first
  assert.equal(n, 1);
  assert.equal(T.book.length, n0 + 1);
  const b = T.book.at(-1);
  assert.equal(b.ota, 'AGD-777'); assert.equal(b.ch, 'agoda'); assert.equal(b.guest, 'Nguyen Van A');
  assert.equal(b.ci, ci); assert.equal(b.co, co); assert.equal(b.total, 5200000); assert.equal(b.pm, true);
  assert.equal(b.rooms.length, 1); assert.ok(b.rooms[0].u, 'a physical room is assigned'); assert.match(b.code, /^BK\d{5}$/);
  assert.equal(ctx.cap(T.rooms[1], ci) - ctx.booked('r2', ci), free0 - 1);          // inventory reduced
  assert.equal(store.pending('sunrise').length, 0);                                // marked applied on the server
  assert.ok(T.dirty > 0);                                                          // new availability must be pushed back
  assert.equal(await ctx.cxPull(false), 0);                                        // no duplicate on next pull
  assert.equal(T.book.length, n0 + 1);
  ctx.rev = rev;
});

test('modification updates the same booking, cancellation releases the rooms', async () => {
  const T = ctx.T(), b = T.book.at(-1), n = T.book.length, a = ctx.rev.attributes;
  const co2 = ctx.dayAdd(a.arrival_date, 3);
  mock.st.addRevision(pid, { booking_id: a.booking_id, status: 'modified', ota_name: 'Agoda', ota_reservation_code: 'AGD-777', arrival_date: a.arrival_date, departure_date: co2, amount: '7800000.00', rooms: a.rooms });
  await ctx.cxPull(false);
  assert.equal(T.book.length, n); assert.equal(b.co, co2); assert.equal(b.total, 7800000);
  const free = ctx.cap(T.rooms[1], a.arrival_date) - ctx.booked('r2', a.arrival_date);
  mock.st.addRevision(pid, { booking_id: a.booking_id, status: 'cancelled', ota_name: 'Agoda', ota_reservation_code: 'AGD-777', arrival_date: a.arrival_date, departure_date: co2, amount: '7800000.00', rooms: a.rooms });
  await ctx.cxPull(false);
  assert.equal(b.st, 'x');
  assert.equal(ctx.cap(T.rooms[1], a.arrival_date) - ctx.booked('r2', a.arrival_date), free + 1);
});

test('booking with an unmapped room is kept for manual handling, not silently applied', async () => {
  const T = ctx.T(), n = T.book.length;
  mock.st.addRevision(pid, { rooms: [{ room_type_id: 'unknown', rate_plan_id: 'unknown', days: { '2027-02-10': '1.00' }, occupancy: { adults: 1 } }] });
  await ctx.cxPull(false);
  assert.equal(T.book.length, n);
  assert.equal(store.pending('sunrise').length, 1);
  assert.ok(T.log.some(l => l.includes('cần xử lý tay')));
});

test('hostile guest data from the channel is neutralised before it reaches the CMS', async () => {
  const T = ctx.T(), maps = store.maps('sunrise');
  store.db.prepare('DELETE FROM revisions').run();
  const ci = ctx.dayAdd(ctx.fmt(ctx.D0), 30), co = ctx.dayAdd(ctx.fmt(ctx.D0), 31);
  mock.st.addRevision(pid, { customer: { name: '<img src=x onerror=alert(1)>', surname: "A'\"", mail: 'x@y.z' }, ota_reservation_code: 'XSS-1', arrival_date: ci, departure_date: co,
    rooms: [{ room_type_id: maps.room['r1'], rate_plan_id: maps.plan['r1|bar'], days: { [ci]: '1200000.00' }, occupancy: { adults: 1 } }] });
  await ctx.cxPull(false);
  const b = T.book.at(-1);
  assert.ok(!/[<>"'&]/.test(b.guest), b.guest);
});
