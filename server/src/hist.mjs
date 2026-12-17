// Data brought over from a hotel's previous software: old guests and past or cancelled bookings.
// Kept in its own table, outside the shared document, so years of history never slow down daily saving.
// Identity paper numbers and notes are not accepted here.
import { createHash } from 'node:crypto';
import { hotelsOf, resolve } from './auth.mjs';

export const MAX_ROWS = 100_000;
const ID = /^[\w-]{1,40}$/, DAY = /^\d{4}-\d\d-\d\d$/, bad = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
export const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
const phone = v => { let d = String(v ?? '').replace(/\D/g, ''); if (d.startsWith('84') && d.length >= 11) d = '0' + d.slice(2); return d.slice(0, 15); };

function clean(t, im, x) {
  if (!x || !['g', 'b'].includes(x.k)) throw bad('Dữ liệu không hợp lệ');
  const r = { t, im, k: x.k, nm: txt(x.n, 80), nk: norm(txt(x.n, 80)), ph: phone(x.p), em: txt(x.e, 100).toLowerCase(), nat: txt(x.nat, 40), ref: txt(x.c, 40), room: txt(x.u, 40), ci: '', co: '', ng: 0, ch: txt(x.ch, 30), st: x.x ? 'x' : '', amt: 0 };
  if (!r.nm) throw bad('Dữ liệu không hợp lệ');
  if (x.k === 'b') {
    if (!DAY.test(x.ci) || !DAY.test(x.co) || x.co < x.ci) throw bad('Dữ liệu không hợp lệ');
    r.ci = x.ci; r.co = x.co; r.ng = Math.min(3660, Math.round((Date.parse(x.co) - Date.parse(x.ci)) / 864e5)) || 0;
    r.amt = Math.round(Number(x.a)) || 0; if (Math.abs(r.amt) > 1e11) throw bad('Số tiền không hợp lệ');
  }
  // the same file sent twice gives the same ids, so nothing is stored double (i: n-th identical line)
  r.id = createHash('sha256').update([t, r.k, r.ref ? '' : r.nk, r.ref ? '' : r.ph, r.k === 'g' ? r.em : '', r.ref, r.room, r.ci, r.co, Math.round(+x.i) || 0].join('|')).digest('base64url').slice(0, 27);
  r.s = [r.nk, r.ph, r.em, r.ref.toLowerCase()].join(' ');
  return r;
}
const like = q => '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
const who = b => { const w = { n: norm(b.n), p: phone(b.p), e: txt(b.e, 100).toLowerCase() }; return w.n || w.p || w.e ? w : null; };

// one call per action; what a person may do follows the rights of the hotel role
export async function histApi(hist, user, doc, b) {
  const me = resolve(user, doc), t = String(b.t || ''), owner = me.role === 'owner', sees = k => owner || !!(me.P && me.P.v.has(k));
  if (!ID.test(t) || !hotelsOf(user, doc).includes(t)) throw bad('Bạn không có quyền', 403);
  const need = ok => { if (!ok) throw bad('Bạn không có quyền', 403); };
  if (b.op === 'add') {
    need(owner); if (!ID.test(b.im || '') || !Array.isArray(b.rows) || b.rows.length > 1000) throw bad('Dữ liệu không hợp lệ');
    const rows = b.rows.map(x => clean(t, b.im, x));
    const T = doc.tenants.find(x => x.id === t); if (T && T.self && T.status === 'trial' && await hist.count(t) + rows.length > 20_000) throw bad('Bản dùng thử nhận tối đa 20.000 dòng dữ liệu cũ', 413);
    if (await hist.count(t) + rows.length > MAX_ROWS) throw bad('Dữ liệu cũ vượt 100.000 dòng. Hãy chia bớt các năm quá cũ hoặc liên hệ Innsync', 413);
    return { added: await hist.add(rows) };
  }
  if (b.op === 'undo') { need(owner); if (!ID.test(b.im || '')) throw bad('Dữ liệu không hợp lệ'); return { removed: await hist.undo(t, b.im) }; }
  if (b.op === 'forget') { need(owner); const w = who(b); if (!w) throw bad('Dữ liệu không hợp lệ'); return { changed: await hist.forget(t, w) }; }
  if (b.op === 'find') { need(sees('guest')); const q = norm(b.q).slice(0, 60), d = phone(b.q); if (q.length < 2) throw bad('Nhập ít nhất 2 ký tự'); return { rows: await hist.find(t, like(d.length >= 6 && !/[a-z]/.test(q) ? d : q), 60) }; }
  if (b.op === 'of') { need(sees('guest')); const w = who(b); return { rows: w && (w.p || w.e) ? await hist.of(t, w, 60) : [] }; }
  if (b.op === 'months') { need(sees('stat')); return { rows: await hist.months(t) }; }
  throw bad('invalid request');
}

const COLS = ['id', 't', 'im', 'k', 'nm', 'nk', 'ph', 'em', 'nat', 'ref', 'room', 'ci', 'co', 'ng', 'ch', 'st', 'amt', 's'], OUT = 'k, nm, ph, em, nat, ref, room, ci, co, ch, st, amt';
const DDL = big => `CREATE TABLE IF NOT EXISTS hist (${COLS.map(c => `${c} ${c === 'amt' ? big : c === 'ng' ? 'INTEGER' : 'TEXT'} NOT NULL`).join(', ')}, PRIMARY KEY (t, id))`;
const num = r => ({ ...r, amt: Number(r.amt) });
const SAME = (n, p, e) => `((ph<>'' AND ph=${p}) OR (em<>'' AND em=${e})) AND (${n}='' OR nk=${n})`;
const GONE = 'Khách đã xóa dữ liệu';

export function sqliteHist(db) {
  db.exec(DDL('INTEGER')); db.exec('CREATE INDEX IF NOT EXISTS hist_co ON hist (t, co)');
  const all = (q, ...a) => db.prepare(q).all(...a).map(r => ({ ...r })), run = (q, ...a) => Number(db.prepare(q).run(...a).changes);
  return {
    async count(t) { return all('SELECT COUNT(*) AS c FROM hist WHERE t=?', t)[0].c; },
    async add(rows) {
      const st = db.prepare(`INSERT INTO hist (${COLS}) VALUES (${COLS.map(() => '?')}) ON CONFLICT DO NOTHING`); let n = 0;
      db.exec('BEGIN'); try { for (const r of rows) n += Number(st.run(...COLS.map(c => r[c])).changes); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return n;
    },
    async undo(t, im) { return run('DELETE FROM hist WHERE t=? AND im=?', t, im); },
    async purge(t) { return run('DELETE FROM hist WHERE t=?', t); },
    async find(t, q, n) { return all(`SELECT ${OUT} FROM hist WHERE t=? AND s LIKE ? ESCAPE '\\' ORDER BY ci DESC, nk LIMIT ?`, t, q, n).map(num); },
    async of(t, w, n) { return all(`SELECT ${OUT} FROM hist WHERE t=? AND k='b' AND ${SAME('?', '?', '?')} ORDER BY ci DESC LIMIT ?`, t, w.p, w.e, w.n, w.n, n).map(num); },
    async months(t) { return all("SELECT substr(co,1,7) AS m, COUNT(*) AS n, SUM(ng) AS ng, SUM(amt) AS amt FROM hist WHERE t=? AND k='b' AND st='' GROUP BY 1 ORDER BY 1 DESC", t).map(num); },
    async forget(t, w) {
      const W = w.p || w.e ? [SAME('?', '?', '?'), [w.p, w.e, w.n, w.n]] : ["ph='' AND em='' AND nk=?", [w.n]];
      return run(`DELETE FROM hist WHERE t=? AND k='g' AND ${W[0]}`, t, ...W[1]) + run(`UPDATE hist SET nm=?, nk='', ph='', em='', nat='', s='' WHERE t=? AND k='b' AND ${W[0]}`, GONE, t, ...W[1]);
    },
  };
}
export async function pgHist(pool) {
  await pool.query(DDL('BIGINT')); await pool.query('CREATE INDEX IF NOT EXISTS hist_co ON hist (t, co)');
  const q = async (s, a) => pool.query(s, a);
  return {
    async count(t) { return Number((await q('SELECT COUNT(*) AS c FROM hist WHERE t=$1', [t])).rows[0].c); },
    async add(rows) { return (await q(`INSERT INTO hist (${COLS}) SELECT ${COLS} FROM jsonb_to_recordset($1::jsonb) AS x(${COLS.map(c => `${c} ${c === 'amt' ? 'bigint' : c === 'ng' ? 'integer' : 'text'}`)}) ON CONFLICT DO NOTHING`, [JSON.stringify(rows)])).rowCount; },
    async undo(t, im) { return (await q('DELETE FROM hist WHERE t=$1 AND im=$2', [t, im])).rowCount; },
    async purge(t) { return (await q('DELETE FROM hist WHERE t=$1', [t])).rowCount; },
    async find(t, s, n) { return (await q(`SELECT ${OUT} FROM hist WHERE t=$1 AND s LIKE $2 ESCAPE '\\' ORDER BY ci DESC, nk LIMIT $3`, [t, s, n])).rows.map(num); },
    async of(t, w, n) { return (await q(`SELECT ${OUT} FROM hist WHERE t=$1 AND k='b' AND ${SAME('$2::text', '$3', '$4')} ORDER BY ci DESC LIMIT $5`, [t, w.n, w.p, w.e, n])).rows.map(num); },
    async months(t) { return (await q("SELECT substr(co,1,7) AS m, COUNT(*)::int AS n, SUM(ng)::int AS ng, SUM(amt) AS amt FROM hist WHERE t=$1 AND k='b' AND st='' GROUP BY 1 ORDER BY 1 DESC", [t])).rows.map(num); },
    async forget(t, w) {
      const W = w.p || w.e ? [SAME('$2::text', '$3', '$4'), [w.n, w.p, w.e]] : ["ph='' AND em='' AND nk=$2", [w.n]], k = W[1].length + 2;
      return (await q(`DELETE FROM hist WHERE t=$1 AND k='g' AND ${W[0]}`, [t, ...W[1]])).rowCount + (await q(`UPDATE hist SET nm=$${k}, nk='', ph='', em='', nat='', s='' WHERE t=$1 AND k='b' AND ${W[0]}`, [t, ...W[1], GONE])).rowCount;
    },
  };
}
