// Messages with guests, one conversation per booking.
// Kept in their own tables, outside the shared document; the text is sealed (encrypted when DATA_KEY is set).
// Channels: 'web' = the guest's own page (link sent by the hotel). Messages that reach the hotel elsewhere
// (Zalo, Facebook, OTA inbox, phone, email) are written down here by staff so nothing is missed;
// they are a record only and are not sent anywhere.
import { createHash, randomBytes } from 'node:crypto';
import { hotelsOf, resolve } from './auth.mjs';

export const CH = ['web', 'zalo', 'fb', 'ota', 'phone', 'email', 'desk'];
export const KEEP_DAYS = 90;                    // conversations with no activity for this long are deleted
export const LINK_DAYS = 3;                     // a guest link keeps working this many days after check-out
export const LATE_MIN = 10;                     // an unanswered guest message is escalated to the owner after this
const ID = /^[\w-]{1,40}$/, bad = (m, status = 400) => Object.assign(new Error(m), { status });
const hash = k => createHash('sha256').update('isy-guest:' + k).digest('hex');
export const text = (v, n = 1000) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const vnEnd = day => Date.parse(day + 'T23:59:59+07:00');

// who may do what: read with the bookings, write when bookings may be changed; Innsync staff never read guest messages
function rights(user, doc, t) {
  if (!ID.test(t) || !hotelsOf(user, doc).includes(t)) throw bad('Bạn không có quyền', 403);
  const me = resolve(user, doc), owner = me.role === 'owner';
  const read = owner || !!(me.P && me.P.v.has('book')), write = owner || !!(me.P && me.P.e.has('book'));
  if (!read) throw bad('Bạn không có quyền', 403);
  return { me, read, write, boss: owner || !!me.boss };
}
const bookOf = (doc, t, b) => { const d = doc.data[t]; return ID.test(b || '') && d && (d.book || []).find(x => x.id === b) || null; };

// staff side. sealer: makeSealer(DATA_KEY); notify(t, b, kind) is called after a guest-visible change
export async function chatApi(chat, sealer, user, doc, body, base = '') {
  const t = String(body.t || ''), op = body.op;
  if (op === 'sum') {                                                         // waiting conversations in every hotel of this account
    const ids = hotelsOf(user, doc).filter(i => { try { return rights(user, doc, i).read; } catch { return false; } });
    return { hotels: await chat.sum(ids) };
  }
  const R = rights(user, doc, t), need = ok => { if (!ok) throw bad('Bạn không có quyền', 403); };
  if (op === 'list') {
    const rows = await chat.list(t, ['open', 'done'].includes(body.f) ? body.f : 'all', 300);
    return { rows: rows.map(r => ({ ...r, x: r.x ? text(sealer.open(r.x), 140) : '' })) };
  }
  const b = bookOf(doc, t, body.b); if (!b) throw bad('Không tìm thấy đặt phòng', 404);
  if (op === 'get') {
    const th = await chat.thread(t, b.id), msgs = (await chat.msgs(t, b.id, 400)).map(m => ({ ...m, x: sealer.open(m.x) }));
    const link = th && th.tk && th.tx > Date.now() ? { url: base + '/g#' + sealer.open(th.tks), until: th.tx } : null;
    return { th: th ? { st: th.st, lin: th.lin, lout: th.lout, n: th.n } : null, msgs, link };
  }
  need(R.write);
  if (op === 'send') {
    const d = ['out', 'in', 'note'].includes(body.d) ? body.d : 'out', ch = CH.includes(body.ch) ? body.ch : 'web', x = text(body.x);
    if (!x) throw bad('Tin nhắn trống');
    if (d === 'in' && ch === 'web') throw bad('Tin của khách trên trang riêng tự vào đây');
    if (d === 'out' && ch === 'web' && b.st === 'x') throw bad('Đặt phòng đã hủy');
    const m = await chat.add({ t, b: b.id, d, ch: d === 'note' ? 'desk' : ch, by: String(R.me.name || '').slice(0, 60), uid: R.me.id, x: sealer.seal(x) });
    return { ok: true, id: m.id, at: m.at };
  }
  if (op === 'st') { await chat.setSt(t, b.id, body.s === 'done' ? 'done' : 'open'); return { ok: true }; }
  if (op === 'link') {
    if (b.st === 'x') throw bad('Đặt phòng đã hủy');
    const k = randomBytes(18).toString('base64url'), until = vnEnd(b.co) + LINK_DAYS * 864e5;
    if (until < Date.now()) throw bad('Đặt phòng đã kết thúc quá ' + LINK_DAYS + ' ngày');
    await chat.setLink(t, b.id, hash(k), sealer.seal(k), until);
    return { url: base + '/g#' + k, until };
  }
  if (op === 'unlink') { need(R.boss || R.write); await chat.setLink(t, b.id, '', '', 0); return { ok: true }; }
  throw bad('invalid request');
}

// guest side: only the key from the link; sees the booking summary and the messages of the guest page
export async function guestApi(chat, sealer, doc, body) {
  const k = String(body.k || '');
  if (!/^[\w-]{20,40}$/.test(k)) throw bad('Đường dẫn không hợp lệ', 404);
  const th = await chat.byKey(hash(k));
  if (!th || th.tx < Date.now()) throw bad('Đường dẫn đã hết hạn. Vui lòng liên hệ khách sạn.', 404);
  const b = bookOf(doc, th.t, th.b), T = doc.tenants.find(x => x.id === th.t), d = doc.data[th.t];
  if (!b || !T || b.st === 'x' || T.status === 'suspended') throw bad('Đường dẫn đã hết hạn. Vui lòng liên hệ khách sạn.', 404);
  if (body.op === 'send') {
    const x = text(body.x); if (!x) throw bad('Tin nhắn trống');
    const m = await chat.add({ t: th.t, b: b.id, d: 'in', ch: 'web', by: '', uid: '', x: sealer.seal(x) });
    return { ok: true, id: m.id, at: m.at, t: th.t, b: b.id, code: b.code };
  }
  const rn = id => ((d.rooms || []).find(r => r.id === id) || {}).name || '';
  const msgs = (await chat.msgs(th.t, b.id, 400)).filter(m => m.ch === 'web' && m.d !== 'note').map(m => ({ id: m.id, at: m.at, d: m.d, x: sealer.open(m.x) }));
  return {
    hotel: T.name, code: b.code, guest: String(b.guest || '').split(' ').slice(-1)[0], ci: b.ci, co: b.co, cit: b.cit || '14:00', cot: b.cot || '12:00',
    rooms: [...new Set((b.rooms || []).map(r => rn(r.t)).filter(Boolean))], ph: b.ph || '', until: th.tx, msgs,
  };
}

// ----- storage: SQLite and PostgreSQL share the same statements -----
const DDL = big => [
  `CREATE TABLE IF NOT EXISTS chat_msg (t TEXT NOT NULL, id TEXT NOT NULL, b TEXT NOT NULL, at ${big} NOT NULL, d TEXT NOT NULL, ch TEXT NOT NULL, by_name TEXT NOT NULL, uid TEXT NOT NULL, x TEXT NOT NULL, PRIMARY KEY (t, id))`,
  'CREATE INDEX IF NOT EXISTS chat_msg_b ON chat_msg (t, b, at)',
  // st: new = the guest wrote and nobody answered yet, open = answered, done = closed by staff
  `CREATE TABLE IF NOT EXISTS chat_th (t TEXT NOT NULL, b TEXT NOT NULL, st TEXT NOT NULL, lin ${big} NOT NULL, lout ${big} NOT NULL, last ${big} NOT NULL, n INTEGER NOT NULL, esc INTEGER NOT NULL, tk TEXT NOT NULL, tks TEXT NOT NULL, tx ${big} NOT NULL, PRIMARY KEY (t, b))`,
  'CREATE INDEX IF NOT EXISTS chat_th_tk ON chat_th (tk)',
];
const N = r => r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' || (['at', 'lin', 'lout', 'last', 'tx', 'n', 'esc', 'w'].includes(k) && v != null) ? Number(v) : v]));
function make(run, all) {
  const one = async (s, a) => (await all(s, a))[0] || null;
  const thread = async (t, b) => N(await one('SELECT * FROM chat_th WHERE t=? AND b=?', [t, b]));
  const ensure = async (t, b, now) => run("INSERT INTO chat_th (t, b, st, lin, lout, last, n, esc, tk, tks, tx) VALUES (?, ?, 'open', 0, 0, ?, 0, 0, '', '', 0) ON CONFLICT (t, b) DO NOTHING", [t, b, now]);
  return {
    thread,
    async add(m) {
      const at = Date.now(), id = at.toString(36) + randomBytes(5).toString('hex');
      await ensure(m.t, m.b, at);
      await run('INSERT INTO chat_msg (t, id, b, at, d, ch, by_name, uid, x) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [m.t, id, m.b, at, m.d, m.ch, m.by, m.uid, m.x]);
      if (m.d === 'in') await run("UPDATE chat_th SET st='new', lin=?, last=?, n=n+1, esc=CASE WHEN st='new' THEN esc ELSE 0 END WHERE t=? AND b=?", [at, at, m.t, m.b]);
      else if (m.d === 'out') await run("UPDATE chat_th SET st='open', lout=?, last=?, n=0, esc=0 WHERE t=? AND b=?", [at, at, m.t, m.b]);
      else await run('UPDATE chat_th SET last=? WHERE t=? AND b=?', [at, m.t, m.b]);
      return { id, at };
    },
    async msgs(t, b, n) { return (await all('SELECT id, at, d, ch, by_name AS by, x FROM (SELECT * FROM chat_msg WHERE t=? AND b=? ORDER BY at DESC LIMIT ?) z ORDER BY at, id', [t, b, n])).map(N); },
    async list(t, f, n) {
      const w = f === 'open' ? "AND h.st<>'done'" : f === 'done' ? "AND h.st='done'" : '';
      return (await all(`SELECT h.b, h.st, h.lin, h.lout, h.last, h.n, h.tx, m.d, m.ch, m.x FROM chat_th h LEFT JOIN chat_msg m ON m.t=h.t AND m.b=h.b AND m.at=h.last WHERE h.t=? ${w} AND EXISTS (SELECT 1 FROM chat_msg c WHERE c.t=h.t AND c.b=h.b) ORDER BY CASE WHEN h.st='new' THEN 0 ELSE 1 END, h.last DESC LIMIT ?`, [t, n])).map(N)
        .filter((r, i, a) => a.findIndex(z => z.b === r.b) === i);
    },
    async sum(ids) {
      if (!ids.length) return [];
      return (await all(`SELECT t, COUNT(*) AS n, MIN(lin) AS w FROM chat_th WHERE st='new' AND t IN (${ids.map(() => '?').join(',')}) GROUP BY t`, ids)).map(N);
    },
    async setSt(t, b, s) { await ensure(t, b, Date.now()); await run('UPDATE chat_th SET st=?, n=CASE WHEN ?=\'done\' THEN 0 ELSE n END, esc=0 WHERE t=? AND b=?', [s, s, t, b]); },
    async setLink(t, b, tk, tks, tx) { await ensure(t, b, Date.now()); await run('UPDATE chat_th SET tk=?, tks=?, tx=? WHERE t=? AND b=?', [tk, tks, tx, t, b]); },
    async byKey(tk) { return N(await one("SELECT * FROM chat_th WHERE tk=? AND tk<>''", [tk])); },
    // unanswered for too long and not yet escalated: returned once each
    async late(before) {
      const rows = (await all("SELECT t, b, lin FROM chat_th WHERE st='new' AND esc=0 AND lin<?", [before])).map(N);
      for (const r of rows) await run('UPDATE chat_th SET esc=1 WHERE t=? AND b=?', [r.t, r.b]);
      return rows;
    },
    async drop(t, b) { await run('DELETE FROM chat_msg WHERE t=? AND b=?', [t, b]); await run('DELETE FROM chat_th WHERE t=? AND b=?', [t, b]); },
    async purge(t) { await run('DELETE FROM chat_msg WHERE t=?', [t]); await run('DELETE FROM chat_th WHERE t=?', [t]); },
    async old(before) { return (await all('SELECT t, b FROM chat_th WHERE last<?', [before])).map(N); },
    async threads() { return all('SELECT t, b FROM chat_th', []); },
  };
}
export function sqliteChat(db) {
  for (const s of DDL('INTEGER')) db.exec(s);
  return make(async (s, a) => { db.prepare(s).run(...a); }, async (s, a) => db.prepare(s).all(...a).map(r => ({ ...r })));
}
export async function pgChat(pool) {
  for (const s of DDL('BIGINT')) await pool.query(s);
  const pg = s => { let i = 0; return s.replace(/\?/g, () => '$' + ++i); };
  return make(async (s, a) => { await pool.query(pg(s), a); }, async (s, a) => (await pool.query(pg(s), a)).rows);
}

// housekeeping, run once a day: forget quiet conversations and those of bookings that no longer exist
export async function tidy(chat, doc) {
  let n = 0;
  for (const r of await chat.old(Date.now() - KEEP_DAYS * 864e5)) { await chat.drop(r.t, r.b); n++; }
  if (doc) for (const r of await chat.threads()) if (!bookOf(doc, r.t, r.b)) { await chat.drop(r.t, r.b); n++; }
  return n;
}
