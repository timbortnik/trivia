// Shared fixtures for game-core tests. Not a test file itself.
import assert from 'node:assert/strict';
import { makeConfig } from '../server/config.js';
import type { Config } from '../server/config.js';
import { createLobby, createRoom, isFailure, joinRoom } from '../server/game.js';
import type { Entered, GameError, Lobby, Player, Room } from '../server/game.js';
import type { DrawnQuestion } from '../server/questions.js';

export const T0 = 1_000_000;

export const QUESTIONS: DrawnQuestion[] = Array.from({ length: 25 }, (_, i) => ({
  id: i,
  text: `Question ${i}`,
  options: ['A', 'B', 'C', 'D'],
  correct: i % 4,
  category: null,
}));

/** The successful result of a game call; fails the test on an error result. */
export function ok<T extends object>(result: T | { error: GameError }): T {
  if (isFailure(result)) assert.fail(`unexpected error ${result.error.code}: ${result.error.message}`);
  return result as T;
}

/** The error of a game call; fails the test if the call succeeded. */
export function failure(result: object): GameError {
  if (!isFailure(result)) assert.fail(`expected an error, got ${JSON.stringify(result)}`);
  return result.error;
}

/** A lobby whose draw() is deterministic and records every exclude set it was given. */
export function makeLobby(overrides: Partial<Config> = {}): { lobby: Lobby; draws: Set<number>[]; config: Config } {
  const config = makeConfig(overrides);
  const draws: Set<number>[] = [];
  const draw = (exclude: ReadonlySet<number>): DrawnQuestion[] => {
    draws.push(new Set(exclude));
    const fresh = QUESTIONS.filter((q) => !exclude.has(q.id));
    return fresh.slice(0, config.QUESTIONS_PER_GAME);
  };
  return { lobby: createLobby({ config, draw }), draws, config };
}

/** A room with a host plus the given extra nicknames, all connected; one player per nickname. */
export function makeRoom<const Names extends string[]>(
  lobby: Lobby,
  ...others: Names
): { room: Room; host: Player; players: { [K in keyof Names]: Player } } {
  const { room, player: host }: Entered = ok(createRoom(lobby, 'Host', T0));
  const players = others.map((name) => ok(joinRoom(lobby, room.code, name, T0)).player);
  return { room, host, players: players as { [K in keyof Names]: Player } };
}

/** The current question of a room that is in the question or reveal phase. */
export function currentQuestion(room: Room): DrawnQuestion {
  const question = room.questionIndex === null ? undefined : room.questions[room.questionIndex];
  assert.ok(question, `room ${room.code} has no current question`);
  return question;
}
