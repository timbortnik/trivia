// HTTP surface of the game server (design D8).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { startServer, connect } from './ws-client.js';

test('/healthz returns ok and every other path returns 404', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.port}`;

  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok');

  for (const path of ['/', '/index.html', '/app.js', '/ws']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 404, path);
    await res.text();
  }

  // Sent verbatim (fetch would normalise the path).
  const status = await new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port: server.port, path: '/../package.json' }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 404);
});

test('WebSocket upgrades are accepted only on /ws', async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const good = connect(server.url);
  await good.opened;
  good.close();

  const bad = connect(`ws://127.0.0.1:${server.port}/elsewhere`);
  await assert.rejects(bad.opened);
});
