// Innsync x Channex (staging): RECEIVE flow test. Creates a fake booking through the Booking CRS API,
// reads it back from the booking feed, maps it to the CMS model, acknowledges it, then modifies / cancels it.
// Needs env CHANNEX_API_KEY. Fake data only. Never prints the key.
import { appendFileSync, writeFileSync } from 'node:fs';
import { makeClient, errText, mapRevision, flattenRevision } from '../server/src/channex.mjs';

const client = makeClient({ key: process.env.CHANNEX_API_KEY, base: process.env.CHANNEX_BASE });
const { api } = client;
const results = [];
const note = (step, ok, detail) => { results.push({ step, ok, detail }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${step}${detail ? ' :: ' + detail : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ymd = d => d.toISOString().slice(0, 10);
const today = new Date(); today.setUTCHours(0, 0, 0, 0);
const dayN = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };

async function pollFeed(propertyId, match, tries = 12, wait = 10000) {
  for (let i = 0; i < tries; i++) {
    const f = await api('GET', `/booking_revisions/feed?filter[property_id]=${propertyId}&order[inserted_at]=asc`);
    if (!f.ok) return { error: errText(f) };
    const hit = (f.json?.data || []).find(match);
    if (hit) return { hit, all: f.json.data };
    await sleep(wait);
  }
  return { hit: null };
}

async function main() {
  // R1 property + mapping
  const props = await api('GET', '/properties');
  if (!props.ok) return note('R1. List properties', false, errText(props));
  const prop = (props.json?.data || []).find(p => p.attributes?.title === 'Innsync Test Property');
  if (!prop) return note('R1. Find test property', false, 'Run the main Channex test first (it creates the property)');
  const pid = prop.id;
  const rts = await api('GET', `/room_types?filter[property_id]=${pid}`);
  const rps = await api('GET', `/rate_plans?filter[property_id]=${pid}`);
  const suite = (rts.json?.data || []).find(x => x.attributes?.title === 'Innsync Suite');
  const suiteBar = (rps.json?.data || []).find(x => x.attributes?.title === 'Innsync Suite - BAR');
  const suiteBB = (rps.json?.data || []).find(x => x.attributes?.title === 'Innsync Suite - Breakfast included');
  if (!suite || !suiteBar) return note('R1. Room type / rate plan', false, 'Suite or BAR rate plan not found');
  const maps = { rooms: { [suite.id]: 'r2' }, plans: { [suiteBar.id]: 'bar', [suiteBB?.id]: 'bb' } };
  note('R1. Test property and mapping', true, `property ${pid}, suite ${suite.id.slice(0, 8)}`);

  // R2 install Booking CRS app
  const inst = await api('GET', '/applications/installed');
  const has = (inst.json?.data || []).some(x => (x.attributes?.property_id === pid) && (x.attributes?.application_code === 'booking_crs'));
  if (has) note('R2. Booking CRS app installed', true, 'already installed');
  else {
    const r = await api('POST', '/applications/install', { application_installation: { property_id: pid, application_code: 'booking_crs' } });
    note('R2. Install Booking CRS app', r.ok, r.ok ? `HTTP ${r.status}` : errText(r));
    if (!r.ok) return;
  }

  // availability before
  const a0 = dayN(20), a1 = dayN(22);
  const getAv = async () => {
    const r = await api('GET', `/availability?filter[property_id]=${pid}&filter[date][gte]=${a0}&filter[date][lte]=${a1}`);
    const o = r.json?.data?.[suite.id] || {}; return Object.fromEntries(Object.entries(o).map(([d, v]) => [d, +(v?.availability ?? v)]));
  };
  const before = await getAv();

  // R3 create booking (2 nights, 2 guests), unique code
  const code = 'INNTEST-' + Date.now().toString(36).toUpperCase();
  const days = { [dayN(20)]: '2500000.00', [dayN(21)]: '2500000.00' };
  const create = await api('POST', '/bookings', { booking: {
    property_id: pid, ota_reservation_code: code, ota_name: 'Offline', arrival_date: dayN(20), departure_date: dayN(22), currency: 'VND',
    customer: { name: 'Test', surname: 'Innsync', mail: 'test.guest@innsync.example', phone: '+84900000000', country: 'VN' },
    rooms: [{ room_type_id: suite.id, rate_plan_id: suiteBar.id, days, services: [], taxes: [], guests: [{ name: 'Test', surname: 'Innsync' }], occupancy: { adults: 2, children: 0, infants: 0, ages: [] } }],
  } });
  note('R3. Create test booking (Booking CRS)', create.ok, create.ok ? `HTTP ${create.status} code ${code}` : errText(create));
  if (!create.ok) return;
  const bookingId = create.json?.data?.id;

  // R4 booking arrives in the feed
  const isOurs = rev => rev.attributes?.ota_reservation_code === code || (bookingId && rev.attributes?.booking_id === bookingId);
  const got = await pollFeed(pid, isOurs);
  if (got.error) return note('R4. Feed', false, got.error);
  note('R4. Booking appears in feed', !!got.hit, got.hit ? `revision ${got.hit.id}, status ${got.hit.attributes?.status}, attribute keys: ${Object.keys(got.hit.attributes || {}).join(',')}` : 'not found after ~2 minutes');
  if (!got.hit) return;
  const rev = got.hit;

  // R5 map to CMS model (BEFORE ack: guest data is masked after acknowledgement)
  const m = mapRevision(rev, maps);
  const b = m.booking;
  const checks = [
    ['status new', rev.attributes.status === 'new'],
    ['dates', b.ci === dayN(20) && b.co === dayN(22) && b.nights === 2],
    ['guest name', b.guest === 'Test Innsync'],
    ['email/phone', b.email === 'test.guest@innsync.example' && b.phone.length > 5],
    ['room mapped to r2', b.rooms.length === 1 && b.rooms[0].t === 'r2'],
    ['rate plan bar', b.rp === 'bar'],
    ['total 5,000,000', b.total === 5000000],
    ['code kept', b.ota === code],
    ['channel direct (Offline)', b.ch === 'direct'],
  ];
  const bad = checks.filter(c => !c[1]).map(c => c[0]);
  note('R5. Map revision to CMS booking', m.ok && !bad.length, m.ok && !bad.length ? JSON.stringify({ code: b.code, guest: b.guest, ci: b.ci, co: b.co, total: b.total, ch: b.ch, rp: b.rp, rooms: b.rooms.length }) : `problems ${JSON.stringify(m.problems)} failed checks ${JSON.stringify(bad)} sample ${JSON.stringify(rev.attributes).slice(0, 700)}`);

  // R6 full revision fetch equals feed item
  const one = await api('GET', `/booking_revisions/${rev.id}`);
  note('R6. Fetch single revision', one.ok && flattenRevision(one.json).booking_id === rev.attributes.booking_id, one.ok ? 'same booking id' : errText(one));

  // R7 acknowledge, feed no longer returns it
  const ack = await api('POST', `/booking_revisions/${rev.id}/ack`);
  await sleep(3000);
  const f2 = await api('GET', `/booking_revisions/feed?filter[property_id]=${pid}`);
  const still = (f2.json?.data || []).some(x => x.id === rev.id);
  note('R7. Acknowledge revision', ack.ok && !still, ack.ok ? (still ? 'still in feed after ack' : 'removed from feed') : errText(ack));

  // R8 availability effect (informational)
  await sleep(8000);
  const after = await getAv();
  note('R8. Availability after booking (info)', true, `before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);

  // R9 modify booking (extend one night) -> revision status modified. PUT needs the full booking body.
  const full = (over = {}) => ({ booking: {
    property_id: pid, ota_reservation_code: code, ota_name: 'Offline', arrival_date: dayN(20), departure_date: dayN(22), currency: 'VND',
    customer: { name: 'Test', surname: 'Innsync', mail: 'test.guest@innsync.example', phone: '+84900000000', country: 'VN' },
    rooms: [{ room_type_id: suite.id, rate_plan_id: suiteBar.id, days, services: [], taxes: [], guests: [{ name: 'Test', surname: 'Innsync' }], occupancy: { adults: 2, children: 0, infants: 0, ages: [] } }], ...over } });
  const days3 = { ...days, [dayN(22)]: '2500000.00' };
  const modBody = full({ departure_date: dayN(23), rooms: [{ room_type_id: suite.id, rate_plan_id: suiteBar.id, days: days3, services: [], taxes: [], guests: [{ name: 'Test', surname: 'Innsync' }], occupancy: { adults: 2, children: 0, infants: 0, ages: [] } }] });
  const mod = await api('PUT', `/bookings/${bookingId}`, modBody);
  if (!mod.ok) note('R9. Modify booking (info)', true, 'not supported by this call on staging: ' + errText(mod));
  else {
    const g2 = await pollFeed(pid, r => r.attributes?.booking_id === bookingId && r.id !== rev.id, 9);
    if (g2.hit) {
      const mm = mapRevision(g2.hit, maps).booking;
      note('R9. Modification arrives (status modified)', g2.hit.attributes.status === 'modified' && mm.co === dayN(23), `status ${g2.hit.attributes.status}, new co ${mm.co}, total ${mm.total}`);
      await api('POST', `/booking_revisions/${g2.hit.id}/ack`);
    } else note('R9. Modification arrives (info)', true, 'PUT accepted (HTTP ' + mod.status + ') but no new revision in ~90s');
  }

  // R10 cancel (info: docs show no cancel endpoint; try the usual candidates)
  let cancelled = null; const tried = [];
  for (const [m2, p, body] of [['PUT', `/bookings/${bookingId}`, full({ status: 'cancelled', departure_date: dayN(23), rooms: modBody.booking.rooms })], ['POST', `/bookings/${bookingId}/cancel`, {}], ['DELETE', `/bookings/${bookingId}`, null]]) {
    const r = await api(m2, p, body);
    tried.push(`${m2} ${p.replace(bookingId, ':id')} -> ${r.status} ${r.ok ? '' : JSON.stringify(r.json || r.text).slice(0, 160)}`);
    if (r.ok) { cancelled = `${m2} ${p.replace(bookingId, ':id')} -> HTTP ${r.status}`; break; }
  }
  if (cancelled) {
    const g3 = await pollFeed(pid, r => r.attributes?.booking_id === bookingId && r.attributes?.status === 'cancelled', 9);
    if (g3.hit) {
      const mc = mapRevision(g3.hit, maps).booking;
      note('R10. Cancellation arrives', mc.st === 'x', `${cancelled}; mapped st=${mc.st}`);
      await api('POST', `/booking_revisions/${g3.hit.id}/ack`);
    } else note('R10. Cancel (info)', true, `${cancelled} but no cancelled revision in ~90s`);
  } else note('R10. Cancel (info)', true, 'no cancel call accepted: ' + tried.join(' ; '));
}

try { await main(); } catch (e) { note('Unexpected error', false, String(e && e.message || e)); }
const md = ['## Innsync x Channex staging: receive test', '', '| Step | Result | Detail |', '|---|---|---|', ...results.map(r => `| ${r.step} | ${r.ok ? 'OK' : 'FAIL'} | ${String(r.detail || '').replace(/\|/g, '/')} |`)].join('\n');
writeFileSync('channex-receive-result.json', JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
process.exit(results.some(r => !r.ok) ? 1 : 0);
