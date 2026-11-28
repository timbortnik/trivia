// Test helpers for the network layer: a server on a random port and a small
// promise-based WebSocket client. Not a test file itself.
import { makeConfig } from '../server/config.js';
import { createGameServer } from '../server/net.js';
import { QUESTIONS } from './helpers.js';

const quiet = { info() {}, warn() {}, error: console.error };

export async function startServer(overrides = {}) {
  const config = makeConfig(overrides);
  const draw = (exclude) => QUESTIONS.filter((q) => !exclude.has(q.id)).slice(0, config.QUESTIONS_PER_GAME);
  const server = createGameServer({ config, draw, log: quiet });
  await new Promise((resolve) => server.http.listen(0, '127.0.0.1', resolve));
  const { port } = server.http.address();
  return { ...server, port, url: `ws://127.0.0.1:${port}/ws` };
}

/** Connect with the built-in WebSocket (or another implementation, e.g. ws with options). */
export function connect(url, { Impl = WebSocket, options } = {}) {
  const ws = options ? new Impl(url, options) : new Impl(url);
  const inbox = [];
  let waiters = [];
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error(`could not connect to ${url}`)));
  });
  const closed = new Promise((resolve) => {
    ws.addEventListener('close', (e) => resolve({ code: e.code, reason: e.reason }));
  });
  opened.catch(() => {}); // callers that expect failure await it themselves

  const take = (match) => {
    const i = inbox.findIndex(match);
    return i === -1 ? undefined : inbox.splice(i, 1)[0];
  };
  ws.addEventListener('message', (e) => {
    inbox.push(JSON.parse(e.data));
    waiters = waiters.filter((check) => !check());
  });

  return {
    ws,
    opened,
    closed,
    inbox,
    send(message) {
      ws.send(typeof message === 'string' ? message : JSON.stringify(message));
    },
    /** Resolve with the first message matching a type name or predicate. */
    next(match, timeoutMs = 2000) {
      const predicate = typeof match === 'string' ? (m) => m.type === match : match;
      return new Promise((resolve, reject) => {
        const found = take(predicate);
        if (found) return resolve(found);
        const timer = setTimeout(
          () => reject(new Error(`timed out; inbox: ${JSON.stringify(inbox).slice(0, 500)}`)),
          timeoutMs,
        );
        waiters.push(() => {
          const message = take(predicate);
          if (!message) return false;
          clearTimeout(timer);
          resolve(message);
          return true;
        });
      });
    },
    close() {
      ws.close();
    },
  };
}

/** Connect, send create/join/rejoin, and wait for `joined` plus the first `state`. */
export async function enter(url, message, connectOptions) {
  const client = connect(url, connectOptions);
  await client.opened;
  client.send(message);
  const joined = await client.next('joined');
  const state = await client.next('state');
  return { client, joined, state };
}
