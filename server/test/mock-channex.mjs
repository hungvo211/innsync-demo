import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

// Minimal in-memory Channex double for offline tests.
export function startMock() {
  const st = { props: [], rts: [], rps: [], av: [], rs: [], revs: [], webhooks: [], acked: new Set(), calls: [] };
  const srv = createServer((req, res) => {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const u = new URL(req.url, 'http://x'), p = u.pathname.replace('/api/v1', ''), body = b ? JSON.parse(b) : {};
      st.calls.push(req.method + ' ' + p);
      const out = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.headers['user-api-key'] !== 'test-key') return out(401, { errors: 'unauthorized' });
      if (req.method === 'GET' && p === '/room_types') { const pid = u.searchParams.get('filter[property_id]'); return out(200, { data: st.rts.filter(x => x.property_id === pid).map(x => ({ id: x.id, attributes: { title: x.title } })) }); }
      if (req.method === 'GET' && p === '/rate_plans') { const pid = u.searchParams.get('filter[property_id]'); return out(200, { data: st.rps.filter(x => x.property_id === pid).map(x => ({ id: x.id, attributes: { title: x.title } })) }); }
      if (req.method === 'POST' && p === '/properties') { const id = randomUUID(); st.props.push({ id, ...body.property }); return out(201, { data: { id, attributes: body.property } }); }
      if (req.method === 'POST' && p === '/room_types') { const id = randomUUID(); st.rts.push({ id, ...body.room_type }); return out(201, { data: { id } }); }
      if (req.method === 'POST' && p === '/rate_plans') { const id = randomUUID(); st.rps.push({ id, ...body.rate_plan }); return out(201, { data: { id } }); }
      if (req.method === 'POST' && p === '/availability') { st.av.push(...body.values); return out(200, { meta: { message: 'Success', warnings: [] } }); }
      if (req.method === 'POST' && p === '/restrictions') { st.rs.push(...body.values); return out(200, { meta: { message: 'Success', warnings: [] } }); }
      if (req.method === 'POST' && p === '/webhooks') { st.webhooks.push(body.webhook); return out(201, { data: { id: randomUUID() } }); }
      if (req.method === 'GET' && p === '/booking_revisions/feed') {
        const pid = u.searchParams.get('filter[property_id]');
        return out(200, { data: st.revs.filter(r => !st.acked.has(r.id) && (!pid || r.attributes.property_id === pid)) });
      }
      let m = p.match(/^\/booking_revisions\/([\w-]+)\/ack$/);
      if (req.method === 'POST' && m) { st.acked.add(m[1]); return out(200, { meta: { message: 'Success' } }); }
      m = p.match(/^\/booking_revisions\/([\w-]+)$/);
      if (req.method === 'GET' && m) { const r = st.revs.find(x => x.id === m[1]); if (!r) return out(404, {}); const masked = st.acked.has(r.id); return out(200, { data: masked ? { ...r, attributes: { ...r.attributes, customer: { name: '***', surname: '***', mail: '***' } } } : r }); }
      out(404, { errors: 'no route ' + p });
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${srv.address().port}/api/v1`;
    // helper: add a booking revision for a property
    st.addRevision = (propertyId, over = {}) => {
      const id = randomUUID();
      const rev = { id, type: 'booking_revision', attributes: {
        booking_id: randomUUID(), property_id: propertyId, status: 'new', ota_name: 'Booking.com', ota_reservation_code: 'BKG' + Math.floor(Math.random() * 1e6),
        arrival_date: '2027-02-10', departure_date: '2027-02-12', currency: 'VND', amount: '5000000.00',
        customer: { name: 'Nguyen', surname: 'Van A', mail: 'a@example.com', phone: '+84901234567' },
        rooms: [{ room_type_id: st.rts[0]?.id, rate_plan_id: st.rps[0]?.id, days: { '2027-02-10': '2500000.00', '2027-02-11': '2500000.00' }, occupancy: { adults: 2, children: 0 } }], ...over } };
      st.revs.push(rev); return rev;
    };
    r({ base, st, close: () => srv.close() });
  }));
}
