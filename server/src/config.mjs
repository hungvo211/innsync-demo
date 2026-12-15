// Environment configuration. Secrets only come from environment variables, never from code.
export function loadConfig(env = process.env) {
  const opt = (k) => env[k] || '';
  return {
    port: Number(env.PORT || 8080),
    dbPath: env.DB_PATH || './data/innsync.db',
    channexKey: opt('CHANNEX_API_KEY'),           // empty = Channex features off (test deployment)
    channexBase: env.CHANNEX_BASE || 'https://staging.channex.io/api/v1',
    adminToken: opt('ADMIN_TOKEN'),                 // provisioning API (Innsync staff only)
    webhookSecret: opt('WEBHOOK_SECRET'),           // shared secret sent by Channex in X-Channex-Webhook-Secret
    publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''), // https://api.example.vn (needed to register the webhook)
    dataKey: env.DATA_KEY || '',                     // 32+ chars: encrypts guest data at rest (AES-256-GCM)
    pollSeconds: Number(env.POLL_SECONDS || 120),    // fallback feed polling (0 = off)
    corsOrigin: env.CORS_ORIGIN || '*',
    databaseUrl: env.DATABASE_URL || '',              // postgres://... (else SQLite file at DB_PATH)
    sitePassword: env.SITE_PASSWORD || '',            // gate for the shared CMS state + web app (test deployments)
    trustProxy: env.TRUST_PROXY === '1',              // behind Caddy/Nginx: take the client IP from X-Forwarded-For (only when the app is not directly reachable)
    version: /^[0-9a-f]{7,12}$/.test(env.APP_VERSION || '') ? env.APP_VERSION : '',   // commit shown by /healthz
    webRoot: env.WEB_ROOT || '',                      // folder holding index.html, manifest.webmanifest, icon.svg
  };
}
