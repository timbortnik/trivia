// game-rooms spec scenarios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, joinRoom, rejoinRoom, disconnect, tick, findRoom, nextWake, startGame, playAgain } from '../server/game.js';
import type { Lobby, Room } from '../server/game.js';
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
  for (const code of codes) assert.match(String(code), /^[A-HJ-NP-Z]{4}$/, 'generated codes avoid I and O');
});

test('join by code is case-insensitive', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby);
  const result = joinRoom(lobby, room.code.toLowerCase(), 'Bob', T0);
  assert.equal(ok(result).room, room);
  assert.equal(room.players.size, 2);
});

test('an unused code opens the room, case-insensitively, with the visitor as host (scenario)', () => {
  const { lobby } = makeLobby();
  const { room, player } = ok(joinRoom(lobby, 'abcd', 'Bob', T0));
  assert.equal(room.code, 'ABCD');
  assert.equal(findRoom(lobby, 'ABCD'), room);
  assert.equal(room.hostId, player.id);
  assert.equal(room.phase, 'lobby');
  assert.deepEqual([...room.players.values()].map((p) => p.nickname), ['Bob']);
});

test('a link to a room that was deleted opens it again; the next visitor joins it (scenario)', () => {
  const { lobby } = makeLobby();
  const { room: old, host } = makeRoom(lobby);
  const code = old.code;
  disconnect(lobby, old, host.id, T0);
  assert.deepEqual(tick(lobby, old, T0 + 600_000), { deleted: true });
  const reopened = ok(joinRoom(lobby, code, 'Bob', T0 + 700_000));
  assert.notEqual(reopened.room, old);
  assert.equal(reopened.room.code, code);
  assert.equal(reopened.room.hostId, reopened.player.id);
  const next = ok(joinRoom(lobby, code.toLowerCase(), 'Cara', T0 + 700_001));
  assert.equal(next.room, reopened.room);
  assert.equal(reopened.room.hostId, reopened.player.id);
  assert.equal(reopened.room.players.size, 2);
});

test('a chosen word with I or O, like CORE, opens that room (scenario)', () => {
  const { lobby } = makeLobby();
  const { room, player } = ok(joinRoom(lobby, 'core', 'Bob', T0));
  assert.equal(room.code, 'CORE');
  assert.equal(room.hostId, player.id);
  assert.equal(ok(joinRoom(lobby, 'LION', 'Cara', T0)).room.code, 'LION');
});

test('a code that cannot be a room code is refused with room_not_found and opens nothing (scenario)', () => {
  const { lobby } = makeLobby();
  for (const code of ['ABC', 'AB1D', 'ABCDE', 'AB-D', 'ÄBCD', '', '  ']) {
    const result = failure(joinRoom(lobby, code, 'Bob', T0));
    assert.equal(result.code, 'room_not_found', JSON.stringify(code));
    assert.match(result.message, /Room codes are 4 letters\.$/, JSON.stringify(code));
  }
  assert.match(failure(joinRoom(lobby, 'ab1d', 'Bob', T0)).message, /^Room AB1D does not exist\./);
  assert.equal(lobby.rooms.size, 0);
});

test('room limit reached: opening an unused code is refused with server_full (scenario)', () => {
  const { lobby } = makeLobby();
  for (let i = 0; i < 100; i++) assert.ok(ok(createRoom(lobby, `P${i}`, T0)).room);
  const unused = ['ZZZZ', 'YYYY', 'XXXX'].find((code) => !findRoom(lobby, code))!;
  assert.equal(failure(joinRoom(lobby, unused, 'Late', T0)).code, 'server_full');
  assert.equal(lobby.rooms.size, 100);
  assert.equal(findRoom(lobby, unused), null);
});

test('a blank nickname with an unused code is refused with nickname_invalid and opens nothing', () => {
  const { lobby } = makeLobby();
  assert.equal(failure(joinRoom(lobby, 'ABCD', '   ', T0)).code, 'nickname_invalid');
  assert.equal(lobby.rooms.size, 0);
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

test('room is full at 30 players', () => {
  const { lobby } = makeLobby();
  const { room } = makeRoom(lobby, ...Array.from({ length: 29 }, (_, i) => `P${i}`));
  assert.equal(room.players.size, 30);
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
  assert.equal(nextWake(lobby, room), T0 + 61_000, 'first Bob leaves the lobby (returning-players D2)');
  tick(lobby, room, T0 + 61_000);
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

// ---------- away players (returning-players) ----------

const AWAY_MS = 60_000; // PLAYER_AWAY_MS default

/** Starts a game and runs its timers until the final results; nobody answers. Returns the time then. */
function playToFinal(lobby: Lobby, room: Room, hostId: string): number {
  ok(startGame(lobby, room, hostId, T0));
  let now = T0;
  while (room.phase !== 'final') {
    now = room.deadline ?? now;
    tick(lobby, room, now);
  }
  return now;
}

test('away player leaves the lobby at 60 s, not before (scenario)', () => {
  const { lobby } = makeLobby();
  const { room, players: [bob] } = makeRoom(lobby, 'Bob');
  disconnect(lobby, room, bob.id, T0);
  assert.equal(nextWake(lobby, room), T0 + AWAY_MS);
  tick(lobby, room, T0 + AWAY_MS - 1);
  assert.ok(room.players.has(bob.id), 'still there at 59 999 ms');
  const version = room.version;
  tick(lobby, room, T0 + AWAY_MS);
  assert.equal(room.players.has(bob.id), false, 'removed at 60 s');
  assert.ok(room.version > version, 'a new version, so the others see the change');
  assert.equal(nextWake(lobby, room), null);
});

test('short drop in the lobby: back within 60 s, still the same player (scenario)', () => {
  const { lobby } = makeLobby();
  const { room, players: [bob] } = makeRoom(lobby, 'Bob');
  disconnect(lobby, room, bob.id, T0);
  ok(rejoinRoom(lobby, room.code, bob.token, T0 + 30_000));
  assert.equal(bob.disconnectedAt, null);
  tick(lobby, room, T0 + AWAY_MS);
  assert.equal(room.players.get(bob.id), bob);
});

test('host with nobody to take over stays in the lobby with the host role (scenario)', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  disconnect(lobby, room, host.id, T0);
  tick(lobby, room, T0 + 5 * AWAY_MS);
  assert.equal(room.players.get(host.id), host);
  assert.equal(room.hostId, host.id);
});

test('a host who was replaced leaves the lobby at their 60 s mark', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  disconnect(lobby, room, host.id, T0);
  tick(lobby, room, T0 + 15_000);
  assert.equal(room.hostId, bob.id, 'the role moved after the grace period');
  assert.equal(nextWake(lobby, room), T0 + AWAY_MS, 'the former host is now an ordinary away player');
  tick(lobby, room, T0 + AWAY_MS);
  assert.equal(room.players.has(host.id), false);
});

test('away during a game: still in the room with the score, during a question and the final results (scenario)', () => {
  const { lobby } = makeLobby({ QUESTION_MS: 600_000 });
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  ok(startGame(lobby, room, host.id, T0));
  bob.score = 750;
  disconnect(lobby, room, bob.id, T0 + 1000);
  tick(lobby, room, T0 + 5 * 60_000);
  assert.equal(room.phase, 'question');
  assert.equal(room.players.get(bob.id), bob, 'kept during a question after 5 minutes');
  assert.equal(bob.score, 750);

  const { lobby: lobby2 } = makeLobby({ QUESTIONS_PER_GAME: 1 });
  const { room: room2, host: host2, players: [carol] } = makeRoom(lobby2, 'Carol');
  const finalAt = playToFinal(lobby2, room2, host2.id);
  disconnect(lobby2, room2, carol.id, finalAt);
  tick(lobby2, room2, finalAt + 5 * 60_000);
  assert.equal(room2.phase, 'final');
  assert.equal(room2.players.get(carol.id), carol, 'kept during the final results after 5 minutes');
});

test('back to the lobby: Play again removes players away for 60 s or more and keeps the rest (scenario)', () => {
  const { lobby } = makeLobby({ QUESTIONS_PER_GAME: 1 });
  const { room, host, players: [bob, carol, dave] } = makeRoom(lobby, 'Bob', 'Carol', 'Dave');
  const finalAt = playToFinal(lobby, room, host.id);
  disconnect(lobby, room, bob.id, finalAt);
  disconnect(lobby, room, carol.id, finalAt + 50_000);
  ok(playAgain(lobby, room, host.id, finalAt + AWAY_MS));
  assert.equal(room.phase, 'lobby');
  assert.equal(room.players.has(bob.id), false, 'away for 60 s: removed');
  assert.ok(room.players.has(carol.id), 'away for 10 s: kept for now');
  assert.ok(room.players.has(dave.id), 'connected: kept');
  assert.equal(nextWake(lobby, room), finalAt + 50_000 + AWAY_MS, 'Carol leaves at her own 60 s mark');
  tick(lobby, room, finalAt + 50_000 + AWAY_MS);
  assert.equal(room.players.has(carol.id), false);
});

// ---------- taking over an away player (returning-players) ----------

test('back on another device: joining with an away player\'s nickname takes them over (scenario)', () => {
  const { lobby } = makeLobby({ QUESTION_MS: 600_000 });
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  ok(startGame(lobby, room, host.id, T0));
  bob.score = 1500;
  const oldToken = bob.token;
  disconnect(lobby, room, bob.id, T0);
  const version = room.version;
  const { player } = ok(joinRoom(lobby, room.code, 'bOB', T0 + 2 * 60_000));
  assert.equal(player, bob, 'the same player, not a second Bob');
  assert.equal(bob.nickname, 'Bob', 'keeps the original capitalisation');
  assert.equal(bob.score, 1500);
  assert.equal(bob.connected, true);
  assert.equal(bob.disconnectedAt, null);
  assert.notEqual(bob.token, oldToken, 'a new token');
  assert.equal(room.players.size, 2);
  assert.ok(room.version > version, 'the others see Bob connected again');
});

test('the old device comes back after a takeover: its token is refused (scenario)', () => {
  const { lobby } = makeLobby({ QUESTION_MS: 600_000 });
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  ok(startGame(lobby, room, host.id, T0));
  const oldToken = bob.token;
  disconnect(lobby, room, bob.id, T0);
  ok(joinRoom(lobby, room.code, 'Bob', T0 + AWAY_MS));
  assert.equal(failure(rejoinRoom(lobby, room.code, oldToken, T0 + AWAY_MS + 1)).code, 'room_not_found');
  assert.equal(ok(rejoinRoom(lobby, room.code, bob.token, T0 + AWAY_MS + 2)).player, bob, 'the new token works');
});

test('taking over an away host keeps the host role', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  disconnect(lobby, room, host.id, T0);
  const { player } = ok(joinRoom(lobby, room.code, 'host', T0 + 2 * 60_000));
  assert.equal(player, host);
  assert.equal(room.hostId, host.id);
  assert.equal(room.hostLostAt, null);
});

test('full room: taking over an away player works, and the room still has 30 players (scenario)', () => {
  const { lobby } = makeLobby({ QUESTION_MS: 600_000 });
  const { room, host, players } = makeRoom(lobby, ...Array.from({ length: 29 }, (_, i) => `P${i}`));
  ok(startGame(lobby, room, host.id, T0));
  const p5 = players[5]!;
  disconnect(lobby, room, p5.id, T0);
  assert.equal(failure(joinRoom(lobby, room.code, 'Extra', T0 + AWAY_MS)).code, 'room_full');
  assert.equal(ok(joinRoom(lobby, room.code, 'p5', T0 + AWAY_MS)).player, p5);
  assert.equal(room.players.size, 30);
});

test('nickname of a player who only just dropped is still taken (scenario)', () => {
  const { lobby } = makeLobby({ QUESTION_MS: 600_000 });
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  ok(startGame(lobby, room, host.id, T0));
  const token = bob.token;
  disconnect(lobby, room, bob.id, T0);
  assert.equal(failure(joinRoom(lobby, room.code, 'Bob', T0 + 30_000)).code, 'nickname_taken');
  assert.equal(failure(joinRoom(lobby, room.code, 'Bob', T0 + AWAY_MS - 1)).code, 'nickname_taken');
  assert.equal(bob.connected, false, 'Bob is unchanged');
  assert.equal(bob.token, token);
  assert.equal(failure(joinRoom(lobby, room.code, 'HOST', T0 + AWAY_MS)).code, 'nickname_taken', 'a connected player');
});
