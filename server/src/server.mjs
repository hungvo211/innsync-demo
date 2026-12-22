import { loadConfig } from './config.mjs';
import { makeClient } from './channex.mjs';
import { openStore } from './store.mjs';
import { makeService } from './service.mjs';
import { createApp } from './app.mjs';
import { openState } from './state.mjs';

const config = loadConfig();
const store = openStore(config.dbPath, config.dataKey);
const client = config.channexKey ? makeClient({ key: config.channexKey, base: config.channexBase }) : null;
const service = client ? makeService({ store, client, config }) : null;
const state = await openState(config);
const app = createApp({ store, service, config, state, client });
app.listen(config.port, () => console.log(`Innsync server listening on :${config.port} (state: ${state.kind}, Channex ${config.channexKey ? config.channexBase : 'off'}${config.sitePassword ? ', site password on' : ', NO site password'})`));
if (config.pollSeconds > 0 && config.channexKey) setInterval(() => service.pullAll(), config.pollSeconds * 1000).unref();
setInterval(() => store.purgeApplied(30), 6 * 3600 * 1000).unref();
const purgeLeads = () => state.leads.purge(Date.now() - 365 * 86400e3).catch(e => console.error('purge leads:', e.message));   // 12 months, as the privacy policy says
purgeLeads(); setInterval(purgeLeads, 86400e3).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { app.close(); store.close(); state.close(); process.exit(0); });
