// Where finished games are kept (group-stats design D6). Three stores with one interface:
// Turso (production), a JSON file (local play), and memory (tests, or nothing configured).

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { nameKey } from './stats.js';
import type { GameResult } from './stats.js';

/** The most results read for one group: about 1,000 games of five players. Older ones stop counting. */
export const MAX_RESULTS = 5000;
const REQUEST_TIMEOUT_MS = 5000;

export interface StatsStore {
  /** False if a server restart loses the results. */
  readonly durable: boolean;
  /** The group's latest results, oldest first. Groups are named by their key (group-stats D5). */
  load(group: string): Promise<GameResult[]>;
  /** Saves the results of one or more games. Saving the same results again changes nothing. */
  save(group: string, results: readonly GameResult[]): Promise<void>;
  /** Deletes every result of the group (group-stats D8). */
  remove(group: string): Promise<void>;
}

const resultKey = (r: GameResult): string => `${r.gameId}:${nameKey(r.nickname)}`;

/** `current` plus the results it doesn't have yet, oldest first. */
export function mergeResults(current: readonly GameResult[], added: readonly GameResult[]): GameResult[] {
  const merged = new Map([...current, ...added].map((r) => [resultKey(r), r]));
  return [...merged.values()].sort((a, b) => a.playedAt - b.playedAt).slice(-MAX_RESULTS);
}

export function memoryStore(): StatsStore {
  const groups = new Map<string, GameResult[]>();
  return {
    durable: false,
    load: async (group) => [...(groups.get(group) ?? [])],
    save: async (group, results) => {
      groups.set(group, mergeResults(groups.get(group) ?? [], results));
    },
    remove: async (group) => {
      groups.delete(group);
    },
  };
}

/** One JSON file holding every group, for playing locally. Throws if the file exists but isn't valid JSON. */
export function fileStore(path: string): StatsStore {
  const groups = new Map<string, GameResult[]>(
    existsSync(path) ? Object.entries(JSON.parse(readFileSync(path, 'utf8')) as Record<string, GameResult[]>) : [],
  );
  const write = (): void => {
    writeFileSync(`${path}.tmp`, JSON.stringify(Object.fromEntries(groups), null, 1));
    renameSync(`${path}.tmp`, path); // never leaves a half-written file
  };
  return {
    durable: true,
    load: async (group) => [...(groups.get(group) ?? [])],
    save: async (group, results) => {
      groups.set(group, mergeResults(groups.get(group) ?? [], results));
      write();
    },
    remove: async (group) => {
      if (groups.delete(group)) write();
    },
  };
}

// ---------- Turso: SQLite over HTTPS, called with fetch, so no new dependency ----------

type SqlValue = { type: 'null' } | { type: 'integer' | 'text'; value: string };
interface Statement {
  sql: string;
  args?: SqlValue[];
}
interface PipelineResult {
  type: string;
  error?: { message?: string };
  response?: { result?: { rows?: SqlValue[][] } };
}

// The key starts with the group and time, so reading a group's latest results is one index scan.
// `group_key` is the group's secret key, not the room code (group-stats D5).
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS results (
  group_key TEXT NOT NULL, played_at INTEGER NOT NULL, game_id TEXT NOT NULL, name_key TEXT NOT NULL,
  nickname TEXT NOT NULL, place INTEGER NOT NULL, score INTEGER NOT NULL, questions INTEGER NOT NULL,
  answered INTEGER NOT NULL, correct INTEGER NOT NULL, best_streak INTEGER NOT NULL, categories TEXT NOT NULL,
  PRIMARY KEY (group_key, played_at, game_id, name_key)
) WITHOUT ROWID`;
const COLUMNS = 'game_id, played_at, nickname, place, score, questions, answered, correct, best_streak, categories';

const text = (value: string): SqlValue => ({ type: 'text', value });
const integer = (value: number): SqlValue => ({ type: 'integer', value: String(value) });

export function tursoStore(databaseUrl: string, token: string): StatsStore {
  const endpoint = new URL('/v2/pipeline', databaseUrl.replace(/^libsql:/, 'https:')).href;
  let tableReady = false;

  /** Runs one statement and returns its rows. */
  async function run(statement: Statement): Promise<SqlValue[][]> {
    const statements = tableReady ? [statement] : [{ sql: CREATE_TABLE }, statement];
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requests: [...statements.map((stmt) => ({ type: 'execute', stmt })), { type: 'close' }] }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`the stats database answered with HTTP ${response.status}`);
    const { results } = (await response.json()) as { results: PipelineResult[] };
    const failed = results.find((r) => r.type !== 'ok');
    if (failed) throw new Error(`the stats database refused a statement: ${failed.error?.message ?? 'no reason given'}`);
    tableReady = true;
    return results[statements.length - 1]?.response?.result?.rows ?? [];
  }

  return {
    durable: true,
    async load(group) {
      const rows = await run({
        sql: `SELECT ${COLUMNS} FROM results WHERE group_key = ? ORDER BY played_at DESC LIMIT ${MAX_RESULTS}`,
        args: [text(group)],
      });
      return rows.map(parseRow).reverse();
    },
    async save(group, results) {
      if (results.length === 0) return;
      // One INSERT, so a game is stored completely or not at all.
      const row = `(${Array(12).fill('?').join(', ')})`;
      await run({
        sql: `INSERT OR IGNORE INTO results (group_key, name_key, ${COLUMNS}) VALUES ${results.map(() => row).join(', ')}`,
        args: results.flatMap((r) => [
          text(group), text(nameKey(r.nickname)), text(r.gameId), integer(r.playedAt), text(r.nickname),
          integer(r.place), integer(r.score), integer(r.questions), integer(r.answered), integer(r.correct),
          integer(r.bestStreak), text(JSON.stringify(r.categories)),
        ]),
      });
    },
    async remove(group) {
      await run({ sql: 'DELETE FROM results WHERE group_key = ?', args: [text(group)] });
    },
  };
}

function parseRow(row: SqlValue[]): GameResult {
  const value = (i: number): string => {
    const cell = row[i];
    if (!cell || cell.type === 'null') throw new Error(`the stats database returned a row without column ${i}`);
    return cell.value;
  };
  return {
    gameId: value(0),
    playedAt: Number(value(1)),
    nickname: value(2),
    place: Number(value(3)),
    score: Number(value(4)),
    questions: Number(value(5)),
    answered: Number(value(6)),
    correct: Number(value(7)),
    bestStreak: Number(value(8)),
    categories: JSON.parse(value(9)) as Record<string, number>,
  };
}

/** The store the environment asks for. */
export function storeFromEnv(env: NodeJS.ProcessEnv): { store: StatsStore; description: string } {
  const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: token, STATS_FILE: file } = env;
  if (url && token) return { store: tursoStore(url, token), description: 'in the Turso database' };
  if (url || token) throw new Error('Set both TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, or neither.');
  if (file) return { store: fileStore(file), description: `in ${file}` };
  return { store: memoryStore(), description: 'in memory only: a restart loses them' };
}
