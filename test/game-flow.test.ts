// game-flow spec scenarios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULTS, QUESTION_COUNT_CHOICES, QUESTION_SECONDS_CHOICES } from '../server/config.js';
import { startGame, submitAnswer, playAgain, tick, disconnect, joinRoom, nextWake } from '../server/game.js';
import { T0, currentQuestion, failure, makeLobby, makeRoom, ok } from './helpers.js';
import type { Room } from '../server/game.js';

// Compiled to dist/test/, so the page source is two levels up (add-ci-and-typescript D1).
const LOBBY_PAGE = readFileSync(new URL('../../client/index.html', import.meta.url), 'utf8');

const right = (room: Room): number => currentQuestion(room).correct;
const wrong = (room: Room): number => (right(room) + 1) % 4;

test('full game sequence: lobby, (question, reveal) x 10, final', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  const phases = [room.phase];
  startGame(lobby, room, host.id, T0);
  let now = T0;
  while (room.phase !== 'final') {
    phases.push(room.phase);
    now = nextWake(lobby, room)!;
    tick(lobby, room, now);
  }
  phases.push(room.phase);
  const expected = ['lobby', ...Array(10).fill(['question', 'reveal']).flat(), 'final'];
  assert.deepEqual(phases, expected);
});

test('host starts: room moves to the first question', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  assert.deepEqual(startGame(lobby, room, host.id, T0), {});
  assert.equal(room.phase, 'question');
  assert.equal(room.questionIndex, 0);
  assert.equal(room.questions.length, 10);
});

test('non-host cannot start; a started game cannot be started again', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  assert.equal(failure(startGame(lobby, room, bob.id, T0)).code, 'not_host');
  assert.equal(room.phase, 'lobby');
  startGame(lobby, room, host.id, T0);
  assert.equal(failure(startGame(lobby, room, host.id, T0)).code, 'wrong_phase');
});

test('host settings: chosen number of questions and time per question', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  assert.deepEqual(startGame(lobby, room, host.id, T0, { questionSeconds: 45, questionCount: 5 }), {});
  assert.equal(room.questions.length, 5);
  assert.equal(room.deadline, T0 + 45_000);
  tick(lobby, room, T0 + 45_000); // reveal
  tick(lobby, room, nextWake(lobby, room)!); // next question keeps the chosen time
  assert.equal(room.questionIndex, 1);
  assert.equal(room.deadline! - room.questionOpenedAt!, 45_000);
});

test('host settings: values outside the choices are rejected and the game stays in the lobby', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  for (const settings of [{ questionSeconds: 25 }, { questionCount: 7 }, { questionSeconds: '20' }, { questionCount: 0 }]) {
    assert.equal(failure(startGame(lobby, room, host.id, T0, settings)).code, 'bad_message', JSON.stringify(settings));
    assert.equal(room.phase, 'lobby');
  }
});

test('host settings: omitted settings use the defaults (10 questions, 20 s)', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  ok(startGame(lobby, room, host.id, T0, {}));
  assert.equal(room.questions.length, 10);
  assert.equal(room.deadline, T0 + 20_000);
});

test('host settings: a later game can use different settings', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  ok(startGame(lobby, room, host.id, T0, { questionSeconds: 10, questionCount: 5 }));
  let now = T0;
  while (room.phase !== 'final') tick(lobby, room, (now = nextWake(lobby, room)!));
  ok(playAgain(lobby, room, host.id, now));
  ok(startGame(lobby, room, host.id, now, { questionSeconds: 60, questionCount: 15 }));
  assert.equal(room.questions.length, 15);
  assert.equal(room.deadline, now + 60_000);
});

// The lobby page lists the choices again, as <option>s (host-game-settings D1).
function lobbyOptions(id: string): { values: number[]; selected: number[] } {
  const select = LOBBY_PAGE.match(new RegExp(`<select id="${id}">([\\s\\S]*?)</select>`));
  assert.ok(select, `client/index.html has <select id="${id}">`);
  const options = [...select[1]!.matchAll(/<option( selected)?>(\d+)<\/option>/g)];
  assert.equal(options.length, select[1]!.split('<option').length - 1, `every option of #${id} is a plain number`);
  return {
    values: options.map((option) => Number(option[2])),
    selected: options.filter((option) => option[1]).map((option) => Number(option[2])),
  };
}

test("host settings: the lobby page offers exactly the server's choices, with the defaults preselected", () => {
  const count = lobbyOptions('question-count');
  assert.deepEqual(count.values, QUESTION_COUNT_CHOICES);
  assert.deepEqual(count.selected, [DEFAULTS.QUESTIONS_PER_GAME]);
  const seconds = lobbyOptions('question-seconds');
  assert.deepEqual(seconds.values, QUESTION_SECONDS_CHOICES);
  assert.deepEqual(seconds.selected, [DEFAULTS.QUESTION_MS / 1000]);
});

test('time runs out: reveal after 20 s, non-answering players get 0', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob, carol] } = makeRoom(lobby, 'Bob', 'Carol');
  startGame(lobby, room, host.id, T0);
  assert.equal(room.deadline, T0 + 20_000);
  submitAnswer(lobby, room, host.id, 0, right(room), T0 + 1000);
  tick(lobby, room, T0 + 19_999);
  assert.equal(room.phase, 'question');
  tick(lobby, room, T0 + 20_000);
  assert.equal(room.phase, 'reveal');
  assert.equal(bob.score, 0);
  assert.equal(carol.score, 0);
  assert.ok(host.score > 0);
});

test('everyone answers quickly: reveal immediately', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob, carol] } = makeRoom(lobby, 'Bob', 'Carol');
  startGame(lobby, room, host.id, T0);
  submitAnswer(lobby, room, host.id, 0, 0, T0 + 2000);
  submitAnswer(lobby, room, bob.id, 0, 1, T0 + 4000);
  assert.equal(room.phase, 'question');
  submitAnswer(lobby, room, carol.id, 0, 2, T0 + 6000);
  assert.equal(room.phase, 'reveal');
  assert.equal(room.deadline, T0 + 6000 + 8000);
});

test('disconnected player does not hold up the question', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob, carol] } = makeRoom(lobby, 'Bob', 'Carol');
  disconnect(lobby, room, carol.id, T0);
  startGame(lobby, room, host.id, T0);
  submitAnswer(lobby, room, host.id, 0, 0, T0 + 1000);
  submitAnswer(lobby, room, bob.id, 0, 0, T0 + 2000);
  assert.equal(room.phase, 'reveal');
});

test('the last unanswered player disconnecting closes the question', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  startGame(lobby, room, host.id, T0);
  submitAnswer(lobby, room, host.id, 0, 0, T0 + 1000);
  disconnect(lobby, room, bob.id, T0 + 2000);
  assert.equal(room.phase, 'reveal');
});

test('changing an answer: the second answer is ignored', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  startGame(lobby, room, host.id, T0);
  submitAnswer(lobby, room, host.id, 0, wrong(room), T0 + 1000);
  const version = room.version;
  assert.deepEqual(submitAnswer(lobby, room, host.id, 0, right(room), T0 + 2000), { ignored: true });
  assert.equal(room.answers.get(host.id)!.option, wrong(room));
  assert.equal(room.version, version);
  assert.ok(bob);
});

test('late answer: rejected even before the timer has fired', () => {
  const { lobby } = makeLobby();
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  startGame(lobby, room, host.id, T0);
  assert.equal(failure(submitAnswer(lobby, room, bob.id, 0, right(room), T0 + 20_000)).code, 'answer_rejected');
  tick(lobby, room, T0 + 20_000);
  assert.equal(bob.score, 0);
});

test('answers for the wrong question, invalid options, or outside a question are rejected', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby, 'Bob');
  assert.equal(failure(submitAnswer(lobby, room, host.id, 0, 0, T0)).code, 'answer_rejected', 'in lobby');
  startGame(lobby, room, host.id, T0);
  assert.equal(failure(submitAnswer(lobby, room, host.id, 1, 0, T0 + 1)).code, 'answer_rejected', 'wrong index');
  assert.equal(failure(submitAnswer(lobby, room, host.id, 0, 4, T0 + 1)).code, 'answer_rejected', 'option 4');
  assert.equal(failure(submitAnswer(lobby, room, host.id, 0, -1, T0 + 1)).code, 'answer_rejected', 'option -1');
  assert.equal(failure(submitAnswer(lobby, room, host.id, 0, 1.5, T0 + 1)).code, 'answer_rejected', 'option 1.5');
  assert.equal(room.answers.size, 0);
});

test('reveal lasts 8 s, then the next question; the last reveal leads to final', () => {
  const { lobby } = makeLobby({ QUESTIONS_PER_GAME: 2 });
  const { room, host } = makeRoom(lobby);
  startGame(lobby, room, host.id, T0);
  submitAnswer(lobby, room, host.id, 0, 0, T0 + 1000);
  assert.equal(room.phase, 'reveal');
  tick(lobby, room, T0 + 8999);
  assert.equal(room.phase, 'reveal');
  tick(lobby, room, T0 + 9000);
  assert.equal(room.phase, 'question');
  assert.equal(room.questionIndex, 1);
  submitAnswer(lobby, room, host.id, 1, 0, T0 + 10_000);
  tick(lobby, room, T0 + 18_000);
  assert.equal(room.phase, 'final');
  assert.equal(room.deadline, null);
  assert.equal(nextWake(lobby, room), null);
});

test('late joiner mid-question can answer and starts with 0 points', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  startGame(lobby, room, host.id, T0);
  const { player: dave } = ok(joinRoom(lobby, room.code, 'Dave', T0 + 8000));
  assert.equal(dave.score, 0);
  assert.deepEqual(submitAnswer(lobby, room, dave.id, 0, right(room), T0 + 9000), {});
  assert.equal(room.phase, 'question', 'host has not answered yet');
});

test('play again: lobby with the same players, scores reset, new questions drawn', () => {
  const { lobby, draws } = makeLobby({ QUESTIONS_PER_GAME: 2 });
  const { room, host, players: [bob] } = makeRoom(lobby, 'Bob');
  startGame(lobby, room, host.id, T0);
  const firstIds = room.questions.map((q) => q.id);
  submitAnswer(lobby, room, host.id, 0, right(room), T0 + 100);
  submitAnswer(lobby, room, bob.id, 0, right(room), T0 + 100);
  while (room.phase !== 'final') tick(lobby, room, nextWake(lobby, room)!);
  assert.ok(host.score > 0);

  assert.equal(failure(playAgain(lobby, room, bob.id, T0)).code, 'not_host');
  assert.deepEqual(playAgain(lobby, room, host.id, T0), {});
  assert.equal(room.phase, 'lobby');
  assert.deepEqual([...room.players.values()].map((p) => p.score), [0, 0]);
  assert.equal(room.players.size, 2);

  startGame(lobby, room, host.id, T0);
  assert.deepEqual([...draws[1]!], firstIds, 'second draw excludes the first game');
  assert.ok(room.questions.every((q) => !firstIds.includes(q.id)));
});

test('play again is only allowed in final', () => {
  const { lobby } = makeLobby();
  const { room, host } = makeRoom(lobby);
  assert.equal(failure(playAgain(lobby, room, host.id, T0)).code, 'wrong_phase');
});
