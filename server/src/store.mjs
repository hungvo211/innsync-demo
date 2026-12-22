import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { makeSealer } from './crypto.mjs';

export function openStore(path = ':memory:', dataKey = '') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS tenants(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      channex_property_id TEXT UNIQUE, currency TEXT NOT NULL DEFAULT 'VND',
      last_push_at TEXT, last_pull_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS maps(
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, cms_id TEXT NOT NULL, channex_id TEXT NOT NULL,
      PRIMARY KEY(tenant_id,kind,cms_id));
    CREATE TABLE IF NOT EXISTS revisions(
      revision_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      channex_booking_id TEXT, status TEXT, ota_code TEXT, received_at TEXT NOT NULL,
      payload TEXT NOT NULL, problems TEXT NOT NULL DEFAULT '[]', acked_at TEXT, applied_at TEXT);
    CREATE INDEX IF NOT EXISTS rev_pending ON revisions(tenant_id, applied_at);
  `);
  const sealer = makeSealer(dataKey);
  const q = (sql) => db.prepare(sql);
  const now = () => new Date().toISOString();
  return {
    db, sealer,
    close: () => db.close(),
    tenantById: id => q('SELECT * FROM tenants WHERE id=?').get(id),
    tenantByToken: hash => q('SELECT * FROM tenants WHERE token_hash=?').get(hash),
    tenantByProperty: pid => q('SELECT * FROM tenants WHERE channex_property_id=?').get(pid),
    allTenants: () => q('SELECT * FROM tenants WHERE channex_property_id IS NOT NULL').all(),
    createTenant: t => q('INSERT INTO tenants(id,name,token_hash,channex_property_id,currency,created_at) VALUES(?,?,?,?,?,?)').run(t.id, t.name, t.tokenHash, t.propertyId, t.currency || 'VND', now()),
    setToken: (id, hash) => q('UPDATE tenants SET token_hash=? WHERE id=?').run(hash, id),
    setProperty: (id, pid) => q('UPDATE tenants SET channex_property_id=? WHERE id=?').run(pid, id),
    touch: (id, col) => q(`UPDATE tenants SET ${col === 'push' ? 'last_push_at' : 'last_pull_at'}=? WHERE id=?`).run(now(), id),
    setMap: (tid, kind, cmsId, channexId) => q('INSERT INTO maps(tenant_id,kind,cms_id,channex_id) VALUES(?,?,?,?) ON CONFLICT(tenant_id,kind,cms_id) DO UPDATE SET channex_id=excluded.channex_id').run(tid, kind, cmsId, channexId),
    maps(tid) {
      const rows = q('SELECT kind,cms_id,channex_id FROM maps WHERE tenant_id=?').all(tid);
      const m = { room: {}, plan: {}, rooms: {}, plans: {} };
      for (const r of rows) {
        if (r.kind === 'room') { m.room[r.cms_id] = r.channex_id; m.rooms[r.channex_id] = r.cms_id; }
        else { m.plan[r.cms_id] = r.channex_id; const [, p] = r.cms_id.split('|'); m.plans[r.channex_id] = p; }
      }
      return m;
    },
    hasRevision: id => !!q('SELECT 1 FROM revisions WHERE revision_id=?').get(id),
    // payload holds guest personal data, so it is sealed (encrypted when DATA_KEY is set)
    saveRevision(r) {
      return q('INSERT OR IGNORE INTO revisions(revision_id,tenant_id,channex_booking_id,status,ota_code,received_at,payload,problems) VALUES(?,?,?,?,?,?,?,?)')
        .run(r.revisionId, r.tenantId, r.bookingId, r.status, r.otaCode, now(), sealer.seal(r.booking), JSON.stringify(r.problems || [])).changes;
    },
    markAcked: id => q('UPDATE revisions SET acked_at=? WHERE revision_id=?').run(now(), id),
    pending(tid, limit = 100) {
      return q('SELECT * FROM revisions WHERE tenant_id=? AND applied_at IS NULL ORDER BY received_at ASC LIMIT ?').all(tid, limit)
        .map(r => ({ revisionId: r.revision_id, bookingId: r.channex_booking_id, status: r.status, receivedAt: r.received_at, problems: JSON.parse(r.problems), booking: sealer.open(r.payload) }));
    },
    markApplied: (tid, id) => q('UPDATE revisions SET applied_at=? WHERE revision_id=? AND tenant_id=?').run(now(), id, tid).changes,
    counts: tid => q("SELECT COUNT(*) total, SUM(applied_at IS NULL) pending, SUM(problems!='[]') withProblems FROM revisions WHERE tenant_id=?").get(tid),
    // data retention: drop applied revisions older than N days
    purgeApplied: days => q("DELETE FROM revisions WHERE applied_at IS NOT NULL AND applied_at < ?").run(new Date(Date.now() - days * 864e5).toISOString()).changes,
  };
}
