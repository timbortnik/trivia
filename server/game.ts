// Game rules (design D3). Plain functions over plain objects; the caller passes
// the current time. No sockets, no timers: net.ts reacts to `room.version`
// changes by broadcasting, and to nextWake(room) by scheduling one timer.

import { randomBytes, randomUUID } from 'node:crypto';
import { QUESTION_COUNT_CHOICES, QUESTION_SECONDS_CHOICES } from './config.js';
import type { Config } from './config.js';
import type { DrawnQuestion } from './questions.js';
import { gameAwards, gameResults, groupStats, roundView } from './stats.js';
import type { ClosedQuestion, GameResult } from './stats.js';
import { mergeResults } from './store.js';
import type { Award, ErrorCode, Phase, StateMessage, StatsView } from '../shared/protocol.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
const CODE_LENGTH = 4;
const NICKNAME_MAX = 20;
const BASE_POINTS = 500;
const MAX_SPEED_BONUS = 500;

export interface Player {
  id: string;
  token: string;
  nickname: string;
  connected: boolean;
  /** When the server noticed the connection was lost; null while connected (returning-players D1). */
  disconnectedAt: number | null;
  score: number;
  /** Total answer time across correct answers; breaks ties in the standings. */
  correctMs: number;
  joinedAt: number;
}

export interface Answer {
  option: number;
  at: number;
}

export interface Room {
  code: string;
  /** The group's secret: history is stored under it, and the share link carries it (group-stats D5). */
  groupKey: string;
  /** False while the key is one the server made up and no game has finished: a joiner's key may replace it. */
  keyKept: boolean;
  /** Goes up when the group deletes its history, so reads and saves started before don't bring it back (D8). */
  historyEpoch: number;
  version: number;
  phase: Phase;
  /** Insertion order = join order. */
  players: Map<string, Player>;
  hostId: string;
  hostLostAt: number | null;
  emptySince: number | null;
  questions: DrawnQuestion[];
  previousIds: Set<number>;
  questionIndex: number | null;
  questionOpenedAt: number | null;
  /** Time per question in the current or last game, chosen by the host at start. */
  questionMs: number;
  deadline: number | null;
  /** playerId -> answer to the current question. */
  answers: Map<string, Answer>;
  /** playerId -> points from the last closed question. */
  gained: Map<string, number>;
  /** Every closed question of the current or last game (group-stats D1). */
  log: ClosedQuestion[];
  awards: Award[];
  /** The group's results: what the store had when the room opened, plus the games since. */
  history: GameResult[];
  /** Results not stored yet; net.ts saves them. */
  unsaved: GameResult[];
  /** Built from `history` when it changes; null while the group has no results. */
  stats: Omit<StatsView, 'saved'> | null;
  /** False once reading or saving results failed, or if the store forgets on restart. */
  statsSaved: boolean;
}

/** Draws `count` questions for a new game, avoiding ids from the previous one. */
export type Draw = (exclude: ReadonlySet<number>, count: number) => DrawnQuestion[];

/** What the host chose when starting; an omitted field means the server default. */
export interface GameSettings {
  questionSeconds?: unknown;
  questionCount?: unknown;
}

export interface Lobby {
  rooms: Map<string, Room>;
  config: Config;
  draw: Draw;
  random: () => number;
}

export interface GameError {
  code: ErrorCode;
  message: string;
}

export interface Failure {
  error: GameError;
}

export interface Entered {
  room: Room;
  player: Player;
  /** The room was opened by this call. */
  opened?: true;
  /** The room took the joiner's group key, so its history must be read again (group-stats D5). */
  keyAdopted?: true;
}

export function isFailure(result: object): result is Failure {
  return 'error' in result;
}

function fail(code: ErrorCode, message: string): Failure {
  return { error: { code, message } };
}

// ---------- lobby: all rooms on this server ----------

export function createLobby({ config, draw, random = Math.random }: {
  config: Config;
  draw: Draw;
  random?: () => number;
}): Lobby {
  return { rooms: new Map(), config, draw, random };
}

function newCode(lobby: Lobby): string {
  for (;;) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_LETTERS[Math.floor(lobby.random() * CODE_LETTERS.length)];
    }
    if (!lobby.rooms.has(code)) return code;
  }
}

function normalizeNickname(nickname: string): string | null {
  const trimmed = nickname.trim();
  const length = [...trimmed].length;
  return length >= 1 && length <= NICKNAME_MAX ? trimmed : null;
}

function addPlayer(room: Room, nickname: string, now: number): Player {
  let id: string;
  do id = randomUUID().slice(0, 8); while (room.players.has(id));
  const player: Player = {
    id,
    token: randomUUID(),
    nickname,
    connected: true,
    disconnectedAt: null,
    score: 0,
    correctMs: 0,
    joinedAt: now,
  };
  room.players.set(id, player);
  return player;
}

// The code in canonical form if it can be joined: exactly 4 letters A–Z, else null. This is wider
// than CODE_LETTERS on purpose: generated codes avoid I and O (easy to misread as 1 and 0), but a
// code someone chose for a link, like CORE, must work (reopen-rooms-from-links D2).
export function normalizeCode(code: string): string | null {
  const upper = String(code).trim().toUpperCase();
  return new RegExp(`^[A-Z]{${CODE_LENGTH}}$`).test(upper) ? upper : null;
}

// A group key: 128 random bits in base64url (group-stats D5).
const GROUP_KEY = /^[A-Za-z0-9_-]{22}$/;

/** The key if it is well-formed, else null. Anything else, including a missing key, counts as no key. */
export function normalizeGroupKey(key: unknown): string | null {
  return typeof key === 'string' && GROUP_KEY.test(key) ? key : null;
}

export function newGroupKey(): string {
  return randomBytes(16).toString('base64url');
}

export function createRoom(lobby: Lobby, nickname: string, now: number): Entered | Failure {
  return openRoom(lobby, null, nickname, now, null);
}

// Shared by createRoom (a new random code) and joinRoom (reopening a code whose room is gone):
// checks the nickname and the room limit, then opens the room with the visitor as host.
// The room keeps the visitor's group key, or gets a new one (group-stats D5).
function openRoom(lobby: Lobby, code: string | null, nickname: string, now: number, key: string | null): Entered | Failure {
  const name = normalizeNickname(nickname);
  if (!name) return fail('nickname_invalid', `Please enter a nickname of 1–${NICKNAME_MAX} characters.`);
  if (lobby.rooms.size >= lobby.config.MAX_ROOMS) {
    return fail('server_full', 'The server is full right now. Please try again later.');
  }
  const room: Room = {
    code: code ?? newCode(lobby),
    groupKey: key ?? newGroupKey(),
    keyKept: key !== null || code === null, // a new room's key travels in its link from the start
    historyEpoch: 0,
    version: 0,
    phase: 'lobby',
    players: new Map(),
    hostId: '',
    hostLostAt: null,
    emptySince: null,
    questions: [],
    previousIds: new Set(),
    questionIndex: null,
    questionOpenedAt: null,
    questionMs: lobby.config.QUESTION_MS,
    deadline: null,
    answers: new Map(),
    gained: new Map(),
    log: [],
    awards: [],
    history: [],
    unsaved: [],
    stats: null,
    statsSaved: true,
  };
  const player = addPlayer(room, name, now);
  room.hostId = player.id;
  lobby.rooms.set(room.code, room);
  return { room, player, opened: true };
}

export function findRoom(lobby: Lobby, code: string): Room | null {
  return lobby.rooms.get(String(code).trim().toUpperCase()) ?? null;
}

// Joins the room with this code. If no room has it, a valid code opens a fresh room with the
// visitor as host, so a shared code or link keeps working after its room was deleted or lost.
export function joinRoom(
  lobby: Lobby, code: string, nickname: string, now: number, key?: unknown,
): Entered | Failure {
  const groupKey = normalizeGroupKey(key);
  const room = findRoom(lobby, code);
  if (!room) {
    const valid = normalizeCode(code);
    if (valid) return openRoom(lobby, valid, nickname, now, groupKey);
    const shown = String(code).trim().toUpperCase();
    return fail('room_not_found',
      `${shown ? `Room ${shown} does not exist.` : 'Enter a room code.'} Room codes are 4 letters.`);
  }
  const name = normalizeNickname(nickname);
  if (!name) return fail('nickname_invalid', `Please enter a nickname of 1–${NICKNAME_MAX} characters.`);
  // The nickname comes before the room limit: taking over an away player adds no one (returning-players D3).
  const lower = name.toLowerCase();
  const namesake = [...room.players.values()].find((p) => p.nickname.toLowerCase() === lower);
  if (namesake) {
    if (!isAway(lobby, namesake, now)) return fail('nickname_taken', `The nickname ${name} is taken in this room.`);
    // The visitor becomes that player. A new token makes it final: the old one stops working.
    namesake.token = randomUUID();
    bringBack(lobby, room, namesake, now);
    return { room, player: namesake, ...adoptKey(room, namesake, groupKey) };
  }
  if (room.players.size >= lobby.config.MAX_PLAYERS) {
    return fail('room_full', `Room ${room.code} is full (${lobby.config.MAX_PLAYERS} players).`);
  }
  const player = addPlayer(room, name, now);
  playerConnected(lobby, room, now);
  return { room, player, ...adoptKey(room, player, groupKey) };
}

// Someone without the link may open the code first. Until the room has a key worth keeping, the
// first joiner who brings the group's key gives it to the room, so the group isn't split. They become
// host too: whoever opened the room without the link must not be able to delete the group's stats (D5).
function adoptKey(room: Room, player: Player, key: string | null): { keyAdopted?: true } {
  if (key === null || room.keyKept || key === room.groupKey) return {};
  room.groupKey = key;
  room.keyKept = true;
  room.hostId = player.id;
  room.hostLostAt = null;
  room.historyEpoch++;
  room.version++;
  return { keyAdopted: true };
}

export function rejoinRoom(lobby: Lobby, code: string, token: string, now: number): Entered | Failure {
  const room = findRoom(lobby, code);
  const player = room && [...room.players.values()].find((p) => p.token === token);
  if (!room || !player) return fail('room_not_found', `Room ${String(code).trim().toUpperCase()} no longer exists.`);
  bringBack(lobby, room, player, now);
  return { room, player };
}

// The one way back into a room for an existing player: a rejoin with the token, or a takeover
// by nickname (returning-players D4).
function bringBack(lobby: Lobby, room: Room, player: Player, now: number): void {
  player.connected = true;
  player.disconnectedAt = null;
  if (player.id === room.hostId) room.hostLostAt = null;
  playerConnected(lobby, room, now);
}

// Shared bookkeeping after someone joins or comes back.
function playerConnected(lobby: Lobby, room: Room, now: number): void {
  room.emptySince = null;
  room.version++;
  handOverHostIfDue(lobby, room, now);
}

export function disconnect(lobby: Lobby, room: Room, playerId: string, now: number): void {
  const player = room.players.get(playerId);
  if (!player || !player.connected) return;
  player.connected = false;
  player.disconnectedAt = now;
  if (playerId === room.hostId) room.hostLostAt = now;
  if (connectedPlayers(room).length === 0) room.emptySince = now;
  room.version++;
  closeQuestionIfAllAnswered(lobby, room, now);
}

function connectedPlayers(room: Room): Player[] {
  return [...room.players.values()].filter((p) => p.connected);
}

// The one rule for "away": disconnected for PLAYER_AWAY_MS or longer (returning-players D1).
function isAway(lobby: Lobby, player: Player, now: number): boolean {
  return player.disconnectedAt !== null && now - player.disconnectedAt >= lobby.config.PLAYER_AWAY_MS;
}

/** Whether a visitor can join as `nickname`: nobody has it, or its player is away. */
export function isNicknameFree(lobby: Lobby, room: Room, nickname: string, now: number): boolean {
  const lower = nickname.toLowerCase();
  const namesake = [...room.players.values()].find((p) => p.nickname.toLowerCase() === lower);
  return !namesake || isAway(lobby, namesake, now);
}

// In the lobby, away players leave the room. The host stays: once someone else is connected, the
// role moves on after HOST_GRACE_MS, and the former host is then removed like anyone else (D2).
function removeAwayPlayers(lobby: Lobby, room: Room, now: number): void {
  if (room.phase !== 'lobby') return;
  const away = [...room.players.values()].filter((p) => p.id !== room.hostId && isAway(lobby, p, now));
  for (const p of away) room.players.delete(p.id);
  if (away.length > 0) room.version++;
}

function handOverHostIfDue(lobby: Lobby, room: Room, now: number): void {
  if (room.hostLostAt === null || now - room.hostLostAt < lobby.config.HOST_GRACE_MS) return;
  const successor = connectedPlayers(room)[0]; // Map order = join order
  if (!successor) return; // nobody to hand over to yet; retried when someone connects
  room.hostId = successor.id;
  room.hostLostAt = null;
  room.version++;
}

// ---------- game flow ----------

/** Current question; only valid in the `question` and `reveal` phases. */
function currentQuestion(room: Room): DrawnQuestion {
  const question = room.questionIndex === null ? undefined : room.questions[room.questionIndex];
  if (!question) throw new Error(`Room ${room.code} has no current question in phase ${room.phase}`);
  return question;
}

/** True if `value` is one of `choices`; this also rejects strings, fractions and null (host-game-settings D1). */
function isChoice(choices: readonly number[], value: unknown): value is number {
  return choices.includes(value as number);
}

export function startGame(
  lobby: Lobby,
  room: Room,
  playerId: string,
  now: number,
  settings: GameSettings = {},
): object | Failure {
  if (playerId !== room.hostId) return fail('not_host', 'Only the host can start the game.');
  if (room.phase !== 'lobby') return fail('wrong_phase', 'The game has already started.');
  const { questionSeconds, questionCount } = settings;
  if (questionSeconds !== undefined && !isChoice(QUESTION_SECONDS_CHOICES, questionSeconds)) {
    return fail('bad_message', `Time per question must be one of ${QUESTION_SECONDS_CHOICES.join(', ')} seconds.`);
  }
  if (questionCount !== undefined && !isChoice(QUESTION_COUNT_CHOICES, questionCount)) {
    return fail('bad_message', `Number of questions must be one of ${QUESTION_COUNT_CHOICES.join(', ')}.`);
  }
  room.questionMs = questionSeconds === undefined ? lobby.config.QUESTION_MS : questionSeconds * 1000;
  const count = questionCount === undefined ? lobby.config.QUESTIONS_PER_GAME : questionCount;
  room.questions = lobby.draw(room.previousIds, count);
  room.previousIds = new Set(room.questions.map((q) => q.id));
  room.log = [];
  room.awards = [];
  openQuestion(lobby, room, 0, now);
  return {};
}

function openQuestion(lobby: Lobby, room: Room, index: number, now: number): void {
  room.phase = 'question';
  room.questionIndex = index;
  room.questionOpenedAt = now;
  room.deadline = now + room.questionMs;
  room.answers = new Map();
  room.gained = new Map();
  room.version++;
}

export function submitAnswer(
  lobby: Lobby,
  room: Room,
  playerId: string,
  questionIndex: number,
  option: number,
  now: number,
): { ignored?: true } | Failure {
  const rejected = fail('answer_rejected', 'That answer was not accepted: too late, or not a valid option.');
  if (room.phase !== 'question' || questionIndex !== room.questionIndex) return rejected;
  if (!Number.isInteger(option) || option < 0 || option >= currentQuestion(room).options.length) {
    return rejected;
  }
  if (room.deadline === null || now >= room.deadline) return rejected;
  if (room.answers.has(playerId)) return { ignored: true }; // first answer is final
  room.answers.set(playerId, { option, at: now });
  room.version++;
  closeQuestionIfAllAnswered(lobby, room, now);
  return {};
}

function closeQuestionIfAllAnswered(lobby: Lobby, room: Room, now: number): void {
  if (room.phase !== 'question') return;
  const connected = connectedPlayers(room);
  if (connected.length > 0 && connected.every((p) => room.answers.has(p.id))) closeQuestion(lobby, room, now);
}

/** Points for one answer (scoring spec): timed only by the server's receive time. */
export function pointsFor(elapsedMs: number, questionMs: number): number {
  const remaining = Math.min(1, Math.max(0, (questionMs - elapsedMs) / questionMs));
  return BASE_POINTS + Math.floor(MAX_SPEED_BONUS * remaining);
}

function closeQuestion(lobby: Lobby, room: Room, now: number): void {
  const { correct, category } = currentQuestion(room);
  const openedAt = room.questionOpenedAt ?? now;
  room.gained = new Map();
  for (const [playerId, { option, at }] of room.answers) {
    const player = room.players.get(playerId);
    if (!player || option !== correct) continue;
    const elapsed = at - openedAt;
    const points = pointsFor(elapsed, room.questionMs);
    player.score += points;
    player.correctMs += elapsed;
    room.gained.set(playerId, points);
  }
  room.log.push({
    category,
    correct,
    answers: new Map([...room.answers].map(([id, { option, at }]) => [id, { option, ms: at - openedAt }])),
    order: standings(room).map((p) => p.id),
  });
  room.phase = 'reveal';
  room.deadline = now + lobby.config.REVEAL_MS;
  room.version++;
}

function endReveal(lobby: Lobby, room: Room, now: number): void {
  const index = room.questionIndex ?? 0;
  if (index + 1 < room.questions.length) {
    openQuestion(lobby, room, index + 1, now);
    return;
  }
  room.phase = 'final';
  room.questionIndex = null;
  room.deadline = null;
  room.answers = new Map();
  room.gained = new Map();
  room.awards = gameAwards(room.log, room.questionMs);
  const results = gameResults(room.log, room.players, randomUUID(), now);
  room.unsaved.push(...results);
  if (results.length > 0) room.keyKept = true; // the key now has results of its own
  addHistory(room, results);
  room.version++;
}

/** Adds results to the group's history and brings its stats up to date. */
export function addHistory(room: Room, results: readonly GameResult[]): void {
  if (results.length === 0) return;
  room.history = mergeResults(room.history, results);
  room.stats = groupStats(room.history);
  room.version++;
}

/** Checks that this player may delete the group's history now (group-stats D8). */
export function canDeleteHistory(room: Room, playerId: string): object | Failure {
  if (playerId !== room.hostId) return fail('not_host', "Only the host can delete the group's stats.");
  if (room.phase !== 'lobby' && room.phase !== 'final') {
    return fail('wrong_phase', "The group's stats can be deleted between games.");
  }
  return {};
}

/** Forgets the group's history in the room, after the store has deleted it (group-stats D8). */
export function clearHistory(room: Room): void {
  room.history = [];
  room.unsaved = [];
  room.stats = null;
  room.historyEpoch++;
  room.version++;
}

export function playAgain(lobby: Lobby, room: Room, playerId: string, now: number): object | Failure {
  if (playerId !== room.hostId) return fail('not_host', 'Only the host can start a new game.');
  if (room.phase !== 'final') return fail('wrong_phase', 'The game is not over yet.');
  room.phase = 'lobby';
  room.questions = [];
  for (const p of room.players.values()) {
    p.score = 0;
    p.correctMs = 0;
  }
  room.version++;
  removeAwayPlayers(lobby, room, now); // back in the lobby, so players away for a while leave (D2)
  return {};
}

// ---------- timers ----------

/** The earliest time anything in this room is due, or null (design D4). */
export function nextWake(lobby: Lobby, room: Room): number | null {
  const times: number[] = [];
  if (room.deadline !== null) times.push(room.deadline);
  // Handover needs a connected successor; with nobody connected it waits for the
  // next join (playerConnected) instead of waking repeatedly.
  if (room.hostLostAt !== null && connectedPlayers(room).length > 0) {
    times.push(room.hostLostAt + lobby.config.HOST_GRACE_MS);
  }
  if (room.emptySince !== null) times.push(room.emptySince + lobby.config.ROOM_IDLE_MS);
  if (room.phase === 'lobby') {
    for (const p of room.players.values()) {
      if (p.disconnectedAt !== null && p.id !== room.hostId) times.push(p.disconnectedAt + lobby.config.PLAYER_AWAY_MS);
    }
  }
  return times.length ? Math.min(...times) : null;
}

/** Process everything due at `now`. Returns { deleted: true } if the room was removed. */
export function tick(lobby: Lobby, room: Room, now: number): { deleted?: true } {
  if (room.emptySince !== null && now - room.emptySince >= lobby.config.ROOM_IDLE_MS) {
    lobby.rooms.delete(room.code);
    return { deleted: true };
  }
  handOverHostIfDue(lobby, room, now);
  removeAwayPlayers(lobby, room, now); // after the handover, so a replaced host can leave too
  if (room.deadline !== null && now >= room.deadline) {
    if (room.phase === 'question') closeQuestion(lobby, room, now);
    else if (room.phase === 'reveal') endReveal(lobby, room, now);
  }
  return {};
}

// ---------- views ----------

/** Players in standings order (scoring spec). */
export function standings(room: Room): Player[] {
  return [...room.players.values()].sort(
    (a, b) =>
      b.score - a.score ||
      a.correctMs - b.correctMs ||
      a.nickname.localeCompare(b.nickname, 'en', { sensitivity: 'base' }),
  );
}

/** The `state` message for one player (design D17). Never contains tokens. */
export function snapshot(lobby: Lobby, room: Room, playerId: string, now: number): StateMessage {
  const inQuestion = room.phase === 'question' || room.phase === 'reveal';
  const question = inQuestion ? currentQuestion(room) : null;
  const me = room.players.get(playerId);
  if (!me) throw new Error(`Player ${playerId} is not in room ${room.code}`);
  return {
    type: 'state',
    version: room.version,
    serverNow: now,
    code: room.code,
    groupKey: room.groupKey,
    phase: room.phase,
    questionIndex: inQuestion ? room.questionIndex : null,
    questionCount: room.questions.length || lobby.config.QUESTIONS_PER_GAME,
    deadline: inQuestion ? room.deadline : null,
    question: question && { text: question.text, options: question.options, category: question.category },
    reveal:
      room.phase === 'reveal' && question
        ? {
            correct: question.correct,
            choices: Object.fromEntries([...room.answers].map(([id, a]) => [id, a.option])),
            gained: Object.fromEntries([...room.players.keys()].map((id) => [id, room.gained.get(id) ?? 0])),
            round: roundView(room.log),
          }
        : null,
    players: standings(room).map((p) => ({
      id: p.id,
      nickname: p.nickname,
      connected: p.connected,
      score: p.score,
      answered: inQuestion && room.answers.has(p.id),
      isHost: p.id === room.hostId,
    })),
    you: {
      id: me.id,
      isHost: me.id === room.hostId,
      choice: inQuestion ? (room.answers.get(me.id)?.option ?? null) : null,
    },
    ...(room.phase === 'question' && { questionMs: room.questionMs }),
    ...(room.phase === 'final' && room.awards.length > 0 && { awards: room.awards }),
    ...(!inQuestion && room.stats && { stats: { saved: room.statsSaved, ...room.stats } }),
  };
}
