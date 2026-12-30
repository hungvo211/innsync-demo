// Server-side Channex sync: bookings land in the hotel's data without a browser; only changed ARI goes out, as date ranges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { makeService } from '../src/service.mjs';
import { sqliteState } from '../src/state.mjs';
import { makeCxSync, ari } from '../src/cxsync.mjs';
import { newToken, sha256 } from '../src/crypto.mjs';

test('channex sync on the server', async () => {
  const calls = [], revs = {};
  const client = { base: 'https://staging.channex.io/api/v1', async api(method, path, body) {
    calls.push({ method, path, body });
    if (path.startsWith('/booking_revisions/') && path.endsWith('/ack')) return { ok: true, status: 200, json: {} };
    if (path.startsWith('/booking_revisions/feed')) return { ok: true, status: 200, json: { data: [] } };
    if (path.startsWith('/booking_revisions/')) return { ok: true, status: 200, json: revs[path.split('/')[2]] };
    return { ok: true, status: 200, json: { meta: {} } };
  } };
  const dir = mkdtempSync(join(tmpdir(), 'cx-')), config = { dbPath: join(dir, 'x.db'), publicUrl: '', webhookSecret: '' };
  const store = openStore(':memory:', 'k'.repeat(40)), service = makeService({ store, client, config }), st = sqliteState(':memory:');
  const tok = newToken(); store.createTenant({ id: 't1', name: 'KS', tokenHash: sha256(tok), propertyId: 'P1', currency: 'VND' });
  store.setMap('t1', 'room', 'r1', 'RT1'); store.setMap('t1', 'plan', 'r1|bar', 'RP1');
  const hotel = { rooms: [{ id: 'r1', name: 'Deluxe', base: 1200000, total: 2, units: ['101', '102'] }], rp: [{ id: 'bar', name: 'BAR', on: true }], cal: {}, book: [], blocks: [], rs: {}, ch: { booking: { allow: true, on: true } }, tax: { svc: 5, incl: true }, seq: 4, cx: { token: tok, srv: 1 } };
  await st.put(0, JSON.stringify({ tenants: [{ id: 't1', org: 'o1', name: 'KS' }], orgs: [], users: [], data: { t1: hotel }, plans: [], inv: [] }));
  const cx = makeCxSync({ state: st, store, service, client, config, push: null, log: { error() {} } });
  const doc = async () => JSON.parse((await st.get()).doc).data.t1;
  // first run: a full sync (two calls), as ranges
  let r = await cx.syncOne('t1'); assert.equal(r.ok, true); assert.equal(r.full, true);
  const av = calls.filter(c => c.path === '/availability'), rs = calls.filter(c => c.path === '/restrictions');
  assert.equal(av.length, 1); assert.equal(rs.length, 1); assert.equal(av[0].body.values.length, 1); assert.equal(av[0].body.values[0].availability, 2);
  assert.equal(rs[0].body.values[0].rate, '1200000.00');
  // nothing changed: nothing sent
  calls.length = 0; r = await cx.syncOne('t1'); assert.equal(calls.filter(c => c.path === '/availability' || c.path === '/restrictions').length, 0);
  // a booking arrives (webhook path): stored, acked, then applied by the sync, and availability for its nights goes out
  const k0 = ari(await doc())[0].days[3].date, k1 = ari(await doc())[0].days[5].date;
  revs.rev1 = { data: { id: 'rev1', attributes: { booking_id: 'bk1', status: 'new', ota_name: 'Booking.com', ota_reservation_code: '5551', arrival_date: k0, departure_date: k1, amount: '2400000', currency: 'VND', payment_collect: 'ota', ota_commission: '360000', customer: { name: 'An', surname: 'Le', mail: 'a@x.vn', phone: '090' }, rooms: [{ room_type_id: 'RT1', rate_plan_id: 'RP1', days: {} }] } } };
  const p = await service.processRevision(store.tenantById('t1'), 'rev1'); assert.equal(p.acked, true);
  calls.length = 0; r = await cx.syncOne('t1'); assert.equal(r.n, 1);
  let d = await doc(); const b = d.book.find(x => x.cxId === 'bk1');
  assert.equal(b.code, 'BK00005'); assert.equal(b.ch, 'booking'); assert.equal(b.col, 'ota'); assert.equal(b.cm, 360000); assert.equal(b.email, 'a@x.vn'); assert.equal(b.rooms[0].u, null);
  assert.ok(d.ev.some(e => e.k === 'otab' && e.x === 'BK00005' && e.a === 'created'));
  const a2 = calls.find(c => c.path === '/availability'); assert.deepEqual(a2.body.values, [{ property_id: 'P1', room_type_id: 'RT1', availability: 1, date_from: k0, date_to: ari(d)[0].days[4].date }]);
  assert.equal(calls.filter(c => c.path === '/restrictions').length, 0);
  assert.equal(store.pending('t1').length, 0);
  // cancellation frees the room again
  revs.rev2 = { data: { id: 'rev2', attributes: { ...revs.rev1.data.attributes, status: 'cancelled' } } };
  await service.processRevision(store.tenantById('t1'), 'rev2'); calls.length = 0; await cx.syncOne('t1');
  d = await doc(); assert.equal(d.book.find(x => x.cxId === 'bk1').st, 'x'); assert.equal(calls.find(c => c.path === '/availability').body.values[0].availability, 2);
  // a price change on one day: one restriction range
  d.cal['r1|' + k0] = { rate: 1500000 }; const full = JSON.parse((await st.get()).doc); full.data.t1 = d; await st.put((await st.get()).v, JSON.stringify(full));
  calls.length = 0; await cx.syncOne('t1'); const r3 = calls.find(c => c.path === '/restrictions');
  assert.deepEqual(r3.body.values.map(v => [v.date_from, v.date_to, v.rate]), [[k0, k0, '1500000.00']]);
  // an unmapped room type stays in the queue as a problem and is not applied
  revs.rev3 = { data: { id: 'rev3', attributes: { ...revs.rev1.data.attributes, booking_id: 'bk2', ota_reservation_code: '777', status: 'new', rooms: [{ room_type_id: 'RTX', rate_plan_id: 'RP1' }] } } };
  await service.processRevision(store.tenantById('t1'), 'rev3'); await cx.syncOne('t1'); await cx.syncOne('t1');
  d = await doc(); assert.equal(store.pending('t1').length, 1); assert.equal(d.ev.filter(e => e.k === 'cxp').length, 1); assert.ok(!d.book.some(x => x.cxId === 'bk2'));
  // a restart keeps the snapshot: no new full sync
  const cx2 = makeCxSync({ state: st, store, service, client, config, push: null, log: { error() {} } }); calls.length = 0; r = await cx2.syncOne('t1'); assert.ok(!r.full);
});

// each hotel has its own channels: from Channex's connection list, or added when a booking arrives from a new channel
test('channels per hotel: Channex list, new channel from a booking, keys for known and unknown OTAs', async () => {
  const { channelKey } = await import('../src/channex.mjs'), { applyChannels, addChannel, applyRevision } = await import('../src/cxsync.mjs');
  assert.equal(channelKey('Booking.com'), 'booking'); assert.equal(channelKey('Trip.com'), 'trip'); assert.equal(channelKey('Ctrip'), 'trip'); assert.equal(channelKey('Tripadvisor'), 'tripadvisor');
  assert.equal(channelKey('', 'CTP-123'), 'trip'); assert.equal(channelKey('Despegar'), 'despegar'); assert.equal(channelKey(''), 'direct'); assert.equal(channelKey('Offline'), 'direct');
  const d = { ch: { booking: { on: true, allow: true, mk: 0, last: 'x' }, agoda: { on: false, allow: false, mk: 0, last: '' } }, rooms: [{ id: 'r1' }], book: [], rp: [{ id: 'bar' }], tax: {} };
  const L = [{ id: 'c1', attributes: { title: 'BDC Sunrise', channel: 'BookingCom', is_active: true, rate_plans: [{ settings: { derived_option: { rate: [['increase_by_percent', '15']] } } }] } },
    { id: 'c2', attributes: { title: 'Trip.com Sunrise', channel: 'Ctrip', is_active: false, rate_plans: [] } }];
  assert.equal(applyChannels(d, L), 2);
  assert.deepEqual([d.ch.booking.cid, d.ch.booking.on, d.ch.booking.mk, d.ch.booking.n, d.ch.booking.last], ['c1', true, 15, 'Booking.com', 'x']);
  assert.deepEqual([d.ch.trip.cid, d.ch.trip.on, d.ch.trip.allow, d.ch.trip.n], ['c2', false, true, 'Trip.com']);
  assert.equal(d.ch.agoda.allow, false); assert.equal(applyChannels(d, L), 0);
  // a connection removed in Channex: hidden, history kept
  applyChannels(d, [L[0]]); assert.deepEqual([d.ch.trip.cid, d.ch.trip.allow, d.ch.trip.on], [undefined, false, false]);
  // booking from a channel the hotel did not have
  const r = applyRevision(d, { status: 'new', problems: [], booking: { ch: 'hostelworld', chn: 'HostelWorld', ci: '2027-02-01', co: '2027-02-02', rooms: [{ t: 'r1' }], total: 500000, guest: 'A', channexBookingId: 'b1' } });
  assert.equal(r[0], 'created'); assert.equal(r[1].ch, 'hostelworld'); assert.deepEqual([d.ch.hostelworld.allow, d.ch.hostelworld.on, d.ch.hostelworld.n], [true, true, 'Hostelworld']);
  assert.equal(addChannel(d, 'hostelworld', 'x'), false);
});
