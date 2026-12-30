// Web Push: sends the activity feed to phones, tablets and browsers, also while the app is closed.
// The content is end-to-end encrypted for the device and holds no guest names (it passes Google/Apple/Mozilla/Microsoft servers).
import { createECDH, createHmac, randomBytes } from 'node:crypto';
import { wants, hotelsOf, resolve } from './auth.mjs';

const HOSTS = /^(fcm\.googleapis\.com|[\w.-]+\.push\.services\.mozilla\.com|([\w-]+\.)?push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;
export function validSub(s) {
  try { const u = new URL(s.endpoint); return u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname) && s.endpoint.length < 1000 && /^[\w-]{80,100}=?$/.test(s.keys.p256dh) && /^[\w-]{16,30}={0,2}$/.test(s.keys.auth); } catch { return false; }
}
const ST = { vi: { dirty: 'Chưa dọn', clean: 'Đã dọn', repair: 'Cần sửa chữa' }, en: { dirty: 'Not cleaned', clean: 'Clean', repair: 'Needs repair' } };
const num = v => Number(v || 0).toLocaleString('vi-VN') + '₫';
export function message(e, role, hotel, lang = 'vi') {
  const en = lang === 'en', room = en ? 'Room' : 'Phòng', m = (e.m || []).join(', '), L = en ? { new: 'New booking', cancel: 'Booking cancelled', restore: 'Booking restored', in: 'Checked in', out: 'Checked out' } : { new: 'Đặt phòng mới', cancel: 'Hủy đặt phòng', restore: 'Khôi phục đặt phòng', in: 'Nhận phòng', out: 'Trả phòng' };
  // notes may name a guest, so the text itself stays inside the app
  const from = { hk: ['housekeeping', 'buồng phòng'], owner: ['the owner', 'chủ khách sạn'] }[e.r] || ['the front desk', 'lễ tân'], T = { msg: e.q === 'chk' ? (en ? `Please check the minibar in room ${m}` : `Nhờ kiểm minibar phòng ${m}`) : en ? `Room ${m}: new note from ${e.rn || from[0]}` : `Phòng ${m}: ghi chú mới từ ${e.rn || from[1]}`,
    ...Object.fromEntries([['px', 'Room price changed', 'Đổi tiền phòng'], ['ask', 'Price approval needed', 'Cần duyệt giá'], ['pok', 'New price approved', 'Đã duyệt giá'], ['pno', 'Price request declined', 'Không duyệt giá']].map(([k, a, b]) => [k, `${en ? a : b} ${e.c || ''}${e.k === 'pno' ? '' : `: ${num(e.f)} → ${num(e.z)}`}`])),
    chk: `${room} ${m}: ${en ? 'minibar checked' : 'đã kiểm minibar'}${e.x ? ', ' + e.x : en ? ', nothing used' : ', không dùng gì'}`, bn: en ? `Room ${m}: guest request updated` : `Phòng ${m}: ghi chú của khách vừa đổi` };
  const S = { late: [`${e.by} has not clocked in`, `${e.by} chưa chấm công vào ca`], noout: [`${e.by} has not clocked out`, `${e.by} chưa chấm công ra ca`], early: [`${e.by} left the shift early`, `${e.by} ra ca sớm`], ho: [`${e.by} is handing the shift over to you`, `${e.by} giao ca cho bạn`], hok: [e.z ? `Shift handover: cash ${e.z > 0 ? 'over' : 'short'} ${Math.abs(e.z).toLocaleString('vi-VN')} VND` : 'Shift handed over', e.z ? `Giao ca: tiền mặt ${e.z > 0 ? 'thừa' : 'thiếu'} ${Math.abs(e.z).toLocaleString('vi-VN')}₫` : 'Đã giao ca'] };
  S.bank = e.x ? [`Bank transfer received for ${e.x}: ${(e.z || 0).toLocaleString('vi-VN')} VND`, `Đã nhận ${(e.z || 0).toLocaleString('vi-VN')}₫ chuyển khoản cho ${e.x}`] : [`Bank transfer not matched: ${(e.z || 0).toLocaleString('vi-VN')} VND`, `Tiền về ${(e.z || 0).toLocaleString('vi-VN')}₫ chưa khớp đặt phòng`];
  const CHN = { booking: 'Booking.com', agoda: 'Agoda', expedia: 'Expedia', airbnb: 'Airbnb', traveloka: 'Traveloka' }, cn = e.cn || CHN[e.ch] || 'OTA';
  S.otab = { created: [`New ${cn} booking ${e.x}`, `Đặt phòng mới từ ${cn}: ${e.x}`], updated: [`${cn} changed booking ${e.x}`, `${cn} sửa đặt phòng ${e.x}`], cancelled: [`${cn} cancelled booking ${e.x}`, `${cn} hủy đặt phòng ${e.x}`] }[e.a] || ['OTA booking', 'Đặt phòng OTA'];
  S.cxp = [`OTA booking ${e.x} needs manual handling`, `Đặt phòng OTA ${e.x} cần xử lý tay`];
  S.otal = [`${e.n} ${e.x} bookings overdue for payout`, `${e.n} đặt phòng ${e.x} quá hạn OTA chuyển tiền (${(e.z || 0).toLocaleString('vi-VN')}₫)`];
  if (S[e.k]) return { id: e.id, title: S[e.k][en ? 0 : 1], body: [e.k === 'hok' ? e.by : '', hotel].filter(Boolean).join(' · ') };
  const title = T[e.k] ? T[e.k] : e.k === 'rs' ? `${room} ${m}: ${ST[en ? 'en' : 'vi'][e.s] || ''}` : role === 'hk' ? (en ? `Room ${m} checked out, needs cleaning` : `Phòng ${m} đã trả, cần dọn`) : `${L[e.k] || 'Innsync'} ${e.c || ''}`.trim();
  return { id: e.id, title, body: [!['rs', 'msg', 'chk', 'bn'].includes(e.k) && role !== 'hk' && m ? room + ' ' + m : '', e.by, hotel].filter(Boolean).join(' · ') };
}

export function makePush({ state, secret, contact, send }) {
  // the key pair comes from DATA_KEY, so it survives updates and needs no extra setting
  const priv = secret ? createHmac('sha256', secret).update('innsync-vapid-v1').digest() : randomBytes(32);
  const ec = createECDH('prime256v1'); ec.setPrivateKey(priv);
  const pub = ec.getPublicKey('base64url'), vapidDetails = { subject: contact, publicKey: pub, privateKey: priv.toString('base64url') };
  let wp; send ||= async (sub, body) => { wp ||= (await import('web-push')).default; return wp.sendNotification(sub, body, { vapidDetails, TTL: 3600, urgency: 'high', timeout: 10000 }); };
  const one = async (row, msg) => {
    try { const { lang, ...sub } = JSON.parse(row.sub); await send(sub, JSON.stringify(msg(lang))); return true; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await state.subs.remove(row.endpoint); else console.error('push failed:', e.statusCode || e.code || e.message); return false; }
  };
  return {
    key: pub, vapidDetails,
    async test(uid) { let n = 0; for (const r of await state.subs.of([uid])) if (await one(r, lang => ({ id: 'test' + Date.now(), test: 1, title: 'Innsync', body: lang === 'en' ? 'Notifications are working on this device.' : 'Thông báo đã hoạt động trên thiết bị này.' }))) n++; return n; },
    // a payment was reported (to the platform admins) or checked (to the owner who paid)
    async paid(before, after) {
      const was = new Map((before || []).map(p => [p.id, p.st])), jobs = [];
      for (const p of after.pays || []) {
        const old = was.get(p.id); if (old === p.st) continue;
        const t = after.tenants.find(x => x.id === p.t); if (!t) continue;
        const who = p.st === 'sent' ? after.users.filter(u => u.role === 'admin') : old === 'sent' && (p.st === 'ok' || p.st === 'no') ? after.users.filter(u => u.role === 'owner' && u.org === t.org) : [];
        const text = { sent: ['Khách báo đã chuyển khoản', 'Payment reported'], ok: ['Innsync đã nhận được tiền, gói đã kích hoạt', 'Payment received, your plan is active'], no: ['Innsync chưa tìm thấy khoản chuyển', 'Payment not found'] }[p.st];
        for (const u of who) if (u.status !== 'locked') jobs.push([u.id, lang => ({ id: 'pay' + p.id + p.st, title: text[lang === 'en' ? 1 : 0], body: `${t.name} · ${num(p.amt)} · ${p.ref}` })]);
      }
      if (!jobs.length) return;
      const rows = await state.subs.of([...new Set(jobs.map(j => j[0]))]);
      await Promise.all(rows.flatMap(r => jobs.filter(j => j[0] === r.uid).map(j => one(r, j[1]))));
    },
    // someone forgot their password: staff to their hotel's owner, owners and Innsync staff to the Innsync admins
    async forgot(doc, u) {
      const t = doc.tenants.find(x => x.id === u.t), org = t ? t.org : null;
      const who = doc.users.filter(x => x.status !== 'locked' && x.id !== u.id && (org ? x.role === 'owner' && x.org === org : x.role === 'admin'));
      const msg = lang => ({ id: 'pw' + u.id + Date.now(), title: lang === 'en' ? 'Password reset requested' : 'Yêu cầu đặt lại mật khẩu', body: ['@' + u.un, t ? t.name : ''].filter(Boolean).join(' · ') });
      for (const r of await state.subs.of(who.map(x => x.id))) await one(r, msg);
    },
    // a guest wrote (k 'in': everyone at the hotel who answers bookings) or waited too long (k 'late': owner and managers).
    // No guest name and no message text: those stay inside the app.
    async chat(doc, t, bid, k, wait = 0) {
      const T = doc.tenants.find(x => x.id === t), b = ((doc.data[t] || {}).book || []).find(x => x.id === bid); if (!T || !b) return;
      const rooms = (b.rooms || []).map(r => r && r.u).filter(Boolean).join(', ');
      const who = doc.users.filter(u => u.status !== 'locked' && hotelsOf(u, doc).includes(t)).map(u => resolve(u, doc))
        .filter(m => m.role === 'owner' || (k === 'late' ? m.boss : !!(m.P && m.P.e.has('book'))));
      if (!who.length) return;
      const msg = lang => { const en = lang === 'en'; return { id: `chat.${t}.${bid}.${k}${Date.now()}`, title: k === 'late' ? (en ? `Guest waiting ${wait} min for a reply` : `Khách chờ trả lời ${wait} phút`) : (en ? 'New message from a guest' : 'Tin nhắn mới của khách'), body: [b.code, rooms ? (en ? 'Room ' : 'Phòng ') + rooms : '', T.name].filter(Boolean).join(' · ') }; };
      for (const r of await state.subs.of(who.map(m => m.id))) await one(r, msg);
    },
    // after a save: every new feed entry goes to the people it concerns
    async changed(before, after) {
      const jobs = [];
      for (const t of after.tenants) {
        const old = new Set(((before.data[t.id] || {}).ev || []).map(e => e.id)), add = ((after.data[t.id] || {}).ev || []).filter(e => !old.has(e.id));
        if (!add.length) continue;
        for (const u of after.users) {
          if (u.status === 'locked' || !hotelsOf(u, after).includes(t.id)) continue;
          const me = resolve(u, after), mine = add.filter(e => wants(me, e) && !['cin', 'cout'].includes(e.k)); if (!mine.length) continue;
          const msgs = mine.slice(0, 3).map(e => lang => message(e, me.role, t.name, lang));
          if (mine.length > 3) msgs[2] = lang => ({ id: mine[2].id, title: lang === 'en' ? `${mine.length - 2} more notifications` : `${mine.length - 2} thông báo khác`, body: t.name });
          jobs.push([u.id, msgs]);
        }
      }
      if (!jobs.length) return;
      const rows = await state.subs.of(jobs.map(j => j[0]));
      await Promise.all(rows.flatMap(r => jobs.filter(j => j[0] === r.uid).flatMap(j => j[1].map(m => one(r, m)))));
    },
  };
}
