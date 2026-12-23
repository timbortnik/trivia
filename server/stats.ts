// Stats (group-stats design D1–D4): who did what in a game, the awards at its end, and the
// all-time numbers of a group. Pure functions over plain data; no sockets, no storage.

import type { Award, AwardKind, GroupMember, PlayerStats, RoundView } from '../shared/protocol.js';

/** One closed question, as the stats need it. */
export interface ClosedQuestion {
  category: string | null;
  correct: number;
  /** playerId -> what they chose and how long it took. Only players who answered. */
  answers: ReadonlyMap<string, { option: number; ms: number }>;
  /** Every player id in standings order, after this question's points. */
  order: readonly string[];
}

/** One player's result in one finished game: the only thing that is stored. */
export interface GameResult {
  gameId: string;
  /** Epoch ms when the game ended. */
  playedAt: number;
  nickname: string;
  /** 1-based, among the players who answered at least one question. */
  place: number;
  score: number;
  /** Questions in the game. */
  questions: number;
  answered: number;
  correct: number;
  bestStreak: number;
  /** Correct answers per category. */
  categories: Record<string, number>;
}

/** The name under which results are added up: nicknames are case-insensitive, as in a room. */
export const nameKey = (nickname: string): string => nickname.toLowerCase();

const MAX_LISTED = 30; // as many as fit in a room

const LIGHTNING_MIN_CORRECT = 2;
const DEEP_MIN_CORRECT = 3;
const FIRE_MIN_STREAK = 3;
const BUZZER_MAX_LEFT_MS = 3000;
const BOLD_MAX_MS = 5000;
const COMEBACK_MIN_PLACES = 2;
const MINDS_MIN_SAME = 3;
const RIVAL_MIN_GAMES = 3;

const isCorrect = (q: ClosedQuestion, id: string): boolean => q.answers.get(id)?.option === q.correct;

/** Players who answered at least one question, in final standings order. */
export function participants(log: readonly ClosedQuestion[]): string[] {
  return (log.at(-1)?.order ?? []).filter((id) => log.some((q) => q.answers.has(id)));
}

function streaks(log: readonly ClosedQuestion[], id: string): { current: number; best: number } {
  let current = 0;
  let best = 0;
  for (const q of log) {
    current = isCorrect(q, id) ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { current, best };
}

/** What the reveal screen adds about the question that just closed. */
export function roundView(log: readonly ClosedQuestion[]): RoundView | undefined {
  const last = log.at(-1);
  if (!last) return undefined;
  const right = [...last.answers].filter(([id]) => isCorrect(last, id)).sort((a, b) => a[1].ms - b[1].ms);
  const view: RoundView = {
    // Being the fastest means nothing if nobody else answered.
    fastest: last.answers.size >= 2 ? (right[0]?.[0] ?? null) : null,
    streaks: Object.fromEntries(last.order.map((id) => [id, streaks(log, id).current])),
    moves: {},
  };
  const before = log.at(-2)?.order;
  if (before) {
    // Compare only players present both times, so someone joining late moves nobody.
    const was = before.filter((id) => last.order.includes(id));
    const is = last.order.filter((id) => before.includes(id));
    view.moves = Object.fromEntries(is.map((id, place) => [id, was.indexOf(id) - place]));
  }
  return view;
}

/** Awards for a finished game (D3). None for a game with fewer than two participants. */
export function gameAwards(log: readonly ClosedQuestion[], questionMs: number): Award[] {
  const ids = participants(log);
  if (ids.length < 2) return [];
  const awards: Award[] = [];
  const give = (kind: AwardKind, playerIds: string[], value: number) => awards.push({ kind, playerIds, value });

  // The players with the highest value share the award; undefined means not eligible.
  const giveBest = (kind: AwardKind, valueOf: (id: string) => number | undefined, best: 'max' | 'min') => {
    const values = ids.flatMap((id) => {
      const value = valueOf(id);
      return value === undefined ? [] : [{ id, value }];
    });
    if (values.length === 0) return;
    const target = Math[best](...values.map((v) => v.value));
    give(kind, values.filter((v) => v.value === target).map((v) => v.id), target);
  };

  const correctTimes = new Map(ids.map((id) => [id, log.filter((q) => isCorrect(q, id)).map((q) => q.answers.get(id)!.ms)]));
  const averageTime = (id: string, atLeast: number): number | undefined => {
    const times = correctTimes.get(id)!;
    return times.length >= atLeast ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : undefined;
  };
  const above = (value: number, min: number) => (value >= min ? value : undefined);
  const below = (value: number, max: number) => (value <= max ? value : undefined);

  giveBest('lightning', (id) => averageTime(id, LIGHTNING_MIN_CORRECT), 'min');
  const fastest = new Set(awards[0]?.playerIds);
  giveBest('onFire', (id) => above(streaks(log, id).best, FIRE_MIN_STREAK), 'max');
  giveBest('buzzer', (id) => below(questionMs - Math.max(0, ...correctTimes.get(id)!), BUZZER_MAX_LEFT_MS), 'min');
  if (ids.length >= 3) {
    giveBest('loneGenius', (id) => above(
      log.filter((q) => isCorrect(q, id) && ids.every((other) => other === id || !isCorrect(q, other))).length, 1), 'max');
  }
  giveBest('comeback', (id) => {
    const places = log.map((q) => q.order.filter((p) => ids.includes(p)).indexOf(id));
    return above(Math.max(...places) - ids.indexOf(id), COMEBACK_MIN_PLACES);
  }, 'max');
  giveBest('deepThinker', (id) => (fastest.has(id) ? undefined : averageTime(id, DEEP_MIN_CORRECT)), 'max');
  giveBest('boldGuesser', (id) => {
    const wrong = log.filter((q) => q.answers.has(id) && !isCorrect(q, id)).map((q) => q.answers.get(id)!.ms);
    return below(Math.min(Infinity, ...wrong), BOLD_MAX_MS);
  }, 'min');
  if (ids.length >= 3) {
    let pair: { ids: string[]; same: number } | null = null;
    for (const [i, a] of ids.entries()) {
      for (const b of ids.slice(i + 1)) {
        const same = log.filter((q) => q.answers.has(a) && q.answers.get(a)!.option === q.answers.get(b)?.option).length;
        if (same >= MINDS_MIN_SAME && same > (pair?.same ?? 0)) pair = { ids: [a, b], same };
      }
    }
    if (pair) give('greatMinds', pair.ids, pair.same);
  }
  // Nobody goes home empty-handed.
  const rest = ids.filter((id) => !awards.some((a) => a.playerIds.includes(id)));
  if (rest.length > 0) give('goodSport', rest, 0);
  return awards;
}

/** The results to store for a finished game. None for a game with fewer than two participants. */
export function gameResults(
  log: readonly ClosedQuestion[],
  players: ReadonlyMap<string, { nickname: string; score: number }>,
  gameId: string,
  playedAt: number,
): GameResult[] {
  const ids = participants(log).filter((id) => players.has(id));
  if (ids.length < 2) return [];
  return ids.map((id, i) => {
    const { nickname, score } = players.get(id)!;
    const right = log.filter((q) => isCorrect(q, id));
    const categories: Record<string, number> = {};
    for (const { category } of right) if (category) categories[category] = (categories[category] ?? 0) + 1;
    return {
      gameId,
      playedAt,
      nickname,
      place: i + 1,
      score,
      questions: log.length,
      answered: log.filter((q) => q.answers.has(id)).length,
      correct: right.length,
      bestStreak: streaks(log, id).best,
      categories,
    };
  });
}

// ---------- all-time numbers of a group ----------

function byName(history: readonly GameResult[]): Map<string, GameResult[]> {
  const groups = new Map<string, GameResult[]>();
  for (const result of history) {
    const key = nameKey(result.nickname);
    const list = groups.get(key);
    if (list) list.push(result);
    else groups.set(key, [result]);
  }
  return groups;
}

const latest = (results: readonly GameResult[]): GameResult =>
  results.reduce((a, b) => (b.playedAt > a.playedAt ? b : a));

/** All-time numbers per player, most wins first (D4). */
export function groupStats(history: readonly GameResult[]): { games: number; players: PlayerStats[] } {
  const groups = byName(history);
  const games = new Map<string, GameResult[]>();
  for (const result of history) {
    const list = games.get(result.gameId);
    if (list) list.push(result);
    else games.set(result.gameId, [result]);
  }

  const players = [...groups].map(([key, results]): PlayerStats => {
    const sum = (pick: (r: GameResult) => number) => results.reduce((total, r) => total + pick(r), 0);
    const answered = sum((r) => r.answered);

    const categories = new Map<string, number>();
    const rivals = new Map<string, { games: number; gap: number; ahead: number; behind: number }>();
    for (const result of results) {
      for (const [name, count] of Object.entries(result.categories)) {
        categories.set(name, (categories.get(name) ?? 0) + count);
      }
      for (const other of games.get(result.gameId)!) {
        const otherKey = nameKey(other.nickname);
        if (otherKey === key) continue;
        const r = rivals.get(otherKey) ?? { games: 0, gap: 0, ahead: 0, behind: 0 };
        r.games++;
        r.gap += Math.abs(result.score - other.score) / result.questions;
        if (result.place < other.place) r.ahead++;
        else r.behind++;
        rivals.set(otherKey, r);
      }
    }
    const favourite = [...categories].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))[0];
    const rival = [...rivals]
      .filter(([, r]) => r.games >= RIVAL_MIN_GAMES)
      .sort((a, b) => a[1].gap / a[1].games - b[1].gap / b[1].games || a[0].localeCompare(b[0], 'en'))[0];
    return {
      nickname: latest(results).nickname,
      games: results.length,
      wins: results.filter((r) => r.place === 1 && r.score > 0).length,
      accuracy: answered === 0 ? 0 : Math.round((100 * sum((r) => r.correct)) / answered),
      bestAverage: Math.max(...results.map((r) => Math.round(r.score / r.questions))),
      bestStreak: Math.max(...results.map((r) => r.bestStreak)),
      favourite: favourite?.[0] ?? null,
      rival: rival
        ? { nickname: latest(groups.get(rival[0])!).nickname, ahead: rival[1].ahead, behind: rival[1].behind }
        : null,
    };
  });
  players.sort((a, b) => b.wins - a.wins || b.accuracy - a.accuracy || a.nickname.localeCompare(b.nickname, 'en'));
  return { games: games.size, players: players.slice(0, MAX_LISTED) };
}

/** The names a visitor can pick from, most recent player first (D5). */
export function groupMembers(history: readonly GameResult[], inRoom: (nickname: string) => boolean): GroupMember[] {
  return [...byName(history).values()]
    .map((results) => ({ last: latest(results), games: results.length }))
    .sort((a, b) => b.last.playedAt - a.last.playedAt || a.last.place - b.last.place)
    .slice(0, MAX_LISTED)
    .map(({ last, games }) => ({ nickname: last.nickname, games, inRoom: inRoom(last.nickname) }));
}
