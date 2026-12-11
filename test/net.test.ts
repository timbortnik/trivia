// realtime-sync spec scenarios at the protocol level (design D17).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import WsClient from 'ws';
import { startServer, connect, enter } from './ws-client.js';
import type { WebSocketConstructor } from './ws-client.js';
import type { ClientMessage } from '../shared/protocol.js';

test('malformed and invalid messages get bad_message and change no state', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { client, joined } = await enter(server.url, { type: 'create', nickname: 'Host' });
  const room = server.lobby.rooms.get(joined.code)!;
  const version = room.version;

  const cases = [
    'not json',
    '[1,2]',
    JSON.stringify({ nickname: 'x' }),
    JSON.stringify({ type: 'nope' }),
    JSON.stringify({ type: 'join', code: 'ABCD' }),
    JSON.stringify({ type: 'answer', questionIndex: '0', option: 1 }),
    JSON.stringify({ type: 'answer', questionIndex: 0, option: 1.5 }),
  ];
  for (const text of cases) {
    client.send(text);
    const error = await client.next('error');
    assert.equal(error.code, 'bad_message', text);
    assert.ok(error.message.length > 0);
  }
  assert.equal(room.version, version);
  client.close();
});

test('a message over 4 KB closes the connection with 1009', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = connect(server.url);
  await client.opened;
  client.send(JSON.stringify({ type: 'create', nickname: 'x'.repeat(5000) }));
  assert.equal((await client.closed).code, 1009);
});

test('joining an unused code opens that room, with the visitor as host in the lobby', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { client, joined, state } = await enter(server.url, { type: 'join', code: 'qrst', nickname: 'Bob' });
  assert.equal(joined.code, 'QRST');
  assert.equal(state.phase, 'lobby');
  assert.equal(state.you.isHost, true);
  assert.deepEqual(state.players.map((p) => p.nickname), ['Bob']);
  const second = await enter(server.url, { type: 'join', code: 'QRST', nickname: 'Cara' });
  assert.equal(second.state.you.isHost, false);
  assert.equal(second.state.players.length, 2);
  client.close();
  second.client.close();
});

test('refused requests get readable errors: not_in_room, already_in_room, room_not_found', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const lone = connect(server.url);
  await lone.opened;
  lone.send({ type: 'start' });
  assert.equal((await lone.next('error')).code, 'not_in_room');
  lone.send({ type: 'join', code: 'QQ1Q', nickname: 'Bob' });
  const missing = await lone.next('error');
  assert.equal(missing.code, 'room_not_found');
  assert.match(missing.message, /QQ1Q/);

  const { client } = await enter(server.url, { type: 'create', nickname: 'Host' });
  client.send({ type: 'create', nickname: 'Again' });
  assert.equal((await client.next('error')).code, 'already_in_room');
  lone.close();
  client.close();
});

test('snapshot on join, and every change reaches every player with a higher version', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const host = await enter(server.url, { type: 'create', nickname: 'Host' });
  assert.equal(host.state.phase, 'lobby');
  assert.equal(host.state.you.isHost, true);

  const bob = await enter(server.url, { type: 'join', code: host.joined.code.toLowerCase(), nickname: 'Bob' });
  assert.equal(bob.state.players.length, 2);
  const hostSees = await host.client.nextState();
  assert.ok(hostSees.version > host.state.version);
  assert.equal(hostSees.players.length, 2);
  host.client.close();
  bob.client.close();
});

test('start with host settings: chosen count reaches every player; bad settings get bad_message', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const host = await enter(server.url, { type: 'create', nickname: 'Host' });
  host.client.send({ type: 'start', questionSeconds: 'soon', questionCount: 5 } as unknown as ClientMessage);
  const refused = await host.client.next('error');
  assert.equal(refused.code, 'bad_message');
  assert.match(refused.message, /Time per question/);
  host.client.send({ type: 'start', questionSeconds: 10, questionCount: 5 });
  const question = await host.client.nextState((s) => s.phase === 'question');
  assert.equal(question.questionCount, 5);
  const msLeft = question.deadline! - question.serverNow; // snapshot may be built a few ms after the start
  assert.ok(msLeft > 9_000 && msLeft <= 10_000, `${msLeft} ms left`);
  host.client.close();
});

test('rejoin mid-reveal shows the reveal immediately', async (t) => {
  const server = await startServer({ QUESTION_MS: 5000, REVEAL_MS: 5000 });
  t.after(() => server.close());
  const host = await enter(server.url, { type: 'create', nickname: 'Host' });
  host.client.send({ type: 'start' });
  const question = await host.client.nextState((s) => s.phase === 'question');
  host.client.send({ type: 'answer', questionIndex: question.questionIndex!, option: 0 });
  await host.client.nextState((s) => s.phase === 'reveal');
  host.client.close();
  await host.client.closed;

  const back = await enter(server.url, { type: 'rejoin', code: host.joined.code, token: host.joined.token });
  assert.equal(back.joined.playerId, host.joined.playerId);
  assert.equal(back.state.phase, 'reveal');
  assert.equal(back.state.you.choice, 0);
  assert.equal(typeof back.state.reveal?.correct, 'number');
  back.client.close();
});

test('second tab: first connection gets replaced and is closed with 4001; player stays connected', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const first = await enter(server.url, { type: 'create', nickname: 'Host' });
  const second = await enter(server.url, { type: 'rejoin', code: first.joined.code, token: first.joined.token });

  await first.client.next('replaced');
  assert.equal((await first.client.closed).code, 4001);
  await sleep(50);
  const player = server.lobby.rooms.get(first.joined.code)!.players.get(first.joined.playerId)!;
  assert.equal(player.connected, true);
  assert.equal(second.state.players[0]!.connected, true);
  second.client.close();
});

test('client-supplied timing is ignored: points come from server receive time', async (t) => {
  const server = await startServer({ QUESTION_MS: 2000, REVEAL_MS: 5000 });
  t.after(() => server.close());
  const host = await enter(server.url, { type: 'create', nickname: 'Host' });
  host.client.send({ type: 'start' });
  const question = await host.client.nextState((s) => s.phase === 'question');
  await sleep(500);
  const questionIndex = question.questionIndex!;
  const correct = server.lobby.rooms.get(host.joined.code)!.questions[questionIndex]!.correct;
  host.client.send({ type: 'answer', questionIndex, option: correct, elapsedMs: 0 });
  const reveal = await host.client.nextState((s) => s.phase === 'reveal');
  const gained = reveal.reveal!.gained[host.joined.playerId]!;
  assert.ok(gained >= 500 && gained <= 900, `gained ${gained} should reflect ~500 ms elapsed`);
  host.client.close();
});

test('heartbeat: a connection that stops answering pings is closed and the player marked disconnected', async (t) => {
  const server = await startServer({ HEARTBEAT_MS: 100 });
  t.after(() => server.close());
  const silent = await enter(server.url, { type: 'create', nickname: 'Silent' }, {
    Impl: WsClient as unknown as WebSocketConstructor,
    options: { autoPong: false },
  });
  const lively = await enter(server.url, { type: 'join', code: silent.joined.code, nickname: 'Lively' });

  await silent.client.closed;
  const update = await lively.client.nextState((s) =>
    s.players.some((p) => p.nickname === 'Silent' && !p.connected),
  );
  assert.ok(update);
  await sleep(350); // several more heartbeats: the answering client stays connected
  assert.equal(lively.client.ws.readyState, WebSocket.OPEN);
  lively.client.close();
});

test('takeover: joining with an away player\'s nickname returns that player with a new token (returning-players)', async (t) => {
  const server = await startServer({ PLAYER_AWAY_MS: 300, QUESTION_MS: 60_000 });
  t.after(() => server.close());
  const host = await enter(server.url, { type: 'create', nickname: 'Host' });
  const bob = await enter(server.url, { type: 'join', code: host.joined.code, nickname: 'Bob' });
  host.client.send({ type: 'start' }); // during a game, so Bob isn't removed from the lobby meanwhile
  await host.client.nextState((s) => s.phase === 'question');
  bob.client.close();
  await bob.client.closed;
  await host.client.nextState((s) => s.players.some((p) => p.id === bob.joined.playerId && !p.connected));
  await sleep(400); // longer than PLAYER_AWAY_MS

  const back = await enter(server.url, { type: 'join', code: host.joined.code, nickname: 'bob' });
  assert.equal(back.joined.playerId, bob.joined.playerId, 'the same player');
  assert.notEqual(back.joined.token, bob.joined.token, 'a new token');
  assert.equal(back.state.phase, 'question');
  const seen = await host.client.nextState((s) => s.players.some((p) => p.id === bob.joined.playerId && p.connected));
  assert.equal(seen.players.filter((p) => p.nickname === 'Bob').length, 1, 'one Bob, not two');

  const old = connect(server.url);
  await old.opened;
  old.send({ type: 'rejoin', code: host.joined.code, token: bob.joined.token });
  assert.equal((await old.next('error')).code, 'room_not_found', 'the old token no longer works');
  old.close();
  back.client.close();
  host.client.close();
});
