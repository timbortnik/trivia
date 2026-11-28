// Shared fixtures for game-core tests. Not a test file itself.
import { makeConfig } from '../server/config.js';
import { createLobby, createRoom, joinRoom } from '../server/game.js';

export const T0 = 1_000_000;

export const QUESTIONS = Array.from({ length: 25 }, (_, i) => ({
  id: i,
  text: `Question ${i}`,
  options: ['A', 'B', 'C', 'D'],
  correct: i % 4,
  category: null,
}));

/** A lobby whose draw() is deterministic and records every exclude set it was given. */
export function makeLobby(overrides = {}) {
  const config = makeConfig(overrides);
  const draws = [];
  const draw = (exclude) => {
    draws.push(new Set(exclude));
    const fresh = QUESTIONS.filter((q) => !exclude.has(q.id));
    return fresh.slice(0, config.QUESTIONS_PER_GAME);
  };
  return { lobby: createLobby({ config, draw }), draws, config };
}

/** A room with a host plus the given extra nicknames, all connected. */
export function makeRoom(lobby, ...others) {
  const { room, player: host } = createRoom(lobby, 'Host', T0);
  const players = others.map((name) => joinRoom(lobby, room.code, name, T0).player);
  return { room, host, players };
}
