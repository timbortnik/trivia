// Every tunable limit in one place (design D11).
// Modules receive a Config as a parameter; tests build one with makeConfig().

export const DEFAULTS = Object.freeze({
  MAX_ROOMS: 100,
  MAX_PLAYERS: 30,
  QUESTIONS_PER_GAME: 10,
  QUESTION_MS: 20_000,
  REVEAL_MS: 8_000,
  HEARTBEAT_MS: 25_000,
  HOST_GRACE_MS: 15_000,
  PLAYER_AWAY_MS: 60_000, // disconnected this long: removed in the lobby, nickname can be taken over
  ROOM_IDLE_MS: 600_000,
  MAX_MESSAGE_BYTES: 4_096,
  MAX_LOOKUPS: 30, // name lookups per connection (group-stats D5)
  SAVE_RETRY_MS: 2_000, // wait before saving a game's results again (group-stats D7)
});

// What the host may choose when starting a game (host-game-settings D1).
export const QUESTION_SECONDS_CHOICES: readonly number[] = Object.freeze([10, 15, 20, 30, 45, 60]);
export const QUESTION_COUNT_CHOICES: readonly number[] = Object.freeze([5, 10, 15, 20, 30]);

export type ConfigKey = keyof typeof DEFAULTS;
export type Config = Readonly<Record<ConfigKey, number>>;

export function makeConfig(overrides: Partial<Config> = {}): Config {
  for (const [key, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(DEFAULTS, key)) throw new Error(`Unknown config key: ${key}`);
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`Config ${key} must be a positive integer, got ${value}`);
    }
  }
  return Object.freeze({ ...DEFAULTS, ...overrides });
}
