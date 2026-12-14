import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';
import { sqliteState } from '../src/state.mjs';

let app, base, state, root;
const doc = (n = 0) => ({ users: [], tenants: [], data: {}, n });
const auth = pw => ({ Authorization: 'Basic ' + Buffer.from('x:' + pw).toString('base64') });
const put = (v, d, pw = 'secret-pass') => fetch(base + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...auth(pw) }, body: JSON.stringify({ v, doc: d }) });

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'web-'));
  writeFileSync(join(root, 'index.html'), '<html>app</html>'); writeFileSync(join(root, 'icon.svg'), '<svg/>'); writeFileSync(join(root, 'manifest.webmanifest'), '{}');
  state = sqliteState(':memory:');
  app = createApp({ store: null, service: null, state, config: { corsOrigin: '*', sitePassword: 'secret-pass', webRoot: root, channexKey: '' } });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + app.address().port;
});
after(() => { app.close(); });

test('site gate: no/wrong password is refused, static page served with password', async () => {
  assert.equal((await fetch(base + '/')).status, 401);
  assert.equal((await fetch(base + '/api/state', { headers: auth('nope') })).status, 401);
  const r = await fetch(base + '/', { headers: auth('secret-pass') });
  assert.equal(r.status, 200); assert.match(await r.text(), /app/);
  assert.equal((await fetch(base + '/icon.svg', { headers: auth('secret-pass') })).status, 200);
  assert.equal((await fetch(base + '/../server.mjs', { headers: auth('secret-pass') })).status, 404);
});

test('state: empty, first save, version check, conflict', async () => {
  let r = await (await fetch(base + '/api/state', { headers: auth('secret-pass') })).json();
  assert.deepEqual(r, { v: 0, doc: null });
  r = await put(0, doc(1)); assert.equal(r.status, 200); assert.equal((await r.json()).v, 1);
  r = await put(0, doc(2)); assert.equal(r.status, 409); assert.equal((await r.json()).v, 1);   // second device seeding at the same time loses
  r = await put(1, doc(3)); assert.equal((await r.json()).v, 2);
  r = await put(1, doc(4)); assert.equal(r.status, 409);                                          // stale writer is rejected, not silently overwritten
  const g = await (await fetch(base + '/api/state', { headers: auth('secret-pass') })).json();
  assert.equal(g.v, 2); assert.equal(g.doc.n, 3);
  const same = await (await fetch(base + '/api/state?v=2', { headers: auth('secret-pass') })).json();
  assert.deepEqual(same, { v: 2, same: true });
});

test('state: invalid documents refused', async () => {
  assert.equal((await put(2, { users: 1 })).status, 400);
  assert.equal((await put(-1, doc())).status, 400);
  assert.equal((await put('x', doc())).status, 400);
});

test('channex routes answer 503 when not configured', async () => {
  const r = await fetch(base + '/api/v1/status', { headers: { Authorization: 'Bearer x' } });
  assert.equal(r.status, 503);
});
