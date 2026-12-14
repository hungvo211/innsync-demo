// Environment configuration. Secrets only come from environment variables, never from code.
export function loadConfig(env = process.env) {
  const need = (k) => { if (!env[k]) throw new Error(`Missing env ${k}`); return env[k]; };
  return {
    port: Number(env.PORT || 8080),
    dbPath: env.DB_PATH || './data/innsync.db',
    channexKey: need('CHANNEX_API_KEY'),
    channexBase: env.CHANNEX_BASE || 'https://staging.channex.io/api/v1',
    adminToken: need('ADMIN_TOKEN'),                 // provisioning API (Innsync staff only)
    webhookSecret: need('WEBHOOK_SECRET'),           // shared secret sent by Channex in X-Channex-Webhook-Secret
    publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''), // https://api.example.vn (needed to register the webhook)
    dataKey: env.DATA_KEY || '',                     // 32+ chars: encrypts guest data at rest (AES-256-GCM)
    pollSeconds: Number(env.POLL_SECONDS || 120),    // fallback feed polling (0 = off)
    corsOrigin: env.CORS_ORIGIN || '*',
  };
}
