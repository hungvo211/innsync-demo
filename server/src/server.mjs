import { loadConfig } from './config.mjs';
import { makeClient } from './channex.mjs';
import { openStore } from './store.mjs';
import { makeService } from './service.mjs';
import { createApp } from './app.mjs';

const config = loadConfig();
const store = openStore(config.dbPath, config.dataKey);
const client = makeClient({ key: config.channexKey, base: config.channexBase });
const service = makeService({ store, client, config });
const app = createApp({ store, service, config });
app.listen(config.port, () => console.log(`Innsync server listening on :${config.port} (Channex ${config.channexBase})`));
if (config.pollSeconds > 0) setInterval(() => service.pullAll(), config.pollSeconds * 1000).unref();
setInterval(() => store.purgeApplied(30), 6 * 3600 * 1000).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { app.close(); store.close(); process.exit(0); });
