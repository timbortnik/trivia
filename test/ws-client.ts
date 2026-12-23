// Test helpers for the network layer: a server on a random port and a small
// promise-based WebSocket client. Not a test file itself.
import type { AddressInfo } from 'node:net';
import { makeConfig } from '../server/config.js';
import type { Config } from '../server/config.js';
import { createGameServer } from '../server/net.js';
import type { GameServer, Logger } from '../server/net.js';
import type { StatsStore } from '../server/store.js';
import { QUESTIONS } from './helpers.js';
import type { ClientMessage, ServerMessage, StateMessage } from '../shared/protocol.js';

export const quiet: Logger = { info() {}, warn() {}, error: console.error };

export interface TestServer extends GameServer {
  port: number;
  url: string;
}

export function portOf(server: GameServer): number {
  return (server.http.address() as AddressInfo).port;
}

export async function startServer(overrides: Partial<Config> = {}, store?: StatsStore): Promise<TestServer> {
  const config = makeConfig(overrides);
  const draw = (exclude: ReadonlySet<number>, count: number) =>
    QUESTIONS.filter((q) => !exclude.has(q.id)).slice(0, count);
  const server = createGameServer({ config, draw, log: quiet, ...(store && { store }) });
  await new Promise<void>((resolve) => server.http.listen(0, '127.0.0.1', resolve));
  const port = portOf(server);
  return { ...server, port, url: `ws://127.0.0.1:${port}/ws` };
}

/** The parts of a WebSocket the tests use; both the built-in WebSocket and `ws` provide them. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'error' | 'close' | 'message', listener: (event: any) => void): void;
}
export type WebSocketConstructor = new (url: string, options?: object) => WebSocketLike;

type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

export interface TestClient {
  ws: WebSocketLike;
  opened: Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
  inbox: ServerMessage[];
  /** Send a protocol message, any object (for invalid-message tests), or raw text. */
  send(message: ClientMessage | Record<string, unknown> | string): void;
  /** Resolve with the first message of this type. */
  next<T extends ServerMessage['type']>(type: T, timeoutMs?: number): Promise<MessageOf<T>>;
  /** Resolve with the first `state` message matching the predicate. */
  nextState(match?: (state: StateMessage) => boolean, timeoutMs?: number): Promise<StateMessage>;
  close(): void;
}

/** Connect with the built-in WebSocket (or another implementation, e.g. ws with options). */
export function connect(
  url: string,
  { Impl = WebSocket as unknown as WebSocketConstructor, options }: { Impl?: WebSocketConstructor; options?: object } = {},
): TestClient {
  const ws = options ? new Impl(url, options) : new Impl(url);
  const inbox: ServerMessage[] = [];
  let waiters: Array<() => boolean> = [];
  const opened = new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error(`could not connect to ${url}`)));
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.addEventListener('close', (e: { code: number; reason: string }) => resolve({ code: e.code, reason: e.reason }));
  });
  opened.catch(() => {}); // callers that expect failure await it themselves

  const take = (match: (m: ServerMessage) => boolean): ServerMessage | undefined => {
    const i = inbox.findIndex(match);
    return i === -1 ? undefined : inbox.splice(i, 1)[0];
  };
  ws.addEventListener('message', (e: { data: string }) => {
    inbox.push(JSON.parse(e.data) as ServerMessage);
    waiters = waiters.filter((check) => !check());
  });

  function waitFor(match: (m: ServerMessage) => boolean, timeoutMs: number): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      const found = take(match);
      if (found) return resolve(found);
      const timer = setTimeout(
        () => reject(new Error(`timed out; inbox: ${JSON.stringify(inbox).slice(0, 500)}`)),
        timeoutMs,
      );
      waiters.push(() => {
        const message = take(match);
        if (!message) return false;
        clearTimeout(timer);
        resolve(message);
        return true;
      });
    });
  }

  return {
    ws,
    opened,
    closed,
    inbox,
    send(message) {
      ws.send(typeof message === 'string' ? message : JSON.stringify(message));
    },
    next<T extends ServerMessage['type']>(type: T, timeoutMs = 2000) {
      return waitFor((m) => m.type === type, timeoutMs) as Promise<MessageOf<T>>;
    },
    nextState(match = () => true, timeoutMs = 2000) {
      return waitFor((m) => m.type === 'state' && match(m), timeoutMs) as Promise<StateMessage>;
    },
    close() {
      ws.close();
    },
  };
}

/** Connect, send create/join/rejoin, and wait for `joined` plus the first `state`. */
export async function enter(
  url: string,
  message: ClientMessage,
  connectOptions?: { Impl?: WebSocketConstructor; options?: object },
) {
  const client = connect(url, connectOptions);
  await client.opened;
  client.send(message);
  const joined = await client.next('joined');
  const state = await client.nextState();
  return { client, joined, state };
}
