// Two-step login: time-based codes (RFC 6238, as used by Google/Microsoft Authenticator) and one-time backup codes.
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { safeEqual, sha256 } from './crypto.mjs';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', STEP = 30;
export const newSecret = () => Array.from(randomBytes(32), b => B32[b & 31]).join('');          // 160 bits
const raw = s => { let v = 0, n = 0; const out = []; for (const c of s) { v = (v << 5) | B32.indexOf(c); n += 5; if (n >= 8) { n -= 8; out.push((v >>> n) & 255); v &= (1 << n) - 1; } } return Buffer.from(out); };
export function codeAt(secret, step) {
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', raw(secret)).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// returns the matching time step (so it can be used only once) or 0; accepts one step of clock difference
export function checkCode(secret, code, now = Date.now()) {
  const s = Math.floor(now / 1000 / STEP), c = String(code).replace(/\D/g, '');
  if (c.length !== 6) return 0;
  let hit = 0; for (const d of [0, -1, 1]) if (safeEqual(codeAt(secret, s + d), c)) hit = hit || s + d;
  return hit;
}
export const uri = (secret, un) => `otpauth://totp/Innsync:${encodeURIComponent(un)}?secret=${secret}&issuer=Innsync`;

const AB = 'abcdefghjkmnpqrstuvwxyz23456789', norm = c => String(c).toLowerCase().replace(/[^a-z0-9]/g, '');
export function newBackup(uid) {
  const codes = Array.from({ length: 8 }, () => [0, 1].map(() => Array.from({ length: 5 }, () => AB[randomInt(AB.length)]).join('')).join('-'));
  return { codes, hashes: codes.map(c => sha256(`isy-bk:${uid}:${norm(c)}`)) };
}
export const backupIndex = (uid, hashes, code) => { const c = norm(code); return c.length === 10 ? (hashes || []).indexOf(sha256(`isy-bk:${uid}:${c}`)) : -1; };
