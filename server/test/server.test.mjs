import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMock } from './mock-channex.mjs';
import { makeClient } from '../src/channex.mjs';
import { openStore } from '../src/store.mjs';
import { makeService } from '../src/service.mjs';
import { createApp } from '../src/app.mjs';

let mock, store, app, base, cfg;
const J = async (method, path, body, token) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const SECRET = 'whsec-test';
const hook = (body, secret = SECRET) => fetch(base + '/webhooks/channex', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Channex-Webhook-Secret': secret }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: await r.json() }));
const LINK = { id: 'sunrise', name: 'Sunrise Test', currency: 'VND', rooms: [{ id: 'r1', title: 'Deluxe', count: 6, adults: 2, base: 1200000 }, { id: 'r2', title: 'Suite', count: 3, adults: 3, base: 2500000 }], plans: [{ id: 'bar', title: 'BAR', adj: 0, add: 0 }, { id: 'nr', title: 'NR', adj: -10, add: 0 }] };
let token, pid;

before(async () => {
  mock = await startMock();
  cfg = { adminToken: 'admin-test', webhookSecret: SECRET, publicUrl: 'https://api.example.test', corsOrigin: '*' };
  store = openStore(':memory:', 'a-long-test-data-key-for-encryption');
  const client = makeClient({ key: 'test-key', base: mock.base });
  app = createApp({ store, service: makeService({ store, client, config: cfg }), config: cfg });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => { app.close(); mock.close(); store.close(); });

test('provisioning needs the admin token', async () => {
  assert.equal((await J('POST', '/admin/tenants', LINK)).status, 401);
  assert.equal((await J('POST', '/admin/tenants', LINK, 'wrong')).status, 401);
});

test('link tenant: creates property, room types, rate plans, webhook; returns token once', async () => {
  const r = await J('POST', '/admin/tenants', LINK, 'admin-test');
  assert.equal(r.status, 200); assert.ok(r.json.token.startsWith('isy_')); pid = r.json.channexPropertyId; token = r.json.token;
  assert.equal(mock.st.rts.length, 2); assert.equal(mock.st.rps.length, 4);
  assert.equal(r.json.webhook, 'registered');
  assert.equal(mock.st.webhooks[0].callback_url, 'https://api.example.test/webhooks/channex');
  assert.equal(mock.st.webhooks[0].headers['X-Channex-Webhook-Secret'], SECRET);
  const again = await J('POST', '/admin/tenants', LINK, 'admin-test');           // idempotent
  assert.equal(again.status, 200); assert.equal(again.json.token, null);
  assert.equal(mock.st.rts.length, 2); assert.equal(mock.st.rps.length, 4);
});

test('token is stored hashed, never in clear', () => {
  const row = store.tenantById('sunrise');
  assert.ok(!JSON.stringify(row).includes(token));
});

test('ARI push: auth, validation, mapping to Channex payload', async () => {
  const good = { rooms: [{ id: 'r1', days: [{ date: '2027-03-01', availability: 4, minStay: 2, cta: true, rates: { bar: 1200000, nr: 1080000 } }, { date: '2027-03-02', availability: 0, stop: true, rates: { bar: 1380000, nr: 1242000 } }] }] };
  assert.equal((await J('POST', '/api/v1/ari', good)).status, 401);
  const r = await J('POST', '/api/v1/ari', good, token);
  assert.equal(r.status, 200); assert.deepEqual(r.json.pushed, { availability: 2, restrictions: 4 });
  assert.equal(mock.st.av.length, 2);
  const x = mock.st.rs.find(v => v.date === '2027-03-01' && v.rate === '1200000.00');
  assert.equal(x.min_stay_arrival, 2); assert.equal(x.closed_to_arrival, true); assert.equal(x.stop_sell, false);
  assert.equal(mock.st.rs.find(v => v.date === '2027-03-02').stop_sell, true);
  assert.equal(store.tenantById('sunrise').last_push_at !== null, true);
});

test('ARI push rejects bad input (unknown room, bad date, price <= 0, huge price)', async () => {
  const bad = b => J('POST', '/api/v1/ari', b, token);
  assert.equal((await bad({ rooms: [{ id: 'nope', days: [] }] })).status, 400);
  assert.equal((await bad({ rooms: [{ id: 'r1', days: [{ date: '03/01/2027', availability: 1, rates: { bar: 1200000 } }] }] })).status, 400);
  assert.equal((await bad({ rooms: [{ id: 'r1', days: [{ date: '2027-03-01', availability: 1, rates: { bar: -5 } }] }] })).status, 400);
  assert.equal((await bad({ rooms: [{ id: 'r1', days: [{ date: '2027-03-01', availability: 1, rates: { bar: 5e9 } }] }] })).status, 400);
  assert.equal((await bad({ rooms: [] })).status, 400);
});

test('webhook: wrong secret rejected; unknown property ignored with 200', async () => {
  assert.equal((await hook({ event: 'booking' }, 'wrong')).status, 401);
  const r = await hook({ event: 'booking', payload: { property_id: 'unknown', revision_id: 'x' } });
  assert.equal(r.status, 200); assert.ok(r.json.ignored);
});

test('webhook: stores revision (encrypted), acks, maps to CMS booking, dedupes', async () => {
  const rev = mock.st.addRevision(pid, { rooms: [{ room_type_id: mock.st.rts[0].id, rate_plan_id: mock.st.rps[1].id, days: { '2027-02-10': '2500000.00' }, occupancy: { adults: 2 } }] });
  const body = { event: 'booking', payload: { booking_id: rev.attributes.booking_id, property_id: pid, revision_id: rev.id }, property_id: pid };
  const r = await hook(body);
  assert.equal(r.status, 200); assert.equal(r.json.stored, true); assert.equal(r.json.acked, true);
  assert.ok(mock.st.acked.has(rev.id));
  // guest data must not be readable in the raw DB when DATA_KEY is set
  const raw = store.db.prepare('SELECT payload FROM revisions WHERE revision_id=?').get(rev.id).payload;
  assert.ok(raw.startsWith('e:')); assert.ok(!raw.includes('Nguyen')); assert.ok(!raw.includes('a@example.com'));
  const inbound = await J('GET', '/api/v1/inbound', null, token);
  const b = inbound.json.revisions.find(x => x.revisionId === rev.id).booking;
  assert.equal(b.guest, 'Nguyen Van A'); assert.equal(b.ci, '2027-02-10'); assert.equal(b.co, '2027-02-12'); assert.equal(b.nights, 2);
  assert.equal(b.total, 5000000); assert.equal(b.ch, 'booking'); assert.equal(b.pm, true);
  assert.equal(b.rooms[0].t, 'r1'); assert.equal(b.rp, 'nr'); assert.equal(b.email, 'a@example.com');
  const dup = await hook(body);                                                    // duplicate delivery
  assert.equal(dup.json.duplicate, true);
  assert.equal(store.counts('sunrise').total, 1);
});

test('guest data stays available even though Channex masks it after ack', async () => {
  const inbound = await J('GET', '/api/v1/inbound', null, token);
  assert.equal(inbound.json.revisions[0].booking.guest, 'Nguyen Van A');
  assert.notEqual(inbound.json.revisions[0].booking.guest, '*** ***');
});

test('inbound: applied revisions disappear; tenant isolation', async () => {
  const other = await J('POST', '/admin/tenants', { ...LINK, id: 'other', name: 'Other Hotel' }, 'admin-test');
  const inb = await J('GET', '/api/v1/inbound', null, other.json.token);
  assert.equal(inb.json.revisions.length, 0);                                       // cannot see sunrise bookings
  const mine = (await J('GET', '/api/v1/inbound', null, token)).json.revisions;
  const rid = mine[0].revisionId;
  assert.equal((await J('POST', `/api/v1/inbound/${rid}/applied`, {}, other.json.token)).json.applied, 0);  // other tenant cannot ack mine
  assert.equal((await J('POST', `/api/v1/inbound/${rid}/applied`, {}, token)).json.applied, 1);
  assert.equal((await J('GET', '/api/v1/inbound', null, token)).json.revisions.length, 0);
});

test('feed polling fallback picks up bookings that never got a webhook; cancellations map to st=x', async () => {
  const rev = mock.st.addRevision(pid, { status: 'cancelled' });
  const r = await J('POST', '/api/v1/sync/pull', {}, token);
  assert.equal(r.status, 200); assert.equal(r.json.processed.length, 1); assert.equal(r.json.processed[0].acked, true);
  const b = (await J('GET', '/api/v1/inbound', null, token)).json.revisions.find(x => x.revisionId === rev.id).booking;
  assert.equal(b.st, 'x');
  assert.equal((await J('POST', '/api/v1/sync/pull', {}, token)).json.processed.length, 0);   // nothing left in feed
});

test('unmapped room/rate is flagged, still stored and acknowledged (not lost)', async () => {
  const rev = mock.st.addRevision(pid, { rooms: [{ room_type_id: 'unknown-room', rate_plan_id: 'unknown-rate', days: { '2027-02-10': '100.00' }, occupancy: { adults: 1 } }] });
  const r = await hook({ event: 'booking', payload: { property_id: pid, revision_id: rev.id }, property_id: pid });
  assert.equal(r.status, 200); assert.ok(r.json.problems.length >= 1);
  const inb = (await J('GET', '/api/v1/inbound', null, token)).json.revisions.find(x => x.revisionId === rev.id);
  assert.ok(inb.problems.some(p => p.includes('unmapped room')));
  assert.equal(inb.booking.rooms[0].t, null);
});

test('status endpoint and 404/413 handling', async () => {
  const s = await J('GET', '/api/v1/status', null, token);
  assert.equal(s.json.linked, true); assert.ok(s.json.inbound.total >= 3);
  assert.equal((await J('GET', '/api/v1/nope', null, token)).status, 404);
  const big = await fetch(base + '/api/v1/ari', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: 'x'.repeat(3 * 1024 * 1024) }).then(r => r.status).catch(() => 'closed');
  assert.ok(big === 413 || big === 'closed');
});

test('link can attach an existing Channex property and reuse its room types / rate plans by title', async () => {
  const propId = 'prop-existing-1';
  mock.st.props.push({ id: propId, title: 'Already there' });
  mock.st.rts.push({ id: 'rt-ex-1', property_id: propId, title: 'Deluxe' });
  mock.st.rps.push({ id: 'rp-ex-1', property_id: propId, title: 'Deluxe - BAR' });
  const n = { rts: mock.st.rts.length, rps: mock.st.rps.length };
  const r = await J('POST', '/admin/tenants', { id: 'exist', name: 'Existing', currency: 'VND', channexPropertyId: propId, skipWebhook: true,
    rooms: [{ id: 'x1', title: 'Deluxe', count: 6 }], plans: [{ id: 'bar', title: 'BAR' }] }, 'admin-test');
  assert.equal(r.status, 200); assert.equal(r.json.channexPropertyId, propId);
  assert.equal(mock.st.rts.length, n.rts); assert.equal(mock.st.rps.length, n.rps);      // nothing duplicated
  const m = store.maps('exist');
  assert.equal(m.room.x1, 'rt-ex-1'); assert.equal(m.plan['x1|bar'], 'rp-ex-1');
});
