// game-rooms spec scenarios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, joinRoom, rejoinRoom, disconnect, tick, findRoom, nextWake } from '../server/game.js';
import { T0, failure, makeLobby, makeRoom, ok } from './helpers.js';

test('visitor creates a room: 4-letter code without I/O, host role, lobby phase', () => {
  const { lobby } = makeLobby();
  const { room, player } = ok(createRoom(lobby, 'Alice', T0));
  assert.match(room.code, /^[A-HJ-NP-Z]{4}$/);
  assert.equal(room.hostId, player.id);
  assert.equal(room.phase, 'lobby');
  assert.equal(findRoom(lobby, room.code), room);
});

test('room limit reached: the 101st room is refused with server_full', () => {
  const { lobby } = makeLobby();
  for (let i = 0; i < 100; i++) assert.ok(ok(createRoom(lobby, `P${i}`, T0)).room);
  const result = createRoom(lobby, 'Late', T0);
  assert.equal(failure(result).code, 'server_full');
  assert.equal(lobby.rooms.size, 100);
});

test('room codes are unique among existing rooms', () => {
  const { lobby } = makeLobby();
  const codes = new Set();
  for (let i = 0; i < 100; i++) codes.add(ok(createRoom(lobby, `P${i}`, T0)).room.code);
  assert.equal(codes.size, 100);
});

test('join by code is case-insensitive', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby);
  const result = joinRoom(lobby, room.code.toLowerCase(), 'Bob', T0);
  assert.equal(ok(result).room, room);
  assert.equal(room.players.size, 2);
});

test('unknown code is refused with room_not_found', () => {
  const { lobby } = makeLobby();
  makeRoom(lobby);
  assert.equal(failure(joinRoom(lobby, 'ZZZZ', 'Bob', T0)).code, 'room_not_found');
});

test('duplicate nickname (case-insensitive) is refused with nickname_taken', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby, 'alice');
  assert.equal(failure(joinRoom(lobby, room.code, 'Alice', T0)).code, 'nickname_taken');
});

test('blank, too long, or 1-20 character nicknames', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby);
  assert.equal(failure(joinRoom(lobby, room.code, '   ', T0)).code, 'nickname_invalid');
  assert.equal(failure(joinRoom(lobby, room.code, 'x'.repeat(21), T0)).code, 'nickname_invalid');
  assert.equal(failure(createRoom(lobby, '', T0)).code, 'nickname_invalid');
  assert.equal(ok(joinRoom(lobby, room.code, `  ${'y'.repeat(20)}  `, T0)).player.nickname, 'y'.repeat(20));
});

test('room is full at 20 players', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby, ...Array.from({ length: 19 }, (_, i) => `P${i}`));
  assert.equal(room.players.size, 20);
  assert.equal(failure(joinRoom(lobby, room.code, 'Extra', T0)).code, 'room_full');
});

test('page refresh: rejoin with token keeps nickname, score and host role', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby, 'Bob');
  host.score = 1500;
  disconnect(lobby, room, host.id, T0 + 1000);
  const result = rejoinRoom(lobby, room.code, host.token, T0 + 2000);
  assert.equal(ok(result).player, host);
  assert.equal(host.connected, true);
  assert.equal(host.score, 1500);
  assert.equal(room.hostId, host.id);
});

test('rejoin with an unknown token is refused', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby);
  assert.equal(failure(rejoinRoom(lobby, room.code, 'not-a-token', T0)).code, 'room_not_found');
});

test('player drops: marked disconnected, keeps score', () => {
  const { lobby } = makeLobby();
  const { room, players: [bob] } = makeRoom(lobby, 'Bob');
  bob.score = 750;
  disconnect(lobby, room, bob.id, T0 + 1000);
  assert.equal(bob.connected, false);
  assert.equal(bob.score, 750);
  assert.ok(room.players.has(bob.id));
});

test('host leaves the lobby: role moves to the earliest-joined connected player after 15 s', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob, carol] } = makeRoom(lobby, 'Bob', 'Carol');
  disconnect(lobby, room, host.id, T0 + 1000);
  assert.equal(nextWake(lobby, room), T0 + 16_000);
  tick(lobby, room, T0 + 15_999);
  assert.equal(room.hostId, host.id, 'not before the grace period');
  tick(lobby, room, T0 + 16_000);
  assert.equal(room.hostId, bob.id);
  assert.notEqual(room.hostId, carol.id);
});

test('host returning within the grace period keeps the role', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby, 'Bob');
  disconnect(lobby, room, host.id, T0 + 1000);
  rejoinRoom(lobby, room.code, host.token, T0 + 5000);
  tick(lobby, room, T0 + 20_000);
  assert.equal(room.hostId, host.id);
});

test('returning former host rejoins as a regular player', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  disconnect(lobby, room, host.id, T0);
  tick(lobby, room, T0 + 15_000);
  rejoinRoom(lobby, room.code, host.token, T0 + 20_000);
  assert.equal(room.hostId, bob.id);
});

test('host lost with nobody connected: no repeated wake-ups, handover on the next join', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  disconnect(lobby, room, host.id, T0);
  assert.equal(nextWake(lobby, room), T0 + 600_000, 'only the idle-cleanup timer');
  const { player: bob } = ok(joinRoom(lobby, room.code, 'Bob', T0 + 30_000));
  assert.equal(room.hostId, bob.id);
});

test('abandoned room is deleted after 10 minutes and its code can be reused', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  disconnect(lobby, room, host.id, T0);
  disconnect(lobby, room, bob.id, T0 + 1000);
  assert.equal(nextWake(lobby, room), T0 + 601_000);
  assert.deepEqual(tick(lobby, room, T0 + 600_999), {});
  assert.ok(findRoom(lobby, room.code));
  assert.deepEqual(tick(lobby, room, T0 + 601_000), { deleted: true });
  assert.equal(findRoom(lobby, room.code), null);
});

test('rejoining a deleted room says it no longer exists', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  disconnect(lobby, room, host.id, T0);
  tick(lobby, room, T0 + 600_000);
  const result = rejoinRoom(lobby, room.code, host.token, T0 + 600_001);
  assert.equal(failure(result).code, 'room_not_found');
  assert.match(failure(result).message, /no longer exists/);
});
