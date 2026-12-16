// Account maintenance, run on the server (passwords are printed once in the terminal, only hashes are stored):
//   docker compose exec app node src/accounts.mjs replace-demo      remove the demo accounts, create 2 SaaS admins + 1 hotel owner
//   docker compose exec app node src/accounts.mjs reset <username>  new initial password for one account
//   docker compose exec app node src/accounts.mjs reset2 <username> remove two-step login (lost phone); it is set up again at the next login
import { randomBytes, randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { preHash, wrapHash } from './auth.mjs';

const AB = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';       // no 0/O, 1/l/I
const newPw = () => [0, 1, 2, 3].map(() => Array.from({ length: 4 }, () => AB[randomInt(AB.length)]).join('')).join('-');
const isDemo = u => /^u([0-9]|1[01])$/.test(u.id);
const setPw = async u => { const pw = newPw(); u.ph = await wrapHash(preHash(u.id, pw)); u.must = 1; return pw; };           // must: change it at first login

async function edit(state, fn) {
  for (let i = 0; i < 5; i++) {
    const cur = await state.get();
    if (!cur.doc) throw new Error('May chu chua co du lieu: mo trang web, dang nhap mot lan roi chay lai.');
    const d = JSON.parse(cur.doc), out = await fn(d);
    if ((await state.put(cur.v, JSON.stringify(d))).ok) return out;     // someone saved in between: retry on the new version
  }
  throw new Error('Du lieu dang duoc sua lien tuc. Dong cac tab Innsync roi chay lai.');
}

export const replaceDemoAccounts = state => edit(state, async d => {
  const keep = d.users.filter(u => !isDemo(u));
  const hotel = d.tenants.find(t => t.id === 't1') || d.tenants[0];
  if (!hotel || !hotel.org) throw new Error('Khong tim thay khach san mau de gan cho tai khoan chu khach san.');
  const add = await Promise.all([['admin1', 'Quản trị 1', 'admin'], ['admin2', 'Quản trị 2', 'admin'], ['chu.demo', 'Chủ khách sạn (Demo)', 'owner']].map(async ([un, name, role]) => {
    if (keep.some(u => u.un === un)) throw new Error(`Tai khoan ${un} da ton tai - khong thay doi gi. Quen mat khau: accounts.mjs reset ${un}`);
    const u = { id: 'a' + randomBytes(6).toString('hex'), name, un, email: '', role, t: role === 'owner' ? null : '*', org: role === 'owner' ? hotel.org : null, status: 'active' };
    return { u, pw: await setPw(u) };
  }));
  d.users = [...add.map(x => x.u), ...keep];
  const ids = new Set(d.users.map(u => u.id));
  for (const u of d.users) if (u.mgr && !ids.has(u.mgr)) u.mgr = null;
  for (const o of d.orgs || []) if (o.sale && !ids.has(o.sale)) o.sale = null;
  d.nd = 1;                                                             // no demo accounts any more: server-side login replaces the SITE_PASSWORD gate
  return { created: add.map(x => ({ un: x.u.un, name: x.u.name, pw: x.pw })), kept: keep.map(u => u.un) };
});

export const resetPassword = (state, un) => edit(state, async d => {
  const u = d.users.find(x => x.un === un);
  if (!u) throw new Error(`Khong co tai khoan ${un}`);
  return setPw(u);
});

export const reset2fa = (state, un) => edit(state, async d => {
  const u = d.users.find(x => x.un === un);
  if (!u) throw new Error(`Khong co tai khoan ${un}`);
  const had = !!u.tf; delete u.tf; return had;
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { loadConfig } = await import('./config.mjs'), { openState } = await import('./state.mjs');
  const state = await openState(loadConfig());
  try {
    const [cmd, un] = process.argv.slice(2);
    if (cmd === 'replace-demo') {
      const r = await replaceDemoAccounts(state);
      console.log('\n=== LUU NGAY VAO TRINH QUAN LY MAT KHAU (chi hien 1 lan, KHONG chup man hinh gui ai) ===');
      for (const x of r.created) console.log(`${x.un.padEnd(10)} ${x.pw}   ${x.name}`);
      console.log('\nDa xoa cac tai khoan demo cu. Moi tai khoan phai doi mat khau o lan dang nhap dau tien.');
      if (r.kept.length) console.log('Giu nguyen cac tai khoan ban tu tao: ' + r.kept.join(', '));
    } else if (cmd === 'reset' && un) console.log(`Mat khau ban dau moi cua ${un}: ${await resetPassword(state, un)}`);
    else if (cmd === 'reset2' && un) console.log(await reset2fa(state, un) ? `Da go xac thuc hai lop cua ${un}. Lan dang nhap toi se thiet lap lai.` : `${un} chua bat xac thuc hai lop.`);
    else { console.error('Dung: node src/accounts.mjs replace-demo | reset <ten dang nhap> | reset2 <ten dang nhap>'); process.exitCode = 1; }
  } catch (e) { console.error('LOI: ' + e.message); process.exitCode = 1; } finally { await state.close(); }
}
