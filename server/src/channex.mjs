// Channex API client + mapping helpers shared by the server and the staging tests.
// No third-party dependencies. Node >= 20 (global fetch).

export function makeClient({ key, base = 'https://staging.channex.io/api/v1', fetchImpl = fetch } = {}) {
  if (!key) throw new Error('Missing Channex API key');
  const root = base.replace(/\/$/, '');
  async function api(method, path, body) {
    const res = await fetchImpl(root + path, {
      method,
      headers: { 'user-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    return { status: res.status, ok: res.ok, json, text: text.slice(0, 800) };
  }
  return { api, base: root };
}

export const errText = r => `HTTP ${r.status} ${r.json ? JSON.stringify(r.json).slice(0, 500) : r.text}`;

// ---- Channel names -> CMS channel keys (see CHS in the CMS) ----
// each hotel has its own channels (any of the 70+ Channex connects); known ones get a fixed key and name, others a key made from their name
export const CHANNELS = [
  [/booking\.?com|^booking$|^bdc$/i, 'booking', 'Booking.com'],
  [/agoda/i, 'agoda', 'Agoda'],
  [/expedia|hotels\.com|vrbo/i, 'expedia', 'Expedia'],
  [/airbnb/i, 'airbnb', 'Airbnb'],
  [/traveloka/i, 'traveloka', 'Traveloka'],
  [/tripadvisor/i, 'tripadvisor', 'Tripadvisor'],
  [/ctrip|trip\.com|^trip$/i, 'trip', 'Trip.com'],
  [/google/i, 'google', 'Google Hotel Ads'],
  [/hostel ?world|hostelbookers/i, 'hostelworld', 'Hostelworld'],
  [/tiket/i, 'tiket', 'Tiket.com'],
  [/hotelbeds/i, 'hotelbeds', 'Hotelbeds'],
];
// short code in front of a Channex booking's unique_id, e.g. "BDC-1234567"
const CODES = { BDC: 'booking', AGO: 'agoda', EXP: 'expedia', ABB: 'airbnb', TRK: 'traveloka', CTP: 'trip', GHA: 'google', HWL: 'hostelworld', TKT: 'tiket', HBD: 'hotelbeds' };
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
export const channelName = k => (CHANNELS.find(c => c[1] === k) || [])[2] || '';
export function channelKey(otaName, uniqueId) {
  const s = String(otaName || '').trim();
  for (const [re, k] of CHANNELS) if (re.test(s)) return k;
  const c = CODES[String(uniqueId || '').slice(0, 3).toUpperCase()]; if (c) return c;
  const k = slug(s); return !k || k === 'direct' || k === 'channex' || k === 'offline' ? 'direct' : k;
}

const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Revision (JSON:API "data" object) -> flat object. Tolerant to missing fields.
export function flattenRevision(doc) {
  const d = doc?.data ?? doc;
  const a = d?.attributes ?? {};
  return { revisionId: d?.id, ...a };
}

// Maps a Channex booking revision to a CMS booking.
//   maps = { rooms: { channexRoomTypeId: cmsRoomId }, plans: { channexRatePlanId: cmsPlanId } }
// Returns { ok, booking, problems[] }. Unmapped rooms/rates are reported, never silently dropped.
export function mapRevision(rev, maps) {
  const r = rev.attributes ? flattenRevision(rev) : rev;
  const problems = [];
  const status = r.status === 'cancelled' || r.status === 'canceled' ? 'x' : 'ok';
  const ci = r.arrival_date, co = r.departure_date;
  if (!ci || !co) problems.push('missing arrival/departure date');
  const c = r.customer || {};
  const guest = [c.name, c.surname].filter(Boolean).join(' ').trim() || 'Khách OTA';
  const rooms = [];
  let planId = null;
  for (const room of r.rooms || []) {
    const t = maps?.rooms?.[room.room_type_id];
    if (!t) problems.push(`unmapped room_type_id ${room.room_type_id}`);
    const p = maps?.plans?.[room.rate_plan_id];
    if (!p && room.rate_plan_id) problems.push(`unmapped rate_plan_id ${room.rate_plan_id}`);
    planId = planId || p || null;
    rooms.push({ t: t || null, u: null });
  }
  if (!rooms.length) problems.push('no rooms in booking');
  // total: prefer booking amount, else sum of per-day prices
  let total = Number(r.amount);
  if (!Number.isFinite(total) || total <= 0) {
    total = 0;
    for (const room of r.rooms || []) for (const v of Object.values(room.days || {})) total += Number(v) || 0;
  }
  const code = r.ota_reservation_code || r.unique_id || r.booking_id || r.revisionId;
  const booking = {
    code: String(code || ''),
    ota: String(r.ota_reservation_code || ''),
    channexBookingId: r.booking_id || null,
    channexRevisionId: r.revisionId || null,
    guest,
    phone: c.phone || '',
    email: c.mail || c.email || '',
    rooms,
    ci, co,
    ch: channelKey(r.ota_name, r.unique_id),
    chn: String(r.ota_name || '').trim().slice(0, 40),
    rp: planId || 'bar',
    st: status,
    ph: '',
    note: [r.notes, r.raw_message ? '' : ''].filter(Boolean).join(' ').slice(0, 500),
    total: Math.round(total),
    // who collects and the commission, when the channel sends them (commission: Booking.com and Airbnb through Channex)
    ...(r.payment_collect === 'ota' ? { col: 'ota' } : r.payment_collect === 'property' ? { col: 'prop' } : {}),
    ...(Number.isFinite(Number(r.ota_commission)) && Number(r.ota_commission) > 0 ? { cm: Math.round(Number(r.ota_commission)), cms: 'cx' } : {}),
    // price details the channel gives: taxes and fees in the room price, promotion names (no amounts in Channex)
    tx: (r.rooms || []).flatMap(x => (x.taxes || []).map(t => ({ n: String(t.name || t.type || '').slice(0, 60), a: Math.round(Number(t.total_price) || 0), i: t.is_inclusive === false ? 0 : 1 }))).filter(t => t.a > 0).slice(0, 20),
    pr: [...new Set((r.rooms || []).flatMap(x => [...((x.meta || {}).days_breakdown || []).map(d => d && d.promotion && d.promotion.title), ...(((x.meta || {}).promotion) || []).map(p => p && (p.from_name || p.to_code))]).filter(Boolean).map(s => String(s).slice(0, 80)))].slice(0, 10),
    pm: true, // price set by the channel, do not recompute from rate plan rules
    currency: r.currency || null,
    nights: ci && co ? Math.round((new Date(co) - new Date(ci)) / 864e5) : null,
    guestCount: (r.rooms || []).reduce((n, x) => n + (x.occupancy?.adults || 0) + (x.occupancy?.children || 0), 0),
  };
  return { ok: problems.length === 0, booking, problems };
}

// ---- ARI payload builders (CMS data -> Channex) ----
// days: [{ date, availability, stop, minStay, cta, ctd, rates: { cmsPlanId: price } }]
export function buildAri(propertyId, roomMap, planMap, rooms) {
  const availability = [], restrictions = [];
  for (const room of rooms) {
    const rt = roomMap[room.id];
    if (!rt) continue;
    for (const d of room.days) {
      availability.push({ property_id: propertyId, room_type_id: rt, date: d.date, availability: Math.max(0, d.availability | 0) });
      for (const [planId, price] of Object.entries(d.rates || {})) {
        const rp = planMap[`${room.id}|${planId}`];
        if (!rp) continue;
        restrictions.push({
          property_id: propertyId, rate_plan_id: rp, date: d.date, rate: Number(price).toFixed(2),
          min_stay_arrival: Math.max(1, d.minStay | 0 || 1),
          closed_to_arrival: !!d.cta, closed_to_departure: !!d.ctd, stop_sell: !!d.stop,
        });
      }
    }
  }
  return { availability, restrictions };
}

export async function pushAri(client, payload, { batch = 300 } = {}) {
  const warnings = [];
  const av = await client.api('POST', '/availability', { values: payload.availability });
  if (!av.ok) return { ok: false, error: 'availability: ' + errText(av) };
  warnings.push(...(av.json?.meta?.warnings || []));
  for (let i = 0; i < payload.restrictions.length; i += batch) {
    const r = await client.api('POST', '/restrictions', { values: payload.restrictions.slice(i, i + batch) });
    if (!r.ok) return { ok: false, error: 'restrictions: ' + errText(r) };
    warnings.push(...(r.json?.meta?.warnings || []));
  }
  return { ok: true, warnings, availability: payload.availability.length, restrictions: payload.restrictions.length };
}

export { addDays };
