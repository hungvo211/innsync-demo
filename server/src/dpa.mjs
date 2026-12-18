// Data processing agreement (DPA): text per version in ./legal, filled with both parties, accepted online.
// Records live in orgs[].ctr and are written only here: a normal save keeps the server's copy (keepCtr).
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { TOS } from './plans.mjs';

export const DPA_V = '2026-12-18.2';
const TPL = {}, tpl = v => (TPL[v] ??= readFileSync(new URL(`./legal/dpa-${v}.vi.html`, import.meta.url), 'utf8'));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const STAFFLESS = ['admin', 'dev', 'support', 'head', 'sale'];

export const orgOf = (me, doc) => me.org || (doc.tenants.find(t => t.id === me.t) || {}).org || null;
export const signed = (o, v = DPA_V) => (o.ctr || []).find(c => c.k === 'dpa' && c.v === v) || null;
// self sign-up customers see nothing else until the owner has accepted the current version
export function needDpa(me, doc) {
  if (STAFFLESS.includes(me.role)) return false;
  const o = (doc.orgs || []).find(x => x.id === orgOf(me, doc)); return !!(o && o.self && !signed(o));
}
export function parties(doc, o) {
  const co = (doc.pf && doc.pf.co) || {};
  return {
    ctl: { name: o.name, tax: o.tax, addr: o.addr, rep: o.rep, title: o.title, phone: o.phone, email: o.email, props: doc.tenants.filter(t => t.org === o.id).map(t => t.name).join('; ') },
    pro: { name: co.name || 'Innsync (đang thành lập doanh nghiệp; tên pháp nhân sẽ được bổ sung và thông báo)', tax: co.tax, addr: co.addr, rep: co.rep },
  };
}
export function render(v, p) {
  const f = s => esc(s) || '…', m = { V: esc(v), CTL_NAME: f(p.ctl.name), CTL_TAX: f(p.ctl.tax), CTL_ADDR: f(p.ctl.addr), CTL_REP: f(p.ctl.rep), CTL_TITLE: f(p.ctl.title), CTL_PHONE: f(p.ctl.phone), CTL_EMAIL: f(p.ctl.email), PROPS: f(p.ctl.props), PRO_NAME: f(p.pro.name), PRO_TAX: f(p.pro.tax), PRO_ADDR: f(p.pro.addr), PRO_REP: f(p.pro.rep) };
  return tpl(v).replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => m[k] ?? '…');
}
export const blank = v => tpl(v).replace(/\{\{V\}\}/g, v).replace(/\{\{[A-Z_]+\}\}/g, '…');
const bad = (m, s = 400) => Object.assign(new Error(m), { status: s });

// the owner fills in the hotel's legal details and accepts; returns the new record
export function sign(doc, me, b, ip) {
  if (me.role !== 'owner') throw bad('Chỉ chủ khách sạn được ký thỏa thuận', 403);
  const o = (doc.orgs || []).find(x => x.id === me.org); if (!o) throw bad('Không tìm thấy khách hàng', 404);
  if (b.v !== DPA_V) throw bad('Thỏa thuận vừa có phiên bản mới. Hãy tải lại trang', 409);
  if (b.auth !== true || b.ok !== true) throw bad('Hãy xác nhận cả hai ô');
  const f = { name: txt(b.name, 160), tax: txt(b.tax, 20).replace(/[^\d-]/g, ''), addr: txt(b.addr, 240), rep: txt(b.rep, 80), title: txt(b.title, 60) };
  if (f.name.length < 2) throw bad('Nhập tên khách sạn, hộ kinh doanh hoặc công ty');
  if (f.addr.length < 6) throw bad('Nhập địa chỉ');
  if (f.rep.length < 2 || f.title.length < 2) throw bad('Nhập người đại diện và chức vụ');
  if (f.tax && !/^\d{10}(-\d{3})?$|^\d{12}$/.test(f.tax)) throw bad('Mã số thuế gồm 10 hoặc 13 số (hoặc 12 số với hộ kinh doanh). Có thể để trống');
  if (signed(o)) return signed(o);
  Object.assign(o, f);
  const p = parties(doc, o), t = Date.now(), by = { uid: me.id, un: me.un, by: me.name, ip: String(ip || '').slice(0, 64) };
  const r = { k: 'dpa', v: DPA_V, t, ...by, p, h: createHash('sha256').update(render(DPA_V, p)).digest('hex') };
  o.ctr = [...(o.ctr || []), r];
  if (!o.tos || o.tos.v !== TOS) { o.ctr.push({ k: 'tos', v: TOS, t, ...by }); o.tos = { v: TOS, t, un: me.un }; }
  return r;
}
// a normal save never changes contract records
export function keepCtr(prev, next) {
  for (const o of next.orgs || []) { const q = (prev.orgs || []).find(x => x.id === o.id); if (q && q.ctr) o.ctr = q.ctr; else delete o.ctr; if (q && q.tos) o.tos = q.tos; }
}
