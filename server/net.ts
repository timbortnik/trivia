// Network layer (design D3, D8, D17): HTTP health check, WebSocket protocol,
// one timer per room, heartbeat. All game decisions live in game.ts.

import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import * as game from './game.js';
import type { Config } from './config.js';
import type { Draw, GameError, Lobby, Room } from './game.js';
import type { ClientMessage, ServerMessage } from '../shared/protocol.js';

const CLOSE_REPLACED = 4001;

type FieldKind = 'string' | 'integer';

// Required fields per client message type (D17). Other fields are ignored here: the optional
// questionCount and questionSeconds of `start` are checked in game.startGame (host-game-settings D2).
const MESSAGE_FIELDS: Record<ClientMessage['type'], Record<string, FieldKind>> = {
  create: { nickname: 'string' },
  join: { code: 'string', nickname: 'string' },
  rejoin: { code: 'string', token: 'string' },
  start: {},
  answer: { questionIndex: 'integer', option: 'integer' },
  playAgain: {},
};

const FIELD_CHECKS: Record<FieldKind, (value: unknown) => boolean> = {
  string: (value) => typeof value === 'string',
  integer: (value) => Number.isInteger(value),
};

function isMessageType(type: string): type is ClientMessage['type'] {
  return Object.hasOwn(MESSAGE_FIELDS, type);
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

/** Returns { msg } or { problem } with a readable reason. */
export function parseMessage(data: RawData, isBinary: boolean): { msg: ClientMessage } | { problem: string } {
  if (isBinary) return { problem: 'Messages must be JSON text.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(toBuffer(data).toString('utf8'));
  } catch {
    return { problem: 'Message is not valid JSON.' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { problem: 'Message must be an object with a "type" field.' };
  }
  const fields = parsed as Record<string, unknown>;
  const { type } = fields;
  if (typeof type !== 'string') return { problem: 'Message must be an object with a "type" field.' };
  if (!isMessageType(type)) return { problem: `Unknown message type "${type}".` };
  for (const [field, kind] of Object.entries(MESSAGE_FIELDS[type])) {
    if (!FIELD_CHECKS[kind](fields[field])) {
      return { problem: `Field "${field}" of "${type}" must be ${kind === 'integer' ? 'an integer' : 'a string'}.` };
    }
  }
  return { msg: fields as unknown as ClientMessage };
}

function pathOf(req: IncomingMessage): string {
  return new URL(req.url ?? '/', 'http://localhost').pathname;
}

function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

interface Connection {
  ws: WebSocket;
  room: Room | null;
  playerId: string | null;
}

export type Logger = Pick<Console, 'info' | 'warn' | 'error'>;

export interface GameServerOptions {
  config: Config;
  /** Questions for a new game. */
  draw: Draw;
  now?: () => number;
  log?: Logger;
}

export interface GameServer {
  http: Server;
  lobby: Lobby;
  close: () => Promise<void>;
}

export function createGameServer({ config, draw, now = Date.now, log = console }: GameServerOptions): GameServer {
  const lobby = game.createLobby({ config, draw });
  const connections = new Map<string, Connection>(); // "CODE:playerId" -> connection
  const timers = new Map<string, NodeJS.Timeout>(); // room code -> timer
  const alive = new WeakSet<WebSocket>(); // answered the last heartbeat
  let closing = false;

  const keyOf = (room: Room, playerId: string): string => `${room.code}:${playerId}`;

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

  wss.on('connection', (ws: WebSocket) => {
    const conn: Connection = { ws, room: null, playerId: null };
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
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

  function sendError(conn: Connection, { code, message }: GameError): void {
    send(conn.ws, { type: 'error', code, message });
  }

  function handleMessage(conn: Connection, data: RawData, isBinary: boolean): void {
    const parsed = parseMessage(data, isBinary);
    if ('problem' in parsed) return sendError(conn, { code: 'bad_message', message: parsed.problem });
    const { msg } = parsed;
    const t = now();

    if (msg.type === 'create' || msg.type === 'join' || msg.type === 'rejoin') return enter(conn, msg, t);

    const { room, playerId } = conn;
    if (!room || !playerId) return sendError(conn, { code: 'not_in_room', message: 'Join a room first.' });
    const before = room.version;
    let result: object;
    if (msg.type === 'start') {
      result = game.startGame(lobby, room, playerId, t, {
        questionSeconds: msg.questionSeconds,
        questionCount: msg.questionCount,
      });
    }
    else if (msg.type === 'answer') result = game.submitAnswer(lobby, room, playerId, msg.questionIndex, msg.option, t);
    else result = game.playAgain(lobby, room, playerId, t);
    if (game.isFailure(result)) sendError(conn, result.error);
    afterChange(room, before);
  }

  function enter(
    conn: Connection,
    msg: Extract<ClientMessage, { type: 'create' | 'join' | 'rejoin' }>,
    t: number,
  ): void {
    if (conn.room) return sendError(conn, { code: 'already_in_room', message: 'You are already in a room.' });
    const result =
      msg.type === 'create'
        ? game.createRoom(lobby, msg.nickname, t)
        : msg.type === 'join'
          ? game.joinRoom(lobby, msg.code, msg.nickname, t)
          : game.rejoinRoom(lobby, msg.code, msg.token, t);
    if (game.isFailure(result)) return sendError(conn, result.error);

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

  function detach(conn: Connection): void {
    const { room, playerId } = conn;
    if (!room || !playerId) return;
    conn.room = null;
    conn.playerId = null;
    connections.delete(keyOf(room, playerId));
    if (lobby.rooms.get(room.code) !== room) return;
    const before = room.version;
    game.disconnect(lobby, room, playerId, now());
    afterChange(room, before);
  }

  // ---------- state fan-out and timers ----------

  function afterChange(room: Room, versionBefore: number): void {
    if (room.version !== versionBefore) broadcast(room, now());
    schedule(room);
  }

  function broadcast(room: Room, t: number): void {
    for (const player of room.players.values()) {
      const conn = connections.get(keyOf(room, player.id));
      if (conn) send(conn.ws, game.snapshot(lobby, room, player.id, t));
    }
  }

  function schedule(room: Room): void {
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
      if (!alive.has(ws)) {
        ws.terminate(); // emits 'close', which marks the player disconnected
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, config.HEARTBEAT_MS);

  function close(): Promise<void> {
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
