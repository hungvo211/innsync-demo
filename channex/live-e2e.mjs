// LIVE end to end (Channex staging): Innsync server code (link, ARI push, feed pull, mapping) against the real Channex API.
// Needs env CHANNEX_API_KEY. Fake data only. The server runs in-process with an in-memory database.
import { appendFileSync, writeFileSync } from 'node:fs';
import { makeClient, errText } from '../server/src/channex.mjs';
import { openStore } from '../server/src/store.mjs';
import { makeService } from '../server/src/service.mjs';
import { createApp } from '../server/src/app.mjs';

const results = [];
const note = (step, ok, detail) => { results.push({ step, ok, detail }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${step}${detail ? ' :: ' + detail : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ymd = d => d.toISOString().slice(0, 10);
const today = new Date(); today.setUTCHours(0, 0, 0, 0);
const dayN = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };

const client = makeClient({ key: process.env.CHANNEX_API_KEY, base: process.env.CHANNEX_BASE });
const cfg = { adminToken: 'ci-admin', webhookSecret: 'ci-secret', publicUrl: '', corsOrigin: '*' };
const store = openStore(':memory:', 'ci-data-key-0123456789abcdef');
const app = createApp({ store, service: makeService({ store, client, config: cfg }), config: cfg });
await new Promise(r => app.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.address().port}`;
const J = async (method, path, body, token) => { const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };

async function main() {
  const props = await client.api('GET', '/properties');
  const prop = (props.json?.data || []).find(p => p.attributes?.title === 'Innsync Test Property');
  if (!prop) return note('L0. Test property', false, 'run the main Channex test first');
  const pid = prop.id;

  // L1 link through the server (reuses the existing property and its room types / rate plans by title)
  const link = await J('POST', '/admin/tenants', { id: 'ci-demo', name: 'Innsync Test Property', currency: 'VND', channexPropertyId: pid, skipWebhook: true,
    rooms: [{ id: 'r1', title: 'Innsync Deluxe', count: 6 }, { id: 'r2', title: 'Innsync Suite', count: 3 }, { id: 'r3', title: 'Innsync Family', count: 4 }],
    plans: [{ id: 'bar', title: 'BAR' }, { id: 'nr', title: 'Non-refundable' }, { id: 'bb', title: 'Breakfast included' }] }, 'ci-admin');
  const maps = store.maps('ci-demo');
  note('L1. Link tenant to existing property via server', link.status === 200 && Object.keys(maps.room).length === 3 && Object.keys(maps.plan).length === 9, `status ${link.status}, ${Object.keys(maps.room).length} room types, ${Object.keys(maps.plan).length} rate plans mapped`);
  if (link.status !== 200) return;
  const token = link.json.token;

  // L2 push ARI through the server API (days 40..44 so the main test data is not disturbed)
  const days = [40, 41, 42, 43, 44].map(n => ({ date: dayN(n), availability: 2, minStay: 2, cta: n === 42, ctd: n === 43, stop: false, rates: { bar: 1250000 + n * 1000, nr: 1125000 + n * 1000, bb: 1400000 + n * 1000 } }));
  const push = await J('POST', '/api/v1/ari', { rooms: [{ id: 'r1', days }] }, token);
  note('L2. Push ARI through server', push.status === 200, push.status === 200 ? JSON.stringify(push.json.pushed) + ' warnings=' + JSON.stringify(push.json.warnings) : JSON.stringify(push.json));
  if (push.status !== 200) return;

  // L3 read back from Channex and compare (async, poll)
  const rtId = maps.room.r1, rpBar = maps.plan['r1|bar'];
  let diffs = [];
  for (let i = 0; i < 9; i++) {
    if (i) await sleep(15000);
    const q = `filter[property_id]=${pid}&filter[date][gte]=${dayN(40)}&filter[date][lte]=${dayN(44)}`;
    const rr = await client.api('GET', `/restrictions?${q}&filter[restrictions]=rate,min_stay_arrival,closed_to_arrival,closed_to_departure`);
    const ra = await client.api('GET', `/availability?${q}`);
    diffs = [];
    for (const d of days) {
      const g = rr.json?.data?.[rpBar]?.[d.date];
      if (!g) { diffs.push(d.date + ' missing'); continue; }
      if (Math.abs(parseFloat(g.rate) - d.rates.bar) > 0.5) diffs.push(`${d.date} rate ${g.rate}`);
      if (+g.min_stay_arrival !== 2) diffs.push(`${d.date} minstay ${g.min_stay_arrival}`);
      if (!!+g.closed_to_arrival !== d.cta) diffs.push(`${d.date} cta`);
      if (!!+g.closed_to_departure !== d.ctd) diffs.push(`${d.date} ctd`);
      const av = ra.json?.data?.[rtId]?.[d.date]; if (+(av?.availability ?? av) !== 2) diffs.push(`${d.date} avail ${JSON.stringify(av)}`);
    }
    if (!diffs.length) break;
  }
  note('L3. Read back from Channex equals what the CMS sent', diffs.length === 0, diffs.length ? diffs.slice(0, 6).join(' | ') : `${days.length} days identical (rate, min stay, CTA, CTD, availability)`);

  // L4 inbound: create a fake booking at Channex, the server pulls the feed, stores (encrypted), acks and maps
  const code = 'LIVE-' + Date.now().toString(36).toUpperCase(), ci = dayN(40), co = dayN(42);
  const body = { booking: { property_id: pid, ota_reservation_code: code, ota_name: 'Offline', arrival_date: ci, departure_date: co, currency: 'VND',
    customer: { name: 'Live', surname: 'Tester', mail: 'live.tester@innsync.example', phone: '+84911111111', country: 'VN' },
    rooms: [{ room_type_id: rtId, rate_plan_id: rpBar, days: { [ci]: '1290000.00', [dayN(41)]: '1291000.00' }, services: [], taxes: [], guests: [{ name: 'Live', surname: 'Tester' }], occupancy: { adults: 2, children: 0, infants: 0, ages: [] } }] } };
  const cr = await client.api('POST', '/bookings', body);
  if (!cr.ok) return note('L4. Create fake booking at Channex', false, errText(cr));
  const bookingId = cr.json?.data?.id;
  let got = null;
  for (let i = 0; i < 12 && !got; i++) {
    if (i) await sleep(10000);
    const pull = await J('POST', '/api/v1/sync/pull', {}, token);
    if (pull.status !== 200) return note('L4. Server pulls feed', false, JSON.stringify(pull.json));
    got = (await J('GET', '/api/v1/inbound', null, token)).json.revisions.find(r => r.bookingId === bookingId);
  }
  const b = got?.booking;
  const ok = !!b && b.guest === 'Live Tester' && b.ci === ci && b.co === co && b.total === 2581000 && b.rooms[0]?.t === 'r1' && b.rp === 'bar' && b.ota === code && got.problems.length === 0;
  note('L4. Booking received by the server and mapped to the CMS model', ok, got ? JSON.stringify({ status: got.status, guest: b.guest, ci: b.ci, co: b.co, total: b.total, room: b.rooms[0]?.t, rp: b.rp, ch: b.ch, problems: got.problems }) : 'not received');
  if (!got) return;
  const raw = store.db.prepare('SELECT payload, acked_at FROM revisions WHERE revision_id=?').get(got.revisionId);
  note('L5. Revision acknowledged and guest data encrypted at rest', !!raw.acked_at && raw.payload.startsWith('e:') && !raw.payload.includes('Live'), `acked_at ${raw.acked_at}, payload prefix ${raw.payload.slice(0, 2)}`);
  const feed = await client.api('GET', `/booking_revisions/feed?filter[property_id]=${pid}`);
  note('L6. Feed is empty after the server acknowledged it', !(feed.json?.data || []).some(r => r.id === got.revisionId), `${(feed.json?.data || []).length} left`);
  const ap = await J('POST', `/api/v1/inbound/${got.revisionId}/applied`, {}, token);
  note('L7. CMS confirms applied, nothing left pending', ap.json?.applied === 1 && (await J('GET', '/api/v1/inbound', null, token)).json.revisions.length === 0, JSON.stringify(ap.json));

  // L8 cancel at Channex -> server maps st=x
  const cancel = await client.api('PUT', `/bookings/${bookingId}`, { booking: { ...body.booking, status: 'cancelled' } });
  let c2 = null;
  if (cancel.ok) for (let i = 0; i < 12 && !c2; i++) {
    if (i) await sleep(10000);
    await J('POST', '/api/v1/sync/pull', {}, token);
    c2 = (await J('GET', '/api/v1/inbound', null, token)).json.revisions.find(r => r.bookingId === bookingId && r.status === 'cancelled');
  }
  note('L8. Cancellation received and mapped (st=x)', !!c2 && c2.booking.st === 'x', cancel.ok ? (c2 ? 'cancelled revision mapped, st=' + c2.booking.st : 'no cancelled revision in ~2 min') : errText(cancel));
}
try { await main(); } catch (e) { note('Unexpected error', false, String(e?.stack || e)); }
app.close(); store.close();
const md = ['## Innsync server x Channex staging: live end to end', '', '| Step | Result | Detail |', '|---|---|---|', ...results.map(r => `| ${r.step} | ${r.ok ? 'OK' : 'FAIL'} | ${String(r.detail || '').replace(/\|/g, '/')} |`)].join('\n');
writeFileSync('channex-live-result.json', JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
process.exit(results.some(r => !r.ok) ? 1 : 0);
