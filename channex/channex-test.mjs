// Innsync x Channex (staging) connectivity test. Node 20+. Uses only fetch.
// Needs env CHANNEX_API_KEY. Never prints the key. Fake data only.
import { appendFileSync, writeFileSync } from 'node:fs';

const KEY = process.env.CHANNEX_API_KEY;
const BASE = (process.env.CHANNEX_BASE || 'https://staging.channex.io/api/v1').replace(/\/$/, '');
const CURRENCY = process.env.CHANNEX_CURRENCY || 'VND';
const DAYS = 30;
if (!KEY) { console.error('Missing CHANNEX_API_KEY'); process.exit(2); }

const results = [];
const note = (step, ok, detail) => {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${step}${detail ? ' :: ' + detail : ''}`);
};

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'user-api-key': KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  return { status: res.status, ok: res.ok, json, text: text.slice(0, 600) };
}
const errText = r => `HTTP ${r.status} ${r.json ? JSON.stringify(r.json).slice(0, 500) : r.text}`;

// ---- Innsync demo data (same as the CMS demo) ----
const ROOMS = [
  { key: 'dlx', title: 'Innsync Deluxe', count: 6, base: 1200000, adults: 2 },
  { key: 'sui', title: 'Innsync Suite', count: 3, base: 2500000, adults: 3 },
  { key: 'fam', title: 'Innsync Family', count: 4, base: 1800000, adults: 4 },
];
const PLANS = [
  { key: 'bar', title: 'BAR', adj: 0, add: 0 },
  { key: 'nr', title: 'Non-refundable', adj: -10, add: 0 },
  { key: 'bb', title: 'Breakfast included', adj: 0, add: 150000 },
];
const ymd = d => d.toISOString().slice(0, 10);
const today = new Date(); today.setUTCHours(0, 0, 0, 0);
const dayN = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return d; };
const bar = (room, d) => Math.round(room.base * ([5, 6].includes(d.getUTCDay()) ? 1.15 : 1) / 1000) * 1000;
const planRate = (room, plan, d) => Math.max(0, Math.round(bar(room, d) * (1 + plan.adj / 100) / 1000) * 1000 + plan.add);
// restrictions (room-type level, shared by all rate plans, like the CMS)
const RESTR = {
  minStay: { date: ymd(dayN(10)), value: 3 },
  cta: { date: ymd(dayN(12)) },
  ctd: { date: ymd(dayN(14)) },
  stop: { date: ymd(dayN(16)), roomKey: 'sui' },
};

async function main() {
  // 1) auth + list properties
  const list = await api('GET', '/properties');
  if (!list.ok) { note('1. Auth / list properties', false, errText(list)); return; }
  note('1. Auth / list properties', true, `HTTP ${list.status}`);

  // 2) property (reuse if exists)
  const title = 'Innsync Test Property';
  let prop = (list.json?.data || []).find(p => p.attributes?.title === title);
  let propertyId = prop?.id;
  if (propertyId) note('2. Property', true, `reused ${propertyId}`);
  else {
    const r = await api('POST', '/properties', { property: { title, currency: CURRENCY, timezone: 'Asia/Ho_Chi_Minh', email: 'demo@innsync.example' } });
    if (!r.ok) { note('2. Create property', false, errText(r)); return; }
    propertyId = r.json?.data?.id;
    note('2. Create property', !!propertyId, `${propertyId} (${CURRENCY})`);
  }

  // 3) room types
  const existingRT = await api('GET', `/room_types?filter[property_id]=${propertyId}`);
  const rtMap = {};
  for (const room of ROOMS) {
    const found = (existingRT.json?.data || []).find(x => x.attributes?.title === room.title);
    if (found) { rtMap[room.key] = found.id; continue; }
    const r = await api('POST', '/room_types', { room_type: { property_id: propertyId, title: room.title, count_of_rooms: room.count, occ_adults: room.adults, occ_children: 0, occ_infants: 0, default_occupancy: room.adults } });
    if (!r.ok) { note(`3. Create room type ${room.title}`, false, errText(r)); return; }
    rtMap[room.key] = r.json?.data?.id;
  }
  note('3. Room types', Object.values(rtMap).every(Boolean), JSON.stringify(rtMap));

  // 4) rate plans (3 per room type)
  const existingRP = await api('GET', `/rate_plans?filter[property_id]=${propertyId}`);
  const rpMap = {};
  for (const room of ROOMS) for (const plan of PLANS) {
    const t = `${room.title} - ${plan.title}`;
    const found = (existingRP.json?.data || []).find(x => x.attributes?.title === t);
    const k = `${room.key}|${plan.key}`;
    if (found) { rpMap[k] = found.id; continue; }
    const r = await api('POST', '/rate_plans', { rate_plan: {
      title: t, property_id: propertyId, room_type_id: rtMap[room.key], parent_rate_plan_id: null,
      currency: CURRENCY, sell_mode: 'per_room', rate_mode: 'manual',
      options: [{ occupancy: room.adults, is_primary: true, rate: planRate(room, plan, dayN(1))  }],
    } });
    if (!r.ok) { note(`4. Create rate plan ${t}`, false, errText(r)); return; }
    rpMap[k] = r.json?.data?.id;
  }
  note('4. Rate plans', Object.values(rpMap).every(Boolean), `${Object.keys(rpMap).length} plans`);

  // 5) availability (room type level)
  const dFrom = ymd(dayN(1)), dTo = ymd(dayN(DAYS));
  const avValues = ROOMS.map(room => ({ property_id: propertyId, room_type_id: rtMap[room.key], date_from: dFrom, date_to: dTo, availability: room.count }));
  // one sold-out day to prove inventory control
  avValues.push({ property_id: propertyId, room_type_id: rtMap.dlx, date: ymd(dayN(5)), availability: 0 });
  const av = await api('POST', '/availability', { values: avValues });
  note('5. Push availability', av.ok, av.ok ? `HTTP ${av.status} warnings=${JSON.stringify(av.json?.meta?.warnings || [])}` : errText(av));

  // 6) rates + restrictions (one item per rate plan per day for exact weekend pricing)
  const values = [];
  for (const room of ROOMS) for (const plan of PLANS) for (let i = 1; i <= DAYS; i++) {
    const d = dayN(i), ds = ymd(d);
    const v = { rk: room.key, property_id: propertyId, rate_plan_id: rpMap[`${room.key}|${plan.key}`], date: ds, rate: planRate(room, plan, d).toFixed(2) };
    v.min_stay_arrival = ds === RESTR.minStay.date ? RESTR.minStay.value : 1;
    v.closed_to_arrival = ds === RESTR.cta.date;
    v.closed_to_departure = ds === RESTR.ctd.date;
    v.stop_sell = ds === RESTR.stop.date && room.key === RESTR.stop.roomKey;
    values.push(v);
  }
  let warn = [], rok = true, rdetail = '';
  for (let i = 0; i < values.length; i += 300) {
    const r = await api('POST', '/restrictions', { values: values.slice(i, i + 300).map(({ rk, ...x }) => x) });
    if (!r.ok) { rok = false; rdetail = errText(r); break; }
    warn = warn.concat(r.json?.meta?.warnings || []);
  }
  note('6. Push rates + min stay + CTA/CTD + stop sell', rok, rok ? `${values.length} items, warnings=${JSON.stringify(warn).slice(0, 300)}` : rdetail);
  if (!rok) return;

  // 7) read back and compare (Channex applies ARI updates asynchronously, so poll up to ~2 minutes)
  const q = `filter[property_id]=${propertyId}&filter[date][gte]=${dFrom}&filter[date][lte]=${dTo}`;
  let diffs = [], checked = 0, attempts = 0, sample = '';
  for (; attempts < 9; attempts++) {
    if (attempts) await new Promise(r => setTimeout(r, 15000));
    const rr = await api('GET', `/restrictions?${q}&filter[restrictions]=rate,min_stay_arrival,closed_to_arrival,closed_to_departure,stop_sell`);
    const ra = await api('GET', `/availability?${q}`);
    if (!rr.ok || !ra.ok) { note('7. Read back', false, errText(rr.ok ? ra : rr)); return; }
    diffs = []; checked = 0;
    for (const v of values) {
      const got = rr.json?.data?.[v.rate_plan_id]?.[v.date];
      checked++;
      if (!got) { diffs.push(`${v.date} ${v.rate_plan_id.slice(0, 6)} missing`); continue; }
      if (Math.abs(parseFloat(got.rate) - parseFloat(v.rate)) > 0.5) diffs.push(`${v.date} rate sent ${v.rate} got ${got.rate}`);
      if (+got.min_stay_arrival !== +v.min_stay_arrival) diffs.push(`${v.date} min_stay sent ${v.min_stay_arrival} got ${got.min_stay_arrival}`);
      if (!!+got.closed_to_arrival !== v.closed_to_arrival) diffs.push(`${v.date} CTA mismatch`);
      if (!!+got.closed_to_departure !== v.closed_to_departure) diffs.push(`${v.date} CTD mismatch`);
      const soldOut = v.rk === 'dlx' && v.date === ymd(dayN(5)); // Channex reports stop_sell=true when availability is 0
      if (!!+got.stop_sell !== (v.stop_sell || soldOut)) diffs.push(`${v.date} stop_sell mismatch`);
    }
    for (const a of avValues) {
      if (!a.date_from) { const g = ra.json?.data?.[a.room_type_id]?.[a.date]; const n = +(g?.availability ?? g); if (n !== a.availability) diffs.push(`avail ${a.date} sent ${a.availability} got ${JSON.stringify(g)}`); }
    }
    sample = JSON.stringify(rr.json?.data?.[values[0].rate_plan_id]?.[values[0].date] || null);
    console.log(`read-back attempt ${attempts + 1}: ${diffs.length} differences`);
    if (!diffs.length) break;
  }
  note('7. Read back and compare with CMS data', diffs.length === 0, diffs.length ? `${diffs.length} differences after ${attempts + 1} reads, e.g. ${diffs.slice(0, 5).join(' | ')} | sample ${sample}` : `${checked} rate/restriction points identical (after ${attempts + 1} read${attempts ? 's' : ''})`);

  // 8) bookings feed (pull + ack). Staging has no bookings unless a channel/test booking exists.
  const feed = await api('GET', '/booking_revisions/feed');
  if (!feed.ok) { note('8. Booking revisions feed', false, errText(feed)); return; }
  const revs = feed.json?.data || [];
  let acked = 0;
  for (const rev of revs) { const a = await api('POST', `/booking_revisions/${rev.id}/ack`); if (a.ok) acked++; }
  note('8. Booking revisions feed (pull + acknowledge)', true, `${revs.length} unacknowledged revisions, ${acked} acknowledged` + (revs.length ? '' : ' (no bookings yet, create a test booking in the Channex staging UI to test receiving)'));
}

try { await main(); } catch (e) { note('Unexpected error', false, String(e && e.message || e)); }

const md = ['## Innsync x Channex staging test', '', '| Step | Result | Detail |', '|---|---|---|', ...results.map(r => `| ${r.step} | ${r.ok ? 'OK' : 'FAIL'} | ${String(r.detail || '').replace(/\|/g, '/')} |`)].join('\n');
writeFileSync('channex-result.json', JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
process.exit(results.some(r => !r.ok) ? 1 : 0);
