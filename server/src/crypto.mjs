import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const newToken = () => 'isy_' + randomBytes(24).toString('base64url');
export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Field-level encryption for guest personal data (AES-256-GCM). Without a key the value is stored as plain JSON.
export function makeSealer(secret) {
  if (!secret) return { seal: v => 'p:' + JSON.stringify(v), open: s => JSON.parse(s.slice(2)) };
  const key = createHash('sha256').update(secret).digest();
  return {
    seal(v) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([c.update(JSON.stringify(v), 'utf8'), c.final()]);
      return 'e:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
    },
    open(s) {
      if (s.startsWith('p:')) return JSON.parse(s.slice(2));
      const b = Buffer.from(s.slice(2), 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    },
  };
}
