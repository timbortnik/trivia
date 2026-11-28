// Network layer (design D3, D8, D17): HTTP health check, WebSocket protocol,
// one timer per room, heartbeat. All game decisions live in game.js.

import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import * as game from './game.js';

const CLOSE_REPLACED = 4001;

// Required fields per client message type (D17). Extra fields are ignored.
const MESSAGE_FIELDS = {
  create: { nickname: 'string' },
  join: { code: 'string', nickname: 'string' },
  rejoin: { code: 'string', token: 'string' },
  start: {},
  answer: { questionIndex: 'integer', option: 'integer' },
  playAgain: {},
};

const FIELD_CHECKS = {
  string: (v) => typeof v === 'string',
  integer: (v) => Number.isInteger(v),
};

/** Returns { msg } or { problem } with a readable reason. */
export function parseMessage(data, isBinary) {
  if (isBinary) return { problem: 'Messages must be JSON text.' };
  let msg;
  try {
    msg = JSON.parse(data.toString('utf8'));
  } catch {
    return { problem: 'Message is not valid JSON.' };
  }
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
    return { problem: 'Message must be an object with a "type" field.' };
  }
  if (!Object.hasOwn(MESSAGE_FIELDS, msg.type)) return { problem: `Unknown message type "${msg.type}".` };
  for (const [field, kind] of Object.entries(MESSAGE_FIELDS[msg.type])) {
    if (!FIELD_CHECKS[kind](msg[field])) {
      return { problem: `Field "${field}" of "${msg.type}" must be ${kind === 'integer' ? 'an integer' : 'a string'}.` };
    }
  }
  return { msg };
}

function pathOf(req) {
  return new URL(req.url, 'http://localhost').pathname;
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

/**
 * @param {object} options
 * @param {object} options.config  from makeConfig()
 * @param {(exclude: Set<number>) => object[]} options.draw  questions for a new game
 * @param {() => number} [options.now]
 * @param {Console} [options.log]
 * @returns {{ http: import('node:http').Server, lobby: object, close: () => Promise<void> }}
 */
export function createGameServer({ config, draw, now = Date.now, log = console }) {
  const lobby = game.createLobby({ config, draw });
  const connections = new Map(); // "CODE:playerId" -> conn
  const timers = new Map(); // room code -> Timeout
  let closing = false;

  const keyOf = (room, playerId) => `${room.code}:${playerId}`;

  // ---------- HTTP ----------

  const http = createServer((req, res) => {
    if ((req.method === 'GET' || req.method === 'HEAD') && pathOf(req) === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: config.MAX_MESSAGE_BYTES });

  http.on('upgrade', (req, socket, head) => {
    if (pathOf(req) !== '/ws') {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  // ---------- connections ----------

  wss.on('connection', (ws) => {
    const conn = { ws, room: null, playerId: null };
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('message', (data, isBinary) => {
      try {
        handleMessage(conn, data, isBinary);
      } catch (err) {
        log.error('Unexpected error while handling a message:', err);
      }
    });
    ws.on('close', () => detach(conn));
    // ws reports oversized messages (then closes with 1009) and protocol errors here.
    ws.on('error', (err) => log.warn(`WebSocket error: ${err.message}`));
  });

  function sendError(conn, { code, message }) {
    send(conn.ws, { type: 'error', code, message });
  }

  function handleMessage(conn, data, isBinary) {
    const { msg, problem } = parseMessage(data, isBinary);
    if (problem) return sendError(conn, { code: 'bad_message', message: problem });
    const t = now();

    if (msg.type === 'create' || msg.type === 'join' || msg.type === 'rejoin') return enter(conn, msg, t);

    if (!conn.room) return sendError(conn, { code: 'not_in_room', message: 'Join a room first.' });
    const room = conn.room;
    const before = room.version;
    let result;
    if (msg.type === 'start') result = game.startGame(lobby, room, conn.playerId, t);
    else if (msg.type === 'answer') {
      result = game.submitAnswer(lobby, room, conn.playerId, msg.questionIndex, msg.option, t);
    } else result = game.playAgain(lobby, room, conn.playerId, t);
    if (result.error) sendError(conn, result.error);
    afterChange(room, before);
  }

  function enter(conn, msg, t) {
    if (conn.room) return sendError(conn, { code: 'already_in_room', message: 'You are already in a room.' });
    let result;
    if (msg.type === 'create') result = game.createRoom(lobby, msg.nickname, t);
    else if (msg.type === 'join') result = game.joinRoom(lobby, msg.code, msg.nickname, t);
    else result = game.rejoinRoom(lobby, msg.code, msg.token, t);
    if (result.error) return sendError(conn, result.error);

    const { room, player } = result;
    if (msg.type === 'create') log.info(`Room ${room.code} created (${lobby.rooms.size} rooms)`);
    const key = keyOf(room, player.id);
    const previous = connections.get(key);
    if (previous) {
      // Same player from another tab: hand the player over without marking them disconnected.
      previous.room = null;
      previous.playerId = null;
      send(previous.ws, { type: 'replaced' });
      previous.ws.close(CLOSE_REPLACED, 'Opened elsewhere');
    }
    conn.room = room;
    conn.playerId = player.id;
    connections.set(key, conn);
    send(conn.ws, { type: 'joined', code: room.code, playerId: player.id, token: player.token });
    broadcast(room, t);
    schedule(room);
  }

  function detach(conn) {
    if (!conn.room) return;
    const { room, playerId } = conn;
    conn.room = null;
    conn.playerId = null;
    connections.delete(keyOf(room, playerId));
    if (lobby.rooms.get(room.code) !== room) return;
    const before = room.version;
    game.disconnect(lobby, room, playerId, now());
    afterChange(room, before);
  }

  // ---------- state fan-out and timers ----------

  function afterChange(room, versionBefore) {
    if (room.version !== versionBefore) broadcast(room, now());
    schedule(room);
  }

  function broadcast(room, t) {
    for (const player of room.players.values()) {
      const conn = connections.get(keyOf(room, player.id));
      if (conn) send(conn.ws, game.snapshot(lobby, room, player.id, t));
    }
  }

  function schedule(room) {
    clearTimeout(timers.get(room.code));
    timers.delete(room.code);
    const wake = game.nextWake(lobby, room);
    // During close(), terminated sockets still emit 'close' and land here.
    if (wake === null || closing) return;
    timers.set(
      room.code,
      setTimeout(() => {
        timers.delete(room.code);
        const before = room.version;
        if (game.tick(lobby, room, now()).deleted) {
          log.info(`Room ${room.code} deleted after being empty (${lobby.rooms.size} rooms)`);
          return;
        }
        afterChange(room, before);
      }, Math.max(0, wake - now())),
    );
  }

  // ---------- heartbeat (realtime-sync spec) ----------

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate(); // emits 'close', which marks the player disconnected
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, config.HEARTBEAT_MS);

  function close() {
    closing = true;
    clearInterval(heartbeat);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    return new Promise((resolve) => http.close(() => resolve()));
  }

  return { http, lobby, close };
}
