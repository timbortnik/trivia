// Game rules (design D3). Plain functions over plain objects; the caller passes
// the current time. No sockets, no timers: net.js reacts to `room.version`
// changes by broadcasting, and to nextWake(room) by scheduling one timer.

import { randomUUID } from 'node:crypto';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
const CODE_LENGTH = 4;
const NICKNAME_MAX = 20;
const BASE_POINTS = 500;
const MAX_SPEED_BONUS = 500;

function fail(code, message) {
  return { error: { code, message } };
}

// ---------- lobby: all rooms on this server ----------

/**
 * @param {object} deps
 * @param {object} deps.config  from makeConfig()
 * @param {(exclude: Set<number>) => Array<{id, text, options, correct, category}>} deps.draw
 * @param {() => number} [deps.random]
 */
export function createLobby({ config, draw, random = Math.random }) {
  return { rooms: new Map(), config, draw, random };
}

function newCode(lobby) {
  for (;;) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_LETTERS[Math.floor(lobby.random() * CODE_LETTERS.length)];
    }
    if (!lobby.rooms.has(code)) return code;
  }
}

function normalizeNickname(nickname) {
  const trimmed = nickname.trim();
  const length = [...trimmed].length;
  return length >= 1 && length <= NICKNAME_MAX ? trimmed : null;
}

function addPlayer(room, nickname, now) {
  let id;
  do id = randomUUID().slice(0, 8); while (room.players.has(id));
  const player = {
    id,
    token: randomUUID(),
    nickname,
    connected: true,
    score: 0,
    correctMs: 0,
    joinedAt: now,
  };
  room.players.set(id, player);
  return player;
}

export function createRoom(lobby, nickname, now) {
  const name = normalizeNickname(nickname);
  if (!name) return fail('nickname_invalid', `Please enter a nickname of 1–${NICKNAME_MAX} characters.`);
  if (lobby.rooms.size >= lobby.config.MAX_ROOMS) {
    return fail('server_full', 'The server is full right now. Please try again later.');
  }
  const room = {
    code: newCode(lobby),
    version: 0,
    phase: 'lobby',
    players: new Map(), // insertion order = join order
    hostId: null,
    hostLostAt: null,
    emptySince: null,
    questions: [],
    previousIds: new Set(),
    questionIndex: null,
    questionOpenedAt: null,
    deadline: null,
    answers: new Map(), // playerId -> { option, at } for the current question
    gained: new Map(), // playerId -> points from the last closed question
  };
  const player = addPlayer(room, name, now);
  room.hostId = player.id;
  lobby.rooms.set(room.code, room);
  return { room, player };
}

export function findRoom(lobby, code) {
  return lobby.rooms.get(String(code).trim().toUpperCase()) ?? null;
}

export function joinRoom(lobby, code, nickname, now) {
  const room = findRoom(lobby, code);
  if (!room) return fail('room_not_found', `Room ${String(code).trim().toUpperCase()} does not exist.`);
  const name = normalizeNickname(nickname);
  if (!name) return fail('nickname_invalid', `Please enter a nickname of 1–${NICKNAME_MAX} characters.`);
  if (room.players.size >= lobby.config.MAX_PLAYERS) {
    return fail('room_full', `Room ${room.code} is full (${lobby.config.MAX_PLAYERS} players).`);
  }
  const lower = name.toLowerCase();
  for (const p of room.players.values()) {
    if (p.nickname.toLowerCase() === lower) return fail('nickname_taken', `The nickname ${name} is taken in this room.`);
  }
  const player = addPlayer(room, name, now);
  playerConnected(lobby, room, now);
  return { room, player };
}

export function rejoinRoom(lobby, code, token, now) {
  const room = findRoom(lobby, code);
  const player = room && [...room.players.values()].find((p) => p.token === token);
  if (!player) return fail('room_not_found', `Room ${String(code).trim().toUpperCase()} no longer exists.`);
  player.connected = true;
  if (player.id === room.hostId) room.hostLostAt = null;
  playerConnected(lobby, room, now);
  return { room, player };
}

// Shared bookkeeping after someone joins or comes back.
function playerConnected(lobby, room, now) {
  room.emptySince = null;
  room.version++;
  handOverHostIfDue(lobby, room, now);
}

export function disconnect(lobby, room, playerId, now) {
  const player = room.players.get(playerId);
  if (!player || !player.connected) return;
  player.connected = false;
  if (playerId === room.hostId) room.hostLostAt = now;
  if (connectedPlayers(room).length === 0) room.emptySince = now;
  room.version++;
  closeQuestionIfAllAnswered(lobby, room, now);
}

function connectedPlayers(room) {
  return [...room.players.values()].filter((p) => p.connected);
}

function handOverHostIfDue(lobby, room, now) {
  if (room.hostLostAt === null || now - room.hostLostAt < lobby.config.HOST_GRACE_MS) return;
  const successor = connectedPlayers(room)[0]; // Map order = join order
  if (!successor) return; // nobody to hand over to yet; retried when someone connects
  room.hostId = successor.id;
  room.hostLostAt = null;
  room.version++;
}

// ---------- game flow ----------

export function startGame(lobby, room, playerId, now) {
  if (playerId !== room.hostId) return fail('not_host', 'Only the host can start the game.');
  if (room.phase !== 'lobby') return fail('wrong_phase', 'The game has already started.');
  room.questions = lobby.draw(room.previousIds);
  room.previousIds = new Set(room.questions.map((q) => q.id));
  openQuestion(lobby, room, 0, now);
  return {};
}

function openQuestion(lobby, room, index, now) {
  room.phase = 'question';
  room.questionIndex = index;
  room.questionOpenedAt = now;
  room.deadline = now + lobby.config.QUESTION_MS;
  room.answers = new Map();
  room.gained = new Map();
  room.version++;
}

export function submitAnswer(lobby, room, playerId, questionIndex, option, now) {
  const rejected = fail('answer_rejected', 'That answer was not accepted: too late, or not a valid option.');
  if (room.phase !== 'question' || questionIndex !== room.questionIndex) return rejected;
  if (!Number.isInteger(option) || option < 0 || option >= room.questions[room.questionIndex].options.length) {
    return rejected;
  }
  if (now >= room.deadline) return rejected;
  if (room.answers.has(playerId)) return { ignored: true }; // first answer is final
  room.answers.set(playerId, { option, at: now });
  room.version++;
  closeQuestionIfAllAnswered(lobby, room, now);
  return {};
}

function closeQuestionIfAllAnswered(lobby, room, now) {
  if (room.phase !== 'question') return;
  const connected = connectedPlayers(room);
  if (connected.length > 0 && connected.every((p) => room.answers.has(p.id))) closeQuestion(lobby, room, now);
}

/** Points for one answer (scoring spec): timed only by the server's receive time. */
export function pointsFor(elapsedMs, questionMs) {
  const remaining = Math.min(1, Math.max(0, (questionMs - elapsedMs) / questionMs));
  return BASE_POINTS + Math.floor(MAX_SPEED_BONUS * remaining);
}

function closeQuestion(lobby, room, now) {
  const correct = room.questions[room.questionIndex].correct;
  room.gained = new Map();
  for (const [playerId, { option, at }] of room.answers) {
    const player = room.players.get(playerId);
    if (option !== correct) continue;
    const elapsed = at - room.questionOpenedAt;
    const points = pointsFor(elapsed, lobby.config.QUESTION_MS);
    player.score += points;
    player.correctMs += elapsed;
    room.gained.set(playerId, points);
  }
  room.phase = 'reveal';
  room.deadline = now + lobby.config.REVEAL_MS;
  room.version++;
}

function endReveal(lobby, room, now) {
  if (room.questionIndex + 1 < room.questions.length) {
    openQuestion(lobby, room, room.questionIndex + 1, now);
    return;
  }
  room.phase = 'final';
  room.questionIndex = null;
  room.deadline = null;
  room.answers = new Map();
  room.gained = new Map();
  room.version++;
}

export function playAgain(lobby, room, playerId, now) {
  if (playerId !== room.hostId) return fail('not_host', 'Only the host can start a new game.');
  if (room.phase !== 'final') return fail('wrong_phase', 'The game is not over yet.');
  room.phase = 'lobby';
  room.questions = [];
  for (const p of room.players.values()) {
    p.score = 0;
    p.correctMs = 0;
  }
  room.version++;
  return {};
}

// ---------- timers ----------

/** The earliest time anything in this room is due, or null (design D4). */
export function nextWake(lobby, room) {
  const times = [];
  if (room.deadline !== null) times.push(room.deadline);
  // Handover needs a connected successor; with nobody connected it waits for the
  // next join (playerConnected) instead of waking repeatedly.
  if (room.hostLostAt !== null && connectedPlayers(room).length > 0) {
    times.push(room.hostLostAt + lobby.config.HOST_GRACE_MS);
  }
  if (room.emptySince !== null) times.push(room.emptySince + lobby.config.ROOM_IDLE_MS);
  return times.length ? Math.min(...times) : null;
}

/** Process everything due at `now`. Returns { deleted: true } if the room was removed. */
export function tick(lobby, room, now) {
  if (room.emptySince !== null && now - room.emptySince >= lobby.config.ROOM_IDLE_MS) {
    lobby.rooms.delete(room.code);
    return { deleted: true };
  }
  handOverHostIfDue(lobby, room, now);
  if (room.deadline !== null && now >= room.deadline) {
    if (room.phase === 'question') closeQuestion(lobby, room, now);
    else if (room.phase === 'reveal') endReveal(lobby, room, now);
  }
  return {};
}

// ---------- views ----------

/** Players in standings order (scoring spec). */
export function standings(room) {
  return [...room.players.values()].sort(
    (a, b) =>
      b.score - a.score ||
      a.correctMs - b.correctMs ||
      a.nickname.localeCompare(b.nickname, 'en', { sensitivity: 'base' }),
  );
}

/** The `state` message for one player (design D17). Never contains tokens. */
export function snapshot(lobby, room, playerId, now) {
  const inQuestion = room.phase === 'question' || room.phase === 'reveal';
  const question = inQuestion ? room.questions[room.questionIndex] : null;
  const me = room.players.get(playerId);
  return {
    type: 'state',
    version: room.version,
    serverNow: now,
    code: room.code,
    phase: room.phase,
    questionIndex: inQuestion ? room.questionIndex : null,
    questionCount: room.questions.length || lobby.config.QUESTIONS_PER_GAME,
    deadline: inQuestion ? room.deadline : null,
    question: question && { text: question.text, options: question.options, category: question.category ?? null },
    reveal:
      room.phase === 'reveal'
        ? {
            correct: question.correct,
            choices: Object.fromEntries([...room.answers].map(([id, a]) => [id, a.option])),
            gained: Object.fromEntries([...room.players.keys()].map((id) => [id, room.gained.get(id) ?? 0])),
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
  };
}
