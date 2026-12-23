// Snapshot builder (design D5, D17; realtime-sync spec secrecy and versioning).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, startGame, submitAnswer, tick, disconnect, joinRoom } from '../server/game.js';
import { T0, makeLobby, makeRoom, ok } from './helpers.js';
import type { Room } from '../server/game.js';
import type { StateMessage } from '../shared/protocol.js';

function noTokens(room: Room, snap: StateMessage): void {
  const json = JSON.stringify(snap);
  for (const p of room.players.values()) assert.ok(!json.includes(p.token), `token of ${p.nickname} leaked`);
}

test('lobby snapshot has the D17 shape and no tokens', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  const snap = snapshot(lobby, room, bob.id, T0 + 5);
  assert.deepEqual(snap, {
    type: 'state',
    version: room.version,
    serverNow: T0 + 5,
    code: room.code,
    groupKey: room.groupKey,
    phase: 'lobby',
    questionIndex: null,
    questionCount: 10,
    deadline: null,
    question: null,
    reveal: null,
    players: [
      { id: bob.id, nickname: 'Bob', connected: true, score: 0, answered: false, isHost: false },
      { id: host.id, nickname: 'Host', connected: true, score: 0, answered: false, isHost: true },
    ],
    you: { id: bob.id, isHost: false, choice: null },
  });
  noTokens(room, snap);
});

test('during a question: no correct option, no other choices; own choice in `you`', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  startGame(lobby, room, host.id, T0);
  submitAnswer(lobby, room, host.id, 0, 2, T0 + 1000);
  const forBob = snapshot(lobby, room, bob.id, T0 + 1500);
  const forHost = snapshot(lobby, room, host.id, T0 + 1500);

  assert.equal(forBob.reveal, null);
  assert.deepEqual(Object.keys(forBob.question!).sort(), ['category', 'options', 'text']);
  assert.equal(forBob.you.choice, null);
  assert.equal(forHost.you.choice, 2);
  assert.equal(forBob.players.find((p) => p.id === host.id)!.answered, true);
  assert.equal(forBob.players.find((p) => p.id === bob.id)!.answered, false);
  assert.ok(!JSON.stringify(forBob).includes('"correct"'));
  assert.equal(forBob.deadline, T0 + 20_000);
  noTokens(room, forBob);
});

test('reveal: correct option, every choice, and gained for every player', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob, carol] } = makeRoom(lobby, 'Bob', 'Carol');
  startGame(lobby, room, host.id, T0);
  const correct = room.questions[0]!.correct;
  submitAnswer(lobby, room, host.id, 0, correct, T0);
  submitAnswer(lobby, room, bob.id, 0, (correct + 1) % 4, T0);
  tick(lobby, room, T0 + 20_000);
  const { player: late } = ok(joinRoom(lobby, room.code, 'Late', T0 + 21_000));

  const snap = snapshot(lobby, room, carol.id, T0 + 21_000);
  assert.equal(snap.phase, 'reveal');
  assert.ok(snap.reveal);
  assert.equal(snap.reveal.correct, correct);
  assert.deepEqual(snap.reveal.choices, { [host.id]: correct, [bob.id]: (correct + 1) % 4 });
  assert.deepEqual(snap.reveal.gained, { [host.id]: 1000, [bob.id]: 0, [carol.id]: 0, [late.id]: 0 });
  assert.equal(snap.players[0]!.id, host.id, 'standings order');
  noTokens(room, snap);
});

test('final: no question, no reveal, standings remain', () => {
  const { lobby } = makeLobby({ QUESTIONS_PER_GAME: 1 });
  const { room, host } = makeRoom(lobby);
  startGame(lobby, room, host.id, T0);
  tick(lobby, room, T0 + 20_000);
  tick(lobby, room, T0 + 28_000);
  const snap = snapshot(lobby, room, host.id, T0 + 28_000);
  assert.equal(snap.phase, 'final');
  assert.equal(snap.question, null);
  assert.equal(snap.reveal, null);
  assert.equal(snap.questionIndex, null);
  assert.equal(snap.deadline, null);
  assert.equal(snap.questionCount, 1);
  assert.equal(snap.you.choice, null);
});

test('version increases on every change', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  const versions = [room.version];
  const record = () => versions.push(room.version);
  joinRoom(lobby, room.code, 'Carol', T0); record();
  disconnect(lobby, room, bob.id, T0); record();
  startGame(lobby, room, host.id, T0); record();
  submitAnswer(lobby, room, host.id, 0, 0, T0 + 1); record();
  tick(lobby, room, T0 + 20_000); record();
  tick(lobby, room, T0 + 28_000); record();
  for (let i = 1; i < versions.length; i++) assert.ok(versions[i]! > versions[i - 1]!, `step ${i}: ${versions}`);
});
