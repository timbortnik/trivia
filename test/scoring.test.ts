// scoring spec scenarios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsFor, startGame, submitAnswer, tick, standings } from '../server/game.js';
import { T0, makeLobby, makeRoom, ok } from './helpers.js';

test('points: instant 1000, halfway 750, last moment at least 500', () => {
  assert.equal(pointsFor(0, 20_000), 1000);
  assert.equal(pointsFor(10_000, 20_000), 750);
  assert.equal(pointsFor(19_999, 20_000), 500);
  assert.ok(pointsFor(19_999, 20_000) >= 500);
});

test('bonus is rounded down', () => {
  assert.equal(pointsFor(1, 20_000), 999); // 500 + floor(499.975)
});

test('speed bonus scales with the time the host chose', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  ok(startGame(lobby, room, host.id, T0, { questionSeconds: 60, questionCount: 5 }));
  submitAnswer(lobby, room, host.id, 0, room.questions[0]!.correct, T0 + 30_000); // halfway through 60 s
  assert.equal(host.score, 750);
});

test('correct answer scores by server receive time; wrong answer scores 0', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  startGame(lobby, room, host.id, T0);
  const correct = room.questions[0]!.correct;
  submitAnswer(lobby, room, host.id, 0, correct, T0 + 10_000);
  submitAnswer(lobby, room, bob.id, 0, (correct + 1) % 4, T0 + 1000);
  assert.equal(room.phase, 'reveal');
  assert.equal(host.score, 750);
  assert.equal(bob.score, 0);
  assert.equal(room.gained.get(host.id), 750);
  assert.equal(room.gained.has(bob.id), false);
});

test('early close does not change points', () => {
  const run = (closeEarly: boolean): number => {
    const { lobby } = makeLobby();
    const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
    startGame(lobby, room, host.id, T0);
    const correct = room.questions[0]!.correct;
    submitAnswer(lobby, room, host.id, 0, correct, T0 + 3000);
    if (closeEarly) submitAnswer(lobby, room, bob.id, 0, correct, T0 + 5000);
    else tick(lobby, room, T0 + 20_000);
    return host.score;
  };
  assert.equal(run(true), run(false));
  assert.equal(run(true), 925);
});

test('standings: highest score first; ties by lower correct-answer time, then nickname', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob, carol, dave] } = makeRoom(lobby, 'Bob', 'carol', 'Dave');
  host.score = 1500;
  host.correctMs = 9000;
  bob.score = 1500;
  bob.correctMs = 4000;
  carol.score = 200;
  dave.score = 200;
  assert.deepEqual(standings(room).map((p) => p.nickname), ['Bob', 'Host', 'carol', 'Dave']);
});

test('disconnected players stay in the standings', () => {
  const { lobby } = makeLobby();
  const { room, players: [bob] } = makeRoom(lobby, 'Bob');
  bob.connected = false;
  assert.ok(standings(room).includes(bob));
});
