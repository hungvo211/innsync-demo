// Shared CMS state (one JSON document + a version counter for optimistic concurrency).
// SQLite file by default; PostgreSQL when DATABASE_URL is set (Render free Postgres etc.).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pgHist, sqliteHist } from './hist.mjs';
import { pgChat, sqliteChat } from './chat.mjs';

export function sqliteState(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id=1), v INTEGER NOT NULL, doc TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, uid TEXT NOT NULL, sub TEXT NOT NULL, at INTEGER NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, at INTEGER NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, lang TEXT NOT NULL)');
  for (const c of ['rooms INTEGER NOT NULL DEFAULT 0', "plan TEXT NOT NULL DEFAULT ''", 'zalo INTEGER NOT NULL DEFAULT 0']) try { db.exec('ALTER TABLE leads ADD COLUMN ' + c); } catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  return {
    kind: 'sqlite', hist: sqliteHist(db), chat: sqliteChat(db),
    leads: {
      async add(l) { db.prepare('INSERT INTO leads (id, at, name, email, phone, lang, rooms, plan, zalo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(l.id, l.at, l.name, l.email, l.phone, l.lang, l.rooms, l.plan, l.zalo); },
      async list() { return db.prepare('SELECT id, at, name, email, phone, lang, rooms, plan, zalo FROM leads ORDER BY at DESC LIMIT 500').all(); },
      async remove(id) { db.prepare('DELETE FROM leads WHERE id=?').run(id); },
      async purge(before) { db.prepare('DELETE FROM leads WHERE at<?').run(before); },
    },
    subs: {
      async save(uid, sub) { db.prepare('INSERT INTO push_subs (endpoint, uid, sub, at) VALUES (?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET uid=excluded.uid, sub=excluded.sub, at=excluded.at').run(sub.endpoint, uid, JSON.stringify(sub), Date.now()); },
      async remove(endpoint) { db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(endpoint); },
      async of(uids) { return uids.length ? db.prepare(`SELECT endpoint, uid, sub FROM push_subs WHERE uid IN (${uids.map(() => '?').join(',')}) ORDER BY at DESC`).all(...uids) : []; },
    },
    async get() { const r = db.prepare('SELECT v, doc FROM app_state WHERE id=1').get(); return r ? { v: r.v, doc: r.doc } : { v: 0, doc: null }; },
    async put(expected, doc) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const r = db.prepare('SELECT v FROM app_state WHERE id=1').get(), cur = r ? r.v : 0;
        if (cur !== expected) { db.exec('ROLLBACK'); return { ok: false, v: cur }; }
        if (r) db.prepare('UPDATE app_state SET v=?, doc=? WHERE id=1').run(cur + 1, doc);
        else db.prepare('INSERT INTO app_state (id, v, doc) VALUES (1, 1, ?)').run(doc);
        db.exec('COMMIT'); return { ok: true, v: cur + 1 };
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },
    async close() { db.close(); },
  };
}

export async function pgState(url) {
  let pg;
  try { pg = (await import('pg')).default; } catch { throw new Error('DATABASE_URL is set but the "pg" package is not installed (npm install)'); }
  const ssl = /localhost|127\.0\.0\.1/.test(url) || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false };
  const pool = new pg.Pool({ connectionString: url, ssl, max: 4 });
  // Idle connections drop when Postgres restarts; without this handler Node exits. The pool reconnects on the next query.
  pool.on('error', e => console.error('postgres connection lost:', e.message));
  await pool.query('CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id=1), v INTEGER NOT NULL, doc TEXT NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, uid TEXT NOT NULL, sub TEXT NOT NULL, at BIGINT NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, at BIGINT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, lang TEXT NOT NULL)');
  await pool.query("ALTER TABLE leads ADD COLUMN IF NOT EXISTS rooms INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS zalo INTEGER NOT NULL DEFAULT 0");
  const hist = await pgHist(pool), chat = await pgChat(pool);
  return {
    kind: 'postgres', hist, chat,
    leads: {
      async add(l) { await pool.query('INSERT INTO leads (id, at, name, email, phone, lang, rooms, plan, zalo) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [l.id, l.at, l.name, l.email, l.phone, l.lang, l.rooms, l.plan, l.zalo]); },
      async list() { return (await pool.query('SELECT id, at, name, email, phone, lang, rooms, plan, zalo FROM leads ORDER BY at DESC LIMIT 500')).rows.map(r => ({ ...r, at: Number(r.at) })); },
      async remove(id) { await pool.query('DELETE FROM leads WHERE id=$1', [id]); },
      async purge(before) { await pool.query('DELETE FROM leads WHERE at<$1', [before]); },
    },
    subs: {
      async save(uid, sub) { await pool.query('INSERT INTO push_subs (endpoint, uid, sub, at) VALUES ($1, $2, $3, $4) ON CONFLICT (endpoint) DO UPDATE SET uid=excluded.uid, sub=excluded.sub, at=excluded.at', [sub.endpoint, uid, JSON.stringify(sub), Date.now()]); },
      async remove(endpoint) { await pool.query('DELETE FROM push_subs WHERE endpoint=$1', [endpoint]); },
      async of(uids) { return (await pool.query('SELECT endpoint, uid, sub FROM push_subs WHERE uid = ANY($1) ORDER BY at DESC', [uids])).rows; },
    },
    async get() { const r = await pool.query('SELECT v, doc FROM app_state WHERE id=1'); return r.rows[0] ? { v: r.rows[0].v, doc: r.rows[0].doc } : { v: 0, doc: null }; },
    async put(expected, doc) {
      if (expected === 0) {
        const r = await pool.query('INSERT INTO app_state (id, v, doc) VALUES (1, 1, $1) ON CONFLICT (id) DO NOTHING RETURNING v', [doc]);
        if (r.rows[0]) return { ok: true, v: 1 };
      } else {
        const r = await pool.query('UPDATE app_state SET v=v+1, doc=$2 WHERE id=1 AND v=$1 RETURNING v', [expected, doc]);
        if (r.rows[0]) return { ok: true, v: r.rows[0].v };
      }
      const c = await pool.query('SELECT v FROM app_state WHERE id=1');
      return { ok: false, v: c.rows[0] ? c.rows[0].v : 0 };
    },
    async close() { await pool.end(); },
  };
}

export async function openState(config) {
  return config.databaseUrl ? pgState(config.databaseUrl) : sqliteState(config.dbPath === ':memory:' ? ':memory:' : config.dbPath.replace(/\.db$/, '') + '-state.db');
}
