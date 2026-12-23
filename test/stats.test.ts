// Awards, round facts and all-time stats (group-stats spec).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameAwards, gameResults, groupMembers, groupStats, roundView } from '../server/stats.js';
import type { ClosedQuestion, GameResult } from '../server/stats.js';
import { snapshot, startGame, submitAnswer, tick } from '../server/game.js';
import { T0, makeLobby, makeRoom } from './helpers.js';
import type { AwardKind } from '../shared/protocol.js';

const RIGHT = 0;
const WRONG = 1;

/** A closed question whose correct option is 0. Answers are [option, ms]; order is the standings after it. */
function closed(order: string, answers: Record<string, [number, number]>, category: string | null = null): ClosedQuestion {
  return {
    category,
    correct: RIGHT,
    order: [...order],
    answers: new Map(Object.entries(answers).map(([id, [option, ms]]) => [id, { option, ms }])),
  };
}

const award = (log: ClosedQuestion[], kind: AwardKind) => gameAwards(log, 20_000).find((a) => a.kind === kind);
const repeat = (count: number, question: ClosedQuestion) => Array.from({ length: count }, () => question);

test('round view: the fastest correct player, streaks, and places moved', () => {
  const log = [
    closed('ab', { a: [RIGHT, 1000], b: [WRONG, 500] }),
    closed('ba', { a: [RIGHT, 5000], b: [RIGHT, 2000] }),
  ];
  assert.deepEqual(roundView(log.slice(0, 1)), { fastest: 'a', streaks: { a: 1, b: 0 }, moves: {} });
  assert.deepEqual(roundView(log), { fastest: 'b', streaks: { a: 2, b: 1 }, moves: { b: 1, a: -1 } });
});

test('round view: nobody is fastest alone, and a missing answer ends a streak', () => {
  const log = [closed('ab', { a: [RIGHT, 1000] }), closed('ab', { b: [WRONG, 1000] })];
  assert.equal(roundView(log.slice(0, 1))!.fastest, null);
  assert.equal(roundView(log)!.streaks.a, 0);
});

test('round view: a late joiner moves nobody', () => {
  const log = [closed('az', { a: [RIGHT, 1000], z: [WRONG, 1] }), closed('abz', { a: [RIGHT, 1000], z: [WRONG, 1] })];
  assert.deepEqual(roundView(log)!.moves, { a: 0, z: 0 });
});

test('no awards and no results for a game with one participant', () => {
  const log = repeat(5, closed('ab', { a: [RIGHT, 1000] }));
  assert.deepEqual(gameAwards(log, 20_000), []);
  const players = new Map([['a', { nickname: 'A', score: 10 }], ['b', { nickname: 'B', score: 0 }]]);
  assert.deepEqual(gameResults(log, players, 'g', 1), []);
});

test('lightning goes to the best average, deep thinker to the slowest other player', () => {
  const log = repeat(3, closed('abc', { a: [RIGHT, 1000], b: [RIGHT, 4000], c: [RIGHT, 9000] }));
  assert.deepEqual(award(log, 'lightning'), { kind: 'lightning', playerIds: ['a'], value: 1000 });
  assert.deepEqual(award(log, 'deepThinker'), { kind: 'deepThinker', playerIds: ['c'], value: 9000 });
});

test('on fire needs three in a row, and ties share it', () => {
  assert.equal(award(repeat(2, closed('ab', { a: [RIGHT, 1], b: [RIGHT, 2] })), 'onFire'), undefined);
  assert.deepEqual(award(repeat(3, closed('ab', { a: [RIGHT, 1], b: [RIGHT, 2] })), 'onFire')!.playerIds, ['a', 'b']);
});

test('buzzer beater: a correct answer in the last 3 seconds; a wrong one does not count', () => {
  assert.deepEqual(award([closed('ab', { a: [RIGHT, 19_500], b: [WRONG, 19_900] })], 'buzzer'),
    { kind: 'buzzer', playerIds: ['a'], value: 500 });
  assert.equal(award([closed('ab', { a: [RIGHT, 16_000], b: [WRONG, 19_900] })], 'buzzer'), undefined);
});

test('lone genius needs at least three participants', () => {
  const two = closed('ab', { a: [RIGHT, 1000], b: [WRONG, 1000] });
  const three = closed('abc', { a: [RIGHT, 1000], b: [WRONG, 1000], c: [WRONG, 1000] });
  assert.equal(award([two], 'loneGenius'), undefined);
  assert.deepEqual(award([three, three], 'loneGenius'), { kind: 'loneGenius', playerIds: ['a'], value: 2 });
});

test('comeback kid: from last to first', () => {
  const answers: Record<string, [number, number]> = { a: [WRONG, 9000], b: [WRONG, 9000], c: [WRONG, 9000] };
  assert.deepEqual(award([closed('abc', answers), closed('bca', answers), closed('cab', answers)], 'comeback'),
    { kind: 'comeback', playerIds: ['c'], value: 2 });
  assert.equal(award([closed('abc', answers), closed('bac', answers)], 'comeback'), undefined, 'one place is not enough');
});

test('bold guesser: the fastest wrong answer; great minds: the pair that agreed most', () => {
  const log = repeat(3, closed('abc', { a: [2, 6000], b: [2, 1200], c: [RIGHT, 9000] }));
  assert.deepEqual(award(log, 'boldGuesser'), { kind: 'boldGuesser', playerIds: ['b'], value: 1200 });
  assert.deepEqual(award(log, 'greatMinds'), { kind: 'greatMinds', playerIds: ['a', 'b'], value: 3 });
});

test('every participant gets at least one award; a spectator gets none', () => {
  const log = repeat(3, closed('abcd', { a: [RIGHT, 1000], b: [WRONG, 9000], c: [3, 9000] }));
  const ids = new Set(gameAwards(log, 20_000).flatMap((a) => a.playerIds));
  assert.deepEqual([...ids].sort(), ['a', 'b', 'c']);
});

test('results: place, streak and categories per participant', () => {
  const log = [
    closed('ab', { a: [RIGHT, 1000], b: [WRONG, 1000] }, 'History'),
    closed('ab', { a: [RIGHT, 1000] }, 'History'),
    closed('ab', { a: [WRONG, 1000], b: [RIGHT, 1000] }, null),
  ];
  const players = new Map([['a', { nickname: 'Ann', score: 1900 }], ['b', { nickname: 'Bob', score: 950 }]]);
  assert.deepEqual(gameResults(log, players, 'g1', 42), [
    { gameId: 'g1', playedAt: 42, nickname: 'Ann', place: 1, score: 1900, questions: 3, answered: 3, correct: 2, bestStreak: 2, categories: { History: 2 } },
    { gameId: 'g1', playedAt: 42, nickname: 'Bob', place: 2, score: 950, questions: 3, answered: 2, correct: 1, bestStreak: 1, categories: {} },
  ]);
});

const result = (gameId: string, playedAt: number, nickname: string, place: number, score: number): GameResult => ({
  gameId, playedAt, nickname, place, score, questions: 10, answered: 10, correct: 5, bestStreak: place, categories: { Music: 1 },
});

test('group stats: names match case-insensitively, latest spelling wins, rival after three games', () => {
  const history = [1, 2, 3].flatMap((n) => [
    result(`g${n}`, n, n === 3 ? 'Manos' : 'manos', n === 2 ? 2 : 1, 7000 + n),
    result(`g${n}`, n, 'Tym', n === 2 ? 1 : 2, 6900),
    ...(n < 3 ? [result(`g${n}`, n, 'Zoe', 3, 6950)] : []),
  ]);
  const { games, players } = groupStats(history);
  assert.equal(games, 3);
  assert.deepEqual(players.map((p) => [p.nickname, p.games, p.wins]), [['Manos', 3, 2], ['Tym', 3, 1], ['Zoe', 2, 0]]);
  assert.deepEqual(players[0], {
    nickname: 'Manos', games: 3, wins: 2, accuracy: 50, bestAverage: 700, bestStreak: 2, favourite: 'Music',
    rival: { nickname: 'Tym', ahead: 2, behind: 1 },
  });
  assert.equal(players[2]!.rival, null, 'two games together are not enough');
});

test('group stats: a game nobody scored in has no winner', () => {
  assert.equal(groupStats([result('g', 1, 'A', 1, 0), result('g', 1, 'B', 2, 0)]).players[0]!.wins, 0);
});

test('group members: most recent first, with who is in the room', () => {
  const history = [result('g1', 1, 'Old', 1, 5), result('g1', 1, 'Tym', 2, 4), result('g2', 2, 'Tym', 1, 5), result('g2', 2, 'New', 2, 1)];
  assert.deepEqual(groupMembers(history, (n) => n === 'New'), [
    { nickname: 'Tym', games: 2, inRoom: false },
    { nickname: 'New', games: 1, inRoom: true },
    { nickname: 'Old', games: 1, inRoom: false },
  ]);
});

test('a whole game: round facts in the reveal, awards at the end, stats there and back in the lobby', () => {
  const { lobby } = makeLobby({ QUESTIONS_PER_GAME: 1 });
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  assert.equal(snapshot(lobby, room, host.id, T0).stats, undefined, 'a new group has no stats');
  startGame(lobby, room, host.id, T0);
  assert.equal(snapshot(lobby, room, host.id, T0).questionMs, 20_000);
  submitAnswer(lobby, room, host.id, 0, room.questions[0]!.correct, T0 + 1000);
  submitAnswer(lobby, room, bob.id, 0, (room.questions[0]!.correct + 1) % 4, T0 + 2000);
  const reveal = snapshot(lobby, room, bob.id, T0 + 2000);
  assert.equal(reveal.reveal?.round?.fastest, host.id);
  assert.equal(reveal.awards, undefined);
  tick(lobby, room, T0 + 60_000);
  const final = snapshot(lobby, room, bob.id, T0 + 60_000);
  assert.ok(final.awards!.length > 0);
  assert.deepEqual(final.stats!.players.map((p) => [p.nickname, p.wins]), [['Host', 1], ['Bob', 0]]);
  assert.equal(room.unsaved.length, 2);
});
