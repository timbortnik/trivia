// Where results are kept (group-stats spec and design D6). Set TEST_TURSO_URL to also run the
// Turso store against a real server, for example ghcr.io/tursodatabase/libsql-server in Docker.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileStore, memoryStore, storeFromEnv, tursoStore } from '../server/store.js';
import type { StatsStore } from '../server/store.js';
import type { GameResult } from '../server/stats.js';

const result = (gameId: string, playedAt: number, nickname: string): GameResult => ({
  gameId, playedAt, nickname, place: 1, score: 900, questions: 10, answered: 9, correct: 8, bestStreak: 3,
  categories: { "Kids' TV": 2, 'Μουσική': 1 },
});

function tempFile(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'trivia-stats-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'stats.json');
}

/** What every store must do. */
async function checkStore(store: StatsStore, code: string): Promise<void> {
  assert.deepEqual(await store.load(code), []);
  const first = [result('g1', 1_800_000_000_000, "O'Neil 🎲"), result('g1', 1_800_000_000_000, 'Tym')];
  await store.save(code, first);
  await store.save(code, first); // a retry after a lost reply
  await store.save(code, [result('g2', 1_800_000_000_001, 'Tym')]);
  const loaded = await store.load(code);
  assert.equal(loaded.length, 3, 'saving twice adds nothing');
  assert.deepEqual(loaded.find((r) => r.nickname === "O'Neil 🎲"), first[0]);
  assert.equal(loaded.at(-1)!.gameId, 'g2', 'oldest first');
  const other = code === 'ZZZZ' ? 'YYYY' : 'ZZZZ';
  assert.deepEqual(await store.load(other), [], 'groups are separate');
  await store.save(other, first);
  await store.remove(code);
  assert.deepEqual(await store.load(code), [], 'removed');
  assert.equal((await store.load(other)).length, 2, 'only that group is removed');
  await store.remove(other);
}

test('memory store', () => checkStore(memoryStore(), 'CORE'));

test('file store keeps results across restarts', async (t) => {
  const file = tempFile(t);
  await checkStore(fileStore(file), 'CORE');
  await fileStore(file).save('KEPT', [result('g1', 1, 'Ann')]);
  assert.equal((await fileStore(file).load('KEPT')).length, 1);
  assert.ok(!existsSync(`${file}.tmp`));
});

test('file store refuses a broken file instead of overwriting it', (t) => {
  const file = tempFile(t);
  writeFileSync(file, '{oops');
  assert.throws(() => fileStore(file), SyntaxError);
});

test('Turso store against a real server', { skip: !process.env.TEST_TURSO_URL && 'TEST_TURSO_URL is not set' }, async () => {
  const letters = Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 25)));
  await checkStore(tursoStore(process.env.TEST_TURSO_URL!, 'local'), letters.join(''));
});

async function fakeTurso(t: TestContext, status: number, reply: object) {
  const requests: { path: string; auth: string; body: any }[] = [];
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      requests.push({ path: req.url ?? '', auth: req.headers.authorization ?? '', body: JSON.parse(data) });
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

test('Turso store: values travel as arguments, never inside the SQL', async (t) => {
  const { url, requests } = await fakeTurso(t, 200, { results: [{ type: 'ok' }, { type: 'ok' }, { type: 'ok' }] });
  const store = tursoStore(url, 'secret');
  await store.save('CORE', [result('g1', 5, "x'); DROP TABLE results; --")]);
  const { path: requestPath, auth, body } = requests[0]!;
  assert.equal(requestPath, '/v2/pipeline');
  assert.equal(auth, 'Bearer secret');
  assert.match(body.requests[0].stmt.sql, /^CREATE TABLE IF NOT EXISTS/);
  assert.ok(!body.requests[1].stmt.sql.includes('DROP'));
  assert.deepEqual(body.requests[1].stmt.args[3], { type: 'integer', value: '5' });
  await store.load('CORE');
  assert.match(requests[1]!.body.requests[0].stmt.sql, /^SELECT/, 'the table is created only once');
});

test('Turso store: failures are errors, without the token', async (t) => {
  const down = await fakeTurso(t, 503, {});
  await assert.rejects(tursoStore(down.url, 'secret').load('CORE'), /HTTP 503/);
  const refused = await fakeTurso(t, 200, { results: [{ type: 'error', error: { message: 'no such column' } }] });
  await assert.rejects(tursoStore(refused.url, 'secret').load('CORE'),
    (err: Error) => /no such column/.test(err.message) && !err.message.includes('secret'));
});

test('the environment chooses the store', (t) => {
  assert.equal(storeFromEnv({}).store.durable, false);
  assert.equal(storeFromEnv({ STATS_FILE: tempFile(t) }).store.durable, true);
  assert.equal(storeFromEnv({ TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: 't' }).store.durable, true);
  assert.throws(() => storeFromEnv({ TURSO_DATABASE_URL: 'libsql://x.turso.io' }), /both/);
});
