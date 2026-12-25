// Stats over the network: name lookup, the group key, saving, and a store that fails
// (group-stats spec).
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from '../server/store.js';
import type { StatsStore } from '../server/store.js';
import { connect, enter, startServer } from './ws-client.js';
import type { TestServer } from './ws-client.js';

const FAST = { QUESTIONS_PER_GAME: 1, QUESTION_MS: 2000, REVEAL_MS: 50, SAVE_RETRY_MS: 10 };
const durable = (store: StatsStore): StatsStore => ({ ...store, durable: true });

async function start(t: TestContext, store?: StatsStore, overrides = {}): Promise<TestServer> {
  const server = await startServer({ ...FAST, ...overrides }, store);
  t.after(() => server.close());
  return server;
}

/** A group key that no group has. */
const OTHER_KEY = 'A'.repeat(22);

/** Ann and Bob play one game in room CORE; returns their clients on the final screen. */
async function play(url: string, key?: string) {
  const ann = await enter(url, { type: 'join', code: 'CORE', nickname: 'Ann', ...(key && { key }) });
  const bob = await enter(url, { type: 'join', code: 'CORE', nickname: 'Bob' });
  ann.client.send({ type: 'start' });
  await ann.client.nextState((s) => s.phase === 'question');
  await bob.client.nextState((s) => s.phase === 'question');
  ann.client.send({ type: 'answer', questionIndex: 0, option: 0 });
  bob.client.send({ type: 'answer', questionIndex: 0, option: 1 });
  const final = await ann.client.nextState((s) => s.phase === 'final');
  return { ann: ann.client, bob: bob.client, final };
}

async function lookup(url: string, code: string, key: string) {
  const client = connect(url);
  await client.opened;
  client.send({ type: 'lookup', code, key });
  const { players } = await client.next('group');
  client.close();
  return players;
}

test('names and stats survive a server restart', async (t) => {
  const store = durable(memoryStore());
  const first = await startServer(FAST, store);
  const { final } = await play(first.url);
  const key = final.groupKey;
  assert.match(key, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(final.stats?.games, 1);
  assert.equal(final.stats?.saved, true);
  assert.deepEqual((await lookup(first.url, 'core', key)).map((p) => p.inRoom), [true, true], 'both are playing');
  await first.close(); // waits for the save

  const second = await start(t, store);
  assert.deepEqual((await lookup(second.url, 'CORE', key)).map((p) => [p.nickname, p.games, p.inRoom]),
    [['Ann', 1, false], ['Bob', 1, false]]);
  assert.deepEqual(await lookup(second.url, 'ABCD', OTHER_KEY), [], 'an unknown group');
  const { client, state } = await enter(second.url, { type: 'join', code: 'CORE', nickname: 'Ann', key });
  assert.equal(state.groupKey, key, 'the link reopens the same group');
  client.send({ type: 'playAgain' }); // refused; any reply shows the server is alive
  await client.next('error');
  const again = await play2(second.url, client);
  assert.equal(again.stats?.games, 2, 'the new game is added to the old one');
});

async function play2(url: string, ann: Awaited<ReturnType<typeof enter>>['client']) {
  const bob = await enter(url, { type: 'join', code: 'CORE', nickname: 'bob' });
  assert.equal(bob.state.stats?.games, 1, 'the lobby shows earlier games');
  ann.send({ type: 'start' });
  await bob.client.nextState((s) => s.phase === 'question');
  await ann.nextState((s) => s.phase === 'question');
  ann.send({ type: 'answer', questionIndex: 0, option: 0 });
  bob.client.send({ type: 'answer', questionIndex: 0, option: 0 });
  return ann.nextState((s) => s.phase === 'final');
}

test('a lookup with an invalid code is refused, and lookups per connection are limited', async (t) => {
  let loads = 0;
  const memory = memoryStore();
  const { url } = await start(t, { ...memory, load: async (group) => (loads++, memory.load(group)) }, { MAX_LOOKUPS: 2 });
  const client = connect(url);
  await client.opened;
  client.send({ type: 'lookup', code: 'AB1D', key: OTHER_KEY });
  assert.equal((await client.next('error')).code, 'bad_message');
  client.send({ type: 'lookup', code: 'CORE' });
  assert.equal((await client.next('error')).code, 'bad_message', 'a lookup needs a key');
  for (let i = 0; i < 4; i++) {
    client.send({ type: 'lookup', code: 'CORE', key: OTHER_KEY });
    await client.next('group');
  }
  assert.equal(loads, 2);
});

test('the code alone opens no history: only the group key does', async (t) => {
  const store = durable(memoryStore());
  const first = await startServer(FAST, store);
  const { final } = await play(first.url);
  const key = final.groupKey;
  assert.deepEqual(await lookup(first.url, 'CORE', OTHER_KEY), [], 'a wrong key: no names, and nobody shown as in the room');
  assert.deepEqual(await lookup(first.url, 'CORE', 'not a key'), []);
  await first.close();

  const second = await start(t, store);
  const guesser = await enter(second.url, { type: 'join', code: 'CORE', nickname: 'Eve' });
  assert.notEqual(guesser.state.groupKey, key, 'a new group');
  await new Promise((resolve) => setTimeout(resolve, 50)); // its (empty) history is read
  assert.equal(guesser.client.inbox.some((m) => m.type === 'state' && m.stats), false, 'no stats');
  assert.equal((await lookup(second.url, 'CORE', key)).some((p) => p.inRoom), false,
    "the group's lookup doesn't show who is in someone else's room");
});

test("someone without the link opens the code first: the group's key replaces theirs", async (t) => {
  const store = durable(memoryStore());
  const first = await startServer(FAST, store);
  const key = (await play(first.url)).final.groupKey;
  await first.close();

  const { url } = await start(t, store);
  const cat = await enter(url, { type: 'join', code: 'CORE', nickname: 'Cat' });
  const ann = await enter(url, { type: 'join', code: 'CORE', nickname: 'Ann', key });
  assert.equal(ann.state.groupKey, key);
  const catNow = await cat.client.nextState((s) => s.groupKey === key && s.stats?.games === 1);
  assert.equal(catNow.stats?.players.length, 2, "Cat's page gets the group's key and stats too");
  const late = await enter(url, { type: 'join', code: 'CORE', nickname: 'Dan', key: OTHER_KEY });
  assert.equal(late.state.groupKey, key, 'a kept key is not replaced again');
  assert.equal(catNow.you.isHost, true, 'joining with the key takes the host role from nobody');
});

/** A store that already holds one game of a group, and that group's key. */
async function storeWithGame(): Promise<{ store: StatsStore; key: string }> {
  const store = durable(memoryStore());
  const server = await startServer(FAST, store);
  const key = (await play(server.url)).final.groupKey;
  await server.close();
  return { store, key };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 50)); // the room's history is read

test("a room reopened with a key without results takes the group's key", async (t) => {
  const { store, key } = await storeWithGame();
  const { url } = await start(t, store);
  await enter(url, { type: 'join', code: 'CORE', nickname: 'Bob', key: OTHER_KEY }); // made up for an earlier room
  await settle();
  const ann = await enter(url, { type: 'join', code: 'CORE', nickname: 'Ann', key });
  assert.equal(ann.state.groupKey, key);
  await ann.client.nextState((s) => s.stats?.games === 1);
});

test("a key without results that came first doesn't keep out the group's key", async (t) => {
  const { store, key } = await storeWithGame();
  const { url } = await start(t, store);
  await enter(url, { type: 'join', code: 'CORE', nickname: 'Bob' });
  await settle();
  const eve = await enter(url, { type: 'join', code: 'CORE', nickname: 'Eve', key: OTHER_KEY });
  assert.equal(eve.state.groupKey, OTHER_KEY);
  await settle();
  const ann = await enter(url, { type: 'join', code: 'CORE', nickname: 'Ann', key });
  assert.equal(ann.state.groupKey, key);
  await ann.client.nextState((s) => s.stats?.games === 1);
});

test("a room keeps its key if the results can't be read, or if it was just created", async (t) => {
  const { store, key } = await storeWithGame();
  const { url } = await start(t, { ...store, load: () => Promise.reject(new Error('down')) });
  await enter(url, { type: 'join', code: 'CORE', nickname: 'Ann', key });
  await settle();
  const eve = await enter(url, { type: 'join', code: 'CORE', nickname: 'Eve', key: OTHER_KEY });
  assert.equal(eve.state.groupKey, key, "a stranger can't replace a key that may have results");

  const up = await start(t, store);
  const host = await enter(up.url, { type: 'create', nickname: 'Host' });
  await settle();
  const dan = await enter(up.url, { type: 'join', code: host.state.code, nickname: 'Dan', key: OTHER_KEY });
  assert.equal(dan.state.groupKey, host.state.groupKey, 'its link may already be shared');
});

test("a rejoin with the group's key gives it to the room", async (t) => {
  const { store, key } = await storeWithGame();
  const { url } = await start(t, store);
  const cat = await enter(url, { type: 'join', code: 'CORE', nickname: 'Cat' });
  await settle();
  const tab2 = await enter(url, { type: 'rejoin', code: 'CORE', token: cat.joined.token, key });
  assert.equal(tab2.state.you.id, cat.state.you.id, 'the same player');
  assert.equal(tab2.state.groupKey, key);
  await tab2.client.nextState((s) => s.stats?.games === 1);
});

test("if reading fails when the room takes the group's key, the history is read again after the next save", async (t) => {
  const memory = memoryStore();
  const first = await startServer(FAST, durable(memory));
  const key = (await play(first.url)).final.groupKey;
  await first.close();

  let failures = 1;
  const flaky: StatsStore = {
    ...durable(memory),
    load: (group) => (group === key && failures-- > 0 ? Promise.reject(new Error('blip')) : memory.load(group)),
  };
  const { url } = await start(t, flaky);
  const cat = await enter(url, { type: 'join', code: 'CORE', nickname: 'Cat' });
  await new Promise((resolve) => setTimeout(resolve, 50)); // the history of Cat's own key is read
  const ann = await enter(url, { type: 'join', code: 'CORE', nickname: 'Ann', key });
  cat.client.send({ type: 'start' });
  await ann.client.nextState((s) => s.phase === 'question');
  await cat.client.nextState((s) => s.phase === 'question');
  ann.client.send({ type: 'answer', questionIndex: 0, option: 0 });
  cat.client.send({ type: 'answer', questionIndex: 0, option: 1 });
  const final = await ann.client.nextState((s) => s.phase === 'final' && s.stats?.games === 2);
  assert.equal(final.stats?.saved, true);
});

test('a store that is down: the game works, and players are told the stats may be lost', async (t) => {
  let saves = 0;
  const down: StatsStore = {
    durable: true,
    load: () => Promise.reject(new Error('down')),
    save: () => (saves++, Promise.reject(new Error('down'))),
  };
  const { url } = await start(t, down);
  assert.deepEqual(await lookup(url, 'CORE', OTHER_KEY), []);
  const { final } = await play(url);
  assert.equal(final.stats?.games, 1);
  assert.equal(final.stats?.saved, false);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(saves, 3, 'tried three times, then stopped');
});

test('a save that fails once is tried again', async (t) => {
  const memory = memoryStore();
  let failures = 1;
  const flaky: StatsStore = {
    durable: true,
    load: memory.load,
    save: (group, results) => (failures-- > 0 ? Promise.reject(new Error('blip')) : memory.save(group, results)),
  };
  const { url } = await start(t, flaky);
  const { final } = await play(url);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await memory.load(final.groupKey)).length, 2);
});
