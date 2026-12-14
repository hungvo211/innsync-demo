import { errText, mapRevision, flattenRevision, buildAri, pushAri } from './channex.mjs';
import { newToken, sha256 } from './crypto.mjs';

const ymd = d => d.toISOString().slice(0, 10);

export function makeService({ store, client, config }) {
  const { api } = client;

  // ---------- provisioning (Innsync staff) ----------
  // body: { id, name, currency, rooms:[{id,title,count,adults,base}], plans:[{id,title,adj,add}] }
  async function linkTenant(body) {
    const { id, name } = body;
    if (!/^[a-z0-9_-]{2,40}$/i.test(id || '')) return { status: 400, error: 'invalid tenant id' };
    if (!name || !Array.isArray(body.rooms) || !body.rooms.length || !Array.isArray(body.plans) || !body.plans.length) return { status: 400, error: 'name, rooms and plans are required' };
    const currency = body.currency || 'VND';
    let tenant = store.tenantById(id), token = null;
    if (!tenant) {
      token = newToken();
      store.createTenant({ id, name, tokenHash: sha256(token), propertyId: null, currency });
      tenant = store.tenantById(id);
    }
    // property (reuse by stored id, else create)
    let pid = tenant.channex_property_id;
    if (!pid && body.channexPropertyId) { pid = body.channexPropertyId; store.setProperty(id, pid); }   // connect an existing Channex property
    const existingRT = pid ? (await api('GET', `/room_types?filter[property_id]=${pid}`)).json?.data || [] : [];
    const existingRP = pid ? (await api('GET', `/rate_plans?filter[property_id]=${pid}`)).json?.data || [] : [];
    if (!pid) {
      const r = await api('POST', '/properties', { property: { title: name, currency, timezone: 'Asia/Ho_Chi_Minh', email: body.email || 'noreply@innsync.example' } });
      if (!r.ok) return { status: 502, error: 'create property: ' + errText(r) };
      pid = r.json?.data?.id; store.setProperty(id, pid);
    }
    const m = store.maps(id);
    for (const room of body.rooms) {
      let rt = m.room[room.id];
      if (!rt) { const f = existingRT.find(x => x.attributes?.title === room.title); if (f) { rt = f.id; store.setMap(id, 'room', room.id, rt); } }
      if (!rt) {
        const r = await api('POST', '/room_types', { room_type: { property_id: pid, title: room.title, count_of_rooms: room.count, occ_adults: room.adults || 2, occ_children: 0, occ_infants: 0, default_occupancy: room.adults || 2 } });
        if (!r.ok) return { status: 502, error: `create room type ${room.title}: ` + errText(r) };
        rt = r.json?.data?.id; store.setMap(id, 'room', room.id, rt);
      }
      for (const plan of body.plans) {
        const key = `${room.id}|${plan.id}`;
        if (m.plan[key]) continue;
        const ex = existingRP.find(x => x.attributes?.title === `${room.title} - ${plan.title}`);
        if (ex) { store.setMap(id, 'plan', key, ex.id); continue; }
        const price = Math.max(1, Math.round((room.base || 1000000) * (1 + (plan.adj || 0) / 100) / 1000) * 1000 + (plan.add || 0));
        const r = await api('POST', '/rate_plans', { rate_plan: { title: `${room.title} - ${plan.title}`, property_id: pid, room_type_id: rt, parent_rate_plan_id: null, currency, sell_mode: 'per_room', rate_mode: 'manual', options: [{ occupancy: room.adults || 2, is_primary: true, rate: price }] } });
        if (!r.ok) return { status: 502, error: `create rate plan ${key}: ` + errText(r) };
        store.setMap(id, 'plan', key, r.json?.data?.id);
      }
    }
    let webhook = 'skipped (PUBLIC_URL not set)';
    if (config.publicUrl && !body.skipWebhook) {
      const w = await api('POST', '/webhooks', { webhook: { property_id: pid, callback_url: config.publicUrl + '/webhooks/channex', event_mask: 'booking', is_active: true, send_data: true, headers: { 'X-Channex-Webhook-Secret': config.webhookSecret } } });
      webhook = w.ok ? 'registered' : 'failed: ' + errText(w);
    }
    return { status: 200, tenantId: id, channexPropertyId: pid, token, webhook, mappings: Object.keys(store.maps(id).room).length + ' room types, ' + Object.keys(store.maps(id).plan).length + ' rate plans' };
  }

  // ---------- CMS -> Channex ----------
  // body: { rooms:[{ id, days:[{date,availability,stop,minStay,cta,ctd,rates:{planId:price}}] }] }
  async function pushTenantAri(tenant, body) {
    if (!tenant.channex_property_id) return { status: 409, error: 'tenant is not linked to Channex' };
    const m = store.maps(tenant.id);
    const rooms = Array.isArray(body?.rooms) ? body.rooms : [];
    for (const r of rooms) {
      if (!m.room[r.id]) return { status: 400, error: `unknown room id ${r.id}` };
      if (!Array.isArray(r.days) || r.days.length > 400) return { status: 400, error: 'days must be an array of up to 400 entries' };
      for (const d of r.days) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return { status: 400, error: `bad date ${d.date}` };
        for (const p of Object.values(d.rates || {})) if (!(Number(p) >= 1000 && Number(p) <= 1e8)) return { status: 400, error: `price out of range on ${d.date}` };
      }
    }
    const payload = buildAri(tenant.channex_property_id, m.room, m.plan, rooms);
    if (!payload.availability.length) return { status: 400, error: 'nothing to push' };
    const r = await pushAri(client, payload);
    if (!r.ok) return { status: 502, error: r.error };
    store.touch(tenant.id, 'push');
    return { status: 200, pushed: { availability: r.availability, restrictions: r.restrictions }, warnings: r.warnings };
  }

  // ---------- Channex -> CMS ----------
  // Guest data is masked by Channex after acknowledgement, so: fetch -> store durably -> only then ack.
  async function processRevision(tenant, revisionId, doc) {
    if (store.hasRevision(revisionId)) {
      // already stored (webhook + polling can both deliver it): make sure it is acked
      return { revisionId, duplicate: true };
    }
    if (!doc) {
      const r = await api('GET', `/booking_revisions/${revisionId}`);
      if (!r.ok) return { revisionId, error: 'fetch revision: ' + errText(r) };
      doc = r.json;
    }
    const flat = flattenRevision(doc);
    const m = store.maps(tenant.id);
    const { booking, problems } = mapRevision(flat, { rooms: m.rooms, plans: m.plans });
    store.saveRevision({ revisionId, tenantId: tenant.id, bookingId: flat.booking_id, status: flat.status, otaCode: flat.ota_reservation_code, booking, problems });
    const ack = await api('POST', `/booking_revisions/${revisionId}/ack`);
    if (ack.ok) store.markAcked(revisionId);
    return { revisionId, stored: true, acked: ack.ok, problems, status: flat.status };
  }

  async function pullFeed(tenant) {
    if (!tenant.channex_property_id) return { status: 409, error: 'tenant is not linked to Channex' };
    const f = await api('GET', `/booking_revisions/feed?filter[property_id]=${tenant.channex_property_id}&order[inserted_at]=asc`);
    if (!f.ok) return { status: 502, error: 'feed: ' + errText(f) };
    const out = [];
    for (const rev of f.json?.data || []) out.push(await processRevision(tenant, rev.id, { data: rev }));
    store.touch(tenant.id, 'pull');
    return { status: 200, processed: out };
  }

  async function pullAll() {
    for (const t of store.allTenants()) { try { await pullFeed(t); } catch (e) { console.error('pull failed', t.id, e.message); } }
  }

  return { linkTenant, pushTenantAri, processRevision, pullFeed, pullAll };
}
