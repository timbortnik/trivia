// Browser test (add-ci-and-typescript D9): two players in headless Chrome play a short
// game against the real server. Chrome is driven over the DevTools protocol with Node's
// built-in WebSocket, so there are no extra dependencies. Run with `npm run test:browser`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeConfig } from '../../server/config.js';
import { loadQuestions, makeDraw } from '../../server/questions.js';
import { createGameServer } from '../../server/net.js';
import type { GameServer } from '../../server/net.js';
import { memoryStore } from '../../server/store.js';
import { quiet } from '../ws-client.js';

// Compiled to dist/test/browser/ (D1).
const CLIENT_DIR = fileURLToPath(new URL('../../client/', import.meta.url));
const QUESTIONS_FILE = fileURLToPath(new URL('../../../data/questions.json', import.meta.url));
const RESULTS_DIR = fileURLToPath(new URL('../../../test-results/', import.meta.url));
const GAME_PORT = 3000; // the address the client uses on localhost (add-multiplayer-trivia D15)
const CHROME = process.env.CHROME_PATH ?? 'google-chrome';
// Short, so the takeover step doesn't wait a minute (returning-players D7). Removal only happens in
// the lobby, where every player is connected in this test or the server has just restarted.
const PLAYER_AWAY_MS = 2000;
// Chrome's own log line when the server is down; expected during the cold-start and restart steps.
const EXPECTED_LOG = /WebSocket connection to 'ws:\/\/localhost:3000\/ws' failed/;

// ---------- servers ----------

// The page is one file with its script and styles inlined (single-file-page D4), so nothing else is served.
const STATIC_FILES: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
};

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

async function startStaticServer(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const entry = STATIC_FILES[new URL(req.url ?? '/', 'http://localhost').pathname];
    if (!entry) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': entry[1] }).end(readFileSync(path.join(CLIENT_DIR, entry[0])));
  });
  await listen(server, 0);
  return { server, url: `http://localhost:${(server.address() as AddressInfo).port}` };
}

async function assertGamePortFree(): Promise<void> {
  const probe = createServer();
  try {
    await listen(probe, GAME_PORT);
  } catch (err) {
    throw new Error(`Port ${GAME_PORT} is in use, so the browser test can't start its game server. ` +
      `Stop whatever is using it (\`npm start\`?) and try again. (${(err as Error).message})`);
  }
  await new Promise<void>((resolve) => probe.close(() => resolve()));
}

// Outlives the server restart in this test, as the production database does.
const store = { ...memoryStore(), durable: true };

async function startGameServer(): Promise<GameServer> {
  // Questions per game and time per question come from the host's choices in the lobby.
  const config = makeConfig({ REVEAL_MS: 2500, PLAYER_AWAY_MS });
  const server = createGameServer({ config, draw: makeDraw(loadQuestions(QUESTIONS_FILE)), store, log: quiet });
  await listen(server.http, GAME_PORT);
  return server;
}

// ---------- Chrome over the DevTools protocol ----------

interface CdpMessage {
  id?: number;
  method?: string;
  params?: any;
  result?: any;
  error?: { message: string };
}

interface Cdp {
  send(method: string, params?: object): Promise<any>;
  on(listener: (message: CdpMessage) => void): void;
}

async function connectCdp(url: string): Promise<Cdp> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error(`cannot reach Chrome at ${url}`)));
  });
  let lastId = 0;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void }>();
  const listeners: Array<(message: CdpMessage) => void> = [];
  ws.addEventListener('message', (event: { data: string }) => {
    const message = JSON.parse(event.data) as CdpMessage;
    const waiter = message.id === undefined ? undefined : pending.get(message.id);
    if (waiter && message.id !== undefined) {
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    } else {
      for (const listener of listeners) listener(message);
    }
  });
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++lastId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      }),
    on: (listener) => listeners.push(listener),
  };
}

// Killing only the main process leaves Chrome's helpers (renderer, network, crash handler) writing
// to the profile for a moment, so deleting it failed with ENOTEMPTY about half the time. Chrome
// runs in its own process group (detached), so kill the whole group; fall back to the main process.
function killChrome(chrome: ChildProcess): void {
  if (chrome.pid !== undefined && process.platform !== 'win32') {
    try {
      process.kill(-chrome.pid, 'SIGKILL');
      return;
    } catch {
      // The group is already gone; kill the main process below in case it isn't.
    }
  }
  chrome.kill('SIGKILL');
}

// Stops Chrome and waits until it has exited, so its profile can be deleted afterwards
// (harden-browser-test-startup D2). A Chrome that never got a process (spawn failed) or has
// already exited needs no kill; Node may not even send 'exit' after a spawn error.
async function stopChrome(chrome: ChildProcess): Promise<void> {
  if (chrome.pid !== undefined && chrome.exitCode === null && chrome.signalCode === null) {
    const exited = new Promise<void>((resolve) => chrome.once('exit', () => resolve()));
    killChrome(chrome);
    await exited;
  }
  // Close our end of Chrome's stderr pipe too: a helper process that left Chrome's process group
  // would keep the pipe, and with it Node, alive.
  chrome.stderr?.destroy();
}

// How much of Chrome's stderr a start-up error quotes (D3).
const CHROME_OUTPUT_CHARS = 2000;

async function launchChrome(profile: string): Promise<{ chrome: ChildProcess; port: number }> {
  const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
    // Its own process group, so cleanup can kill Chrome's helper processes too (see killChrome).
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
  // Keep the end of Chrome's stderr for start-up errors. Read it for Chrome's whole life: a pipe
  // that nobody reads fills up, and Chrome would then block on its next write (D3).
  let output = '';
  chrome.stderr?.setEncoding('utf8');
  chrome.stderr?.on('data', (chunk: string) => {
    output = (output + chunk).slice(-CHROME_OUTPUT_CHARS);
  });
  let spawnError = null as Error | null; // set by the 'error' event, e.g. when Chrome isn't installed
  chrome.once('error', (err) => {
    spawnError = err;
  });
  const fail = async (problem: string): Promise<never> => {
    await stopChrome(chrome); // the caller never gets this Chrome, so it can't stop it (D2)
    const printed = output.trim();
    throw new Error(`${problem} ${printed ? `Chrome's output:\n${printed}` : 'Chrome printed nothing.'}`);
  };
  // One loop checks every way start-up can end, so nothing keeps polling once it has (D2).
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150; i++) {
    if (spawnError) {
      return fail(`Chrome not found at "${CHROME}". Install Google Chrome or set CHROME_PATH. (${spawnError.message})`);
    }
    if (chrome.exitCode !== null || chrome.signalCode !== null) {
      return fail(`Chrome exited during startup (${chrome.exitCode !== null ? `code ${chrome.exitCode}` : chrome.signalCode}).`);
    }
    if (existsSync(portFile)) {
      const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
      if (port > 0) return { chrome, port };
    }
    await sleep(100);
  }
  return fail('Chrome did not open its debugging port within 15 s.');
}

interface Page {
  name: string;
  contextId: string;
  problems: string[];
  requests: string[];
  evaluate<T = unknown>(expression: string): Promise<T>;
  waitFor(expression: string, label: string, timeoutMs?: number): Promise<void>;
  goto(url: string): Promise<void>;
  reload(): Promise<void>;
  close(): Promise<void>;
  screenshot(file: string): Promise<void>;
  visible(id: string): Promise<boolean>;
  text(id: string): Promise<string>;
  type(id: string, value: string): Promise<void>;
  click(id: string): Promise<void>;
  clickOption(index: number): Promise<void>;
}

const shown = (id: string) => `!document.getElementById('${id}').hidden`;
const noticeMatches = (pattern: string) =>
  `${shown('notice')} && /${pattern}/i.test(document.getElementById('notice-text').innerText)`;

async function openPage(browser: Cdp, debugPort: number, name: string, contextId?: string): Promise<Page> {
  const context: string = contextId ?? (await browser.send('Target.createBrowserContext')).browserContextId;
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId: context });
  const cdp = await connectCdp(`ws://127.0.0.1:${debugPort}/devtools/page/${targetId}`);
  const problems: string[] = [];
  const requests: string[] = [];
  cdp.on(({ method, params }) => {
    if (method === 'Runtime.exceptionThrown') {
      problems.push(`${name} exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`);
    } else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
      problems.push(`${name} console.${params.type}: ${params.args.map((a: any) => a.value ?? a.description).join(' ')}`);
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error' && !EXPECTED_LOG.test(params.entry.text)) {
      problems.push(`${name} log: ${params.entry.text}`);
    } else if (method === 'Network.requestWillBeSent') {
      requests.push(params.request.url);
    } else if (method === 'Network.webSocketCreated') {
      requests.push(params.url);
    }
  });
  for (const domain of ['Runtime', 'Log', 'Page', 'Network']) await cdp.send(`${domain}.enable`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 1, mobile: true });

  const evaluate = async <T>(expression: string): Promise<T> => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(`${name}: ${expression}: ${result.exceptionDetails.exception?.description ?? 'failed'}`);
    }
    return result.result.value as T;
  };
  const waitFor = async (expression: string, label: string, timeoutMs = 10_000): Promise<void> => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      try {
        if (await evaluate<boolean>(expression)) return;
      } catch {
        // the page is navigating; try again
      }
      await sleep(100);
    }
    throw new Error(`${name}: timed out after ${timeoutMs} ms waiting for ${label}`);
  };
  const loaded = () => waitFor('document.readyState === "complete" && !!document.getElementById("notice")', 'page load');
  return {
    name,
    contextId: context,
    problems,
    requests,
    evaluate,
    waitFor,
    async goto(url) {
      await cdp.send('Page.navigate', { url });
      await sleep(200);
      await loaded();
    },
    async reload() {
      await cdp.send('Page.reload');
      await sleep(200);
      await loaded();
    },
    async close() {
      await browser.send('Target.closeTarget', { targetId });
    },
    async screenshot(file) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(RESULTS_DIR, file), Buffer.from(data, 'base64'));
    },
    visible: (id) => evaluate<boolean>(shown(id)),
    text: async (id) => (await evaluate<string>(`document.getElementById('${id}').innerText`)).trim(),
    async type(id, value) {
      await evaluate(`(el => { el.value = ${JSON.stringify(value)}; ` +
        `el.dispatchEvent(new Event('input', { bubbles: true })); })(document.getElementById('${id}'))`);
    },
    async click(id) {
      await evaluate(`document.getElementById('${id}').click()`);
    },
    async clickOption(index) {
      await evaluate(`document.querySelectorAll('#q-options button')[${index}].click()`);
    },
  };
}

// ---------- the test ----------

test('two players play a game in headless Chrome', { timeout: 180_000 }, async (t) => {
  // Cleanup is registered before anything starts and stops only what has, so a failure anywhere
  // in setup can't leave a server or Chrome running and keep Node alive (harden-browser-test-startup D1).
  let site: { server: Server; url: string } | null = null;
  let profile: string | null = null;
  let chrome: ChildProcess | null = null;
  let game: GameServer | null = null;
  t.after(async () => {
    // Chrome first: it writes to its profile until it has exited.
    if (chrome) await stopChrome(chrome);
    await game?.close();
    const server = site?.server;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  await assertGamePortFree();
  site = await startStaticServer();
  profile = mkdtempSync(path.join(tmpdir(), 'trivia-chrome-'));
  const launched = await launchChrome(profile);
  chrome = launched.chrome;
  const { port } = launched;
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as {
    webSocketDebuggerUrl: string;
  };
  const browser = await connectCdp(webSocketDebuggerUrl);
  const pages: Page[] = [];
  const open = async (name: string, contextId?: string) => {
    const page = await openPage(browser, port, name, contextId);
    pages.push(page);
    return page;
  };

  // Runs one scenario; on failure, saves a screenshot of every open page.
  const step = (name: string, body: () => Promise<void>) =>
    t.test(name, async () => {
      try {
        await body();
      } catch (err) {
        mkdirSync(RESULTS_DIR, { recursive: true });
        const slug = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
        for (const page of pages) await page.screenshot(`${slug}-${page.name}.png`).catch(() => {});
        throw err;
      }
    });

  let alice!: Page;
  let bob!: Page;
  let aliceTab2!: Page;
  let code = '';
  let link = ''; // the share link, with the group key (group-stats D5)

  await step('cold start: wake-up notice, then a queued create goes through', async () => {
    alice = await open('alice');
    await alice.goto(`${site.url}/`);
    await alice.waitFor(noticeMatches('starting'), 'wake-up notice', 8000);
    await alice.type('nickname', 'Alice');
    assert.equal(await alice.text('enter-btn'), 'Create a new room', 'empty code: the button creates');
    await alice.click('enter-btn');
    await sleep(300);
    assert.ok(await alice.visible('screen-home'), 'form stays usable while waiting');
    game = await startGameServer();
    await alice.waitFor(shown('screen-lobby'), 'lobby after the server starts', 25_000);
    code = await alice.text('lobby-code');
    assert.match(code, /^[A-HJ-NP-Z]{4}$/);
    link = await alice.evaluate<string>(`document.getElementById('share-link').value`);
    assert.match(link, new RegExp(`^${site.url}/\\?room=${code}#key=[A-Za-z0-9_-]{22}$`), 'the link carries the group key');
    assert.equal(await alice.evaluate('location.href'), link);
    assert.equal(await alice.visible('notice'), false, 'wake-up notice cleared');
  });

  await step('join by link; host-only Start and game settings', async () => {
    bob = await open('bob');
    await bob.goto(`${site.url}/?room=${code}`);
    await bob.waitFor(shown('screen-home'), 'home');
    assert.equal(await bob.evaluate(`document.getElementById('code').value`), code, 'link pre-fills the code');
    assert.equal(await bob.text('enter-btn'), `Join room ${code}`, 'code from the link: the button joins');
    await bob.type('nickname', 'Bob');
    await bob.click('enter-btn');
    await bob.waitFor(shown('screen-lobby'), 'Bob in the lobby');
    await alice.waitFor(`document.querySelectorAll('#lobby-players li').length === 2`, 'Alice sees two players');
    assert.equal(await alice.visible('start-btn'), true);
    assert.equal(await bob.visible('start-btn'), false);
    assert.equal(await alice.visible('game-settings'), true);
    assert.equal(await bob.visible('game-settings'), false);
    assert.equal(await alice.evaluate(`document.getElementById('question-count').value`), '10', 'default count');
    assert.equal(await alice.evaluate(`document.getElementById('question-seconds').value`), '20', 'default time');
    await alice.type('question-count', '5');
    await alice.type('question-seconds', '10');
  });

  await step('duplicate nickname is refused', async () => {
    const carol = await open('carol');
    await carol.goto(`${site.url}/?room=${code}`);
    await carol.waitFor(shown('screen-home'), 'home');
    await carol.type('nickname', 'alice');
    await carol.click('enter-btn');
    await carol.waitFor(`${shown('error')} && /taken/i.test(document.getElementById('error').innerText)`, 'taken error');
    await carol.close();
    pages.splice(pages.indexOf(carol), 1);
  });

  await step('question 1: answer, refresh keeps the choice, early close', async () => {
    await alice.click('start-btn');
    await alice.waitFor(shown('screen-question'), 'Alice on question 1');
    await bob.waitFor(shown('screen-question'), 'Bob on question 1');
    const seconds = Number(await alice.evaluate(`document.querySelector('#screen-question .seconds').innerText`));
    assert.ok(seconds >= 7 && seconds <= 10, `countdown shows ${seconds} s of the chosen 10`);
    assert.match(await bob.text('q-heading'), /1 of 5/, 'Bob sees the chosen number of questions');
    await alice.clickOption(0);
    await bob.waitFor(`/answered/.test(document.getElementById('q-players').innerText)`, "Bob sees Alice's answer");
    await alice.reload();
    await alice.waitFor(shown('screen-question'), 'Alice back on the question after reload');
    assert.equal(await alice.visible('screen-home'), false, 'no nickname prompt after reload');
    assert.equal(
      await alice.evaluate(`[...document.querySelectorAll('#q-options button')].every((b) => b.disabled)`),
      true,
      'buttons stay locked',
    );
    assert.match(await alice.evaluate<string>(`document.querySelectorAll('#q-options button')[0].className`), /chosen/);
    await bob.clickOption(1);
    await alice.waitFor(shown('screen-reveal'), 'reveal right after both answered', 5000);
    await bob.waitFor(shown('screen-reveal'), 'Bob sees the reveal');
    const standings = await alice.text('r-standings');
    assert.match(standings, /Alice/);
    assert.match(standings, /Bob/);
  });

  await step('questions 2–5 and final results', async () => {
    for (let n = 2; n <= 5; n++) {
      const onQuestion = `${shown('screen-question')} && /${n} of 5/.test(document.getElementById('q-heading').innerText)`;
      await alice.waitFor(onQuestion, `Alice on question ${n}`, 6000);
      await alice.clickOption(2);
      await bob.waitFor(onQuestion, `Bob on question ${n}`);
      await bob.clickOption(3);
    }
    await alice.waitFor(shown('screen-final'), 'final results', 8000);
    await bob.waitFor(shown('screen-final'), 'Bob sees final results', 8000);
    assert.equal(await alice.visible('again-btn'), true);
    assert.equal(await bob.visible('again-btn'), false);
    for (const page of [alice, bob]) {
      assert.equal(await page.visible('awards-box'), true, 'awards');
      assert.match(await page.text('awards'), /Alice/);
      assert.match(await page.text('awards'), /Bob/);
      assert.match(await page.text('final-stats'), new RegExp(`All-time stats of ${code}: 1 game`));
      assert.doesNotMatch(await page.text('final-stats'), /may be lost/);
    }
  });

  await step('an away player comes back from another device by nickname', async () => {
    // Bob's rows in the final standings as a page shows them.
    const bobRows = (page: Page) => page.evaluate<{ count: number; score: string; connected: boolean }>(`(() => {
      const rows = [...document.querySelectorAll('#final-standings tr')]
        .filter((row) => row.querySelector('.name').innerText === 'Bob');
      return { count: rows.length, score: rows[0]?.lastElementChild.innerText,
        connected: !!rows[0] && !rows[0].querySelector('.dot.off') };
    })()`);
    const before = await bobRows(alice);
    assert.equal(before.count, 1);
    await bob.close();
    pages.splice(pages.indexOf(bob), 1);
    await alice.waitFor(`/disconnected/.test(document.getElementById('final-standings').innerText)`, 'Bob disconnected');
    await sleep(PLAYER_AWAY_MS + 500);

    bob = await open('bob-device2'); // a new browser context: no token, no remembered nickname
    await bob.goto(`${site.url}/?room=${code}`);
    await bob.waitFor(shown('screen-home'), 'home');
    assert.equal(await bob.evaluate(`document.getElementById('nickname').value`), '', 'nothing remembered here');
    await bob.type('nickname', 'bob');
    await bob.click('enter-btn');
    await bob.waitFor(shown('screen-final'), 'Bob is back, on the final results');
    assert.deepEqual(await bobRows(bob), { ...before, connected: true }, 'same Bob, same score');
    await alice.waitFor(`!document.querySelector('#final-standings .dot.off')`, 'Alice sees Bob connected again');
    assert.deepEqual(await bobRows(alice), { ...before, connected: true }, 'one Bob, not two');
  });

  await step('play again', async () => {
    await alice.click('again-btn');
    await alice.waitFor(shown('screen-lobby'), 'Alice back in the lobby');
    await bob.waitFor(shown('screen-lobby'), 'Bob back in the lobby');
    assert.match(await bob.text('lobby-stats'), /1 game/, 'stats in the lobby too');
  });

  await step('a second tab: the remembered nickname, and Join rejoins with the saved token; the first tab stops', async () => {
    aliceTab2 = await open('alice-tab2', alice.contextId);
    await aliceTab2.goto(`${site.url}/`);
    await aliceTab2.waitFor(shown('screen-home'), 'home');
    assert.equal(await aliceTab2.evaluate(`document.getElementById('nickname').value`), 'Alice', 'nickname remembered');
    await aliceTab2.type('code', code);
    await aliceTab2.click('enter-btn');
    await aliceTab2.waitFor(shown('screen-lobby'), 'second tab is in the lobby');
    assert.equal(await aliceTab2.visible('error'), false, 'not refused as a taken nickname');
    assert.equal(await aliceTab2.visible('start-btn'), true, 'the same Alice: still host');
    assert.equal(await aliceTab2.evaluate(`document.querySelectorAll('#lobby-players li').length`), 2, 'no second Alice');
    await alice.waitFor(noticeMatches('another tab'), 'first tab is told');
  });

  await step('server restart: the room is gone, the code is kept, and Join opens it again', async () => {
    await game?.close();
    game = null;
    await bob.waitFor(noticeMatches('reconnect'), 'reconnecting notice');

    const waiting = await open('waiting'); // joins by code while the server is down, then opens the link
    await waiting.goto(`${site.url}/?room=${code}`);
    await waiting.waitFor(shown('screen-home'), 'home');
    await waiting.type('nickname', 'Wes');
    await waiting.click('enter-btn');
    await waiting.waitFor(`/Waiting for the game server/.test(document.getElementById('home-status').innerText)`, 'the join waits');
    await waiting.evaluate(`location.href = ${JSON.stringify(link)}`);
    const stored = `localStorage['trivia:group:${code}']`;
    await waiting.waitFor(`${stored} === ${JSON.stringify(link.split('#key=')[1])}`, "the link's key is stored");
    await waiting.evaluate(`${stored} = '${'X'.repeat(22)}'`); // as another tab in the room would

    game = await startGameServer();
    await waiting.waitFor(shown('picker'), "the link's key is used, not a join without it", 20_000);
    await waiting.close();
    pages.splice(pages.indexOf(waiting), 1);
    await bob.waitFor(`${shown('screen-home')} && ${shown('info')} && ` +
      `/no longer in room/i.test(document.getElementById('info').innerText)`, 'no-longer-in-room message', 20_000);
    assert.equal(await bob.text('info'), `You're no longer in room ${code}. Press Join to go back in.`);
    assert.equal(await bob.visible('error'), false, 'shown as information, not as an error');
    assert.equal(await bob.text('enter-btn'), `Join room ${code}`);
    assert.equal(await bob.evaluate(`document.getElementById('code').value`), code, 'code kept in the form');
    assert.equal(await bob.evaluate('location.href'), link, 'link kept in the URL');
    await bob.type('nickname', 'Bob');
    await bob.click('enter-btn');
    await bob.waitFor(shown('screen-lobby'), 'Bob reopens the room');
    assert.equal(await bob.text('lobby-code'), code);
    assert.equal(await bob.visible('start-btn'), true, 'Bob is host of the reopened room');
    assert.equal(await bob.evaluate(`document.getElementById('share-link').value`), link, 'the same group key');
  });

  await step('next time: a new device picks a known name from the list', async () => {
    const stranger = await open('stranger'); // has the code but not the link
    await stranger.goto(`${site.url}/?room=${code}`);
    await stranger.waitFor(shown('picker-hint'), 'the hint to use the link');
    assert.equal(await stranger.visible('picker'), false, 'the code alone shows no names');
    await stranger.evaluate(`location.href = ${JSON.stringify(link)}`); // same page, only the # part is new
    await stranger.waitFor(shown('picker'), 'the link opened in the same tab shows the names');
    await stranger.evaluate(`window.beforeReload = true; location.hash = 'key=damaged'`);
    await stranger.waitFor(`!window.beforeReload && ${shown('picker')}`, 'the names again, after the page reloads');
    assert.equal(await stranger.evaluate(`localStorage.getItem('trivia:group:${code}')`), link.split('#key=')[1],
      "a damaged key doesn't replace a good one");

    const oldLink = await open('old-link'); // the first links had &key= instead of #key=
    await oldLink.goto(link.replace('#', '&'));
    await oldLink.waitFor(shown('picker'), 'an old link shows the names');
    assert.equal(await oldLink.evaluate('location.href'), link, 'and the address is updated');
    await oldLink.close();
    pages.splice(pages.indexOf(oldLink), 1);

    const phone = await open('phone');
    await phone.goto(link);
    await phone.waitFor(shown('picker'), 'the names of this group');
    const names = await phone.evaluate<[string, boolean][]>(
      `[...document.querySelectorAll('.pick')].map((b) => [b.querySelector('.name').innerText, b.disabled])`);
    assert.deepEqual(names.sort(), [['Alice', false], ['Bob', true]], 'Bob is already in the room');
    await phone.evaluate(`[...document.querySelectorAll('.pick')].find((b) => !b.disabled).click()`);
    await phone.waitFor(shown('screen-lobby'), 'one tap joins');
    assert.match(await phone.text('lobby-players'), /Alice/);
    assert.match(await phone.text('lobby-stats'), /1 game/, 'the stats survived the restart');

    // The plain address, without a room: the page offers the last room.
    const later = await open('phone-later', phone.contextId);
    await later.goto(`${site.url}/`);
    await later.waitFor(shown('recent-btn'), 'the last room');
    assert.equal(await later.text('recent-btn'), `Play in room ${code} again`);
    await later.click('recent-btn');
    await later.waitFor(shown('picker'), 'names after choosing the last room');
    assert.equal(await later.text('enter-btn'), `Join room ${code}`);
    for (const page of [phone, later]) {
      await page.close();
      pages.splice(pages.indexOf(page), 1);
    }
  });

  await step("a second tab taps another player's name: it joins as that player, and the first tab plays on", async () => {
    await sleep(PLAYER_AWAY_MS + 500); // Alice, on the closed phone, is away: her name is free again
    const bobTab2 = await open('bob-tab2', bob.contextId); // holds Bob's token for this room
    await bobTab2.goto(`${site.url}/`); // the plain address, as in the review: no automatic rejoin
    await bobTab2.waitFor(shown('recent-btn'), 'the last room');
    await bobTab2.click('recent-btn');
    await bobTab2.waitFor(`[...document.querySelectorAll('.pick')].some((b) => b.innerText.includes('Alice') && !b.disabled)`,
      'Alice can be picked');
    await bobTab2.evaluate(`[...document.querySelectorAll('.pick')].find((b) => b.innerText.includes('Alice')).click()`);
    await bobTab2.waitFor(shown('screen-lobby'), 'in the lobby');
    assert.equal(await bobTab2.visible('start-btn'), false, 'Alice, not Bob the host');
    await bob.waitFor(`/Alice/.test(document.getElementById('lobby-players').innerText)`, 'Bob sees Alice join');
    assert.equal(await bob.visible('notice'), false, "Bob's first tab is not replaced");
    assert.equal(await bob.evaluate(`document.querySelectorAll('#lobby-players li').length`), 2);
  });

  await step('a link to an unused code opens that room; the next visitor joins it', async () => {
    const unused = code === 'KMNP' ? 'QRST' : 'KMNP';
    const dana = await open('dana');
    await dana.goto(`${site.url}/?room=${unused}`);
    await dana.waitFor(shown('screen-home'), 'home');
    assert.equal(await dana.evaluate(`document.getElementById('code').value`), unused, 'link pre-fills the code');
    assert.equal(await dana.text('enter-btn'), `Join room ${unused}`);
    await dana.type('nickname', 'Dana');
    await dana.click('enter-btn');
    await dana.waitFor(shown('screen-lobby'), 'Dana opens the room');
    assert.equal(await dana.text('lobby-code'), unused);
    assert.equal(await dana.visible('start-btn'), true, 'Dana is host');
    const erin = await open('erin');
    await erin.goto(`${site.url}/?room=${unused}`);
    await erin.waitFor(shown('screen-home'), 'home');
    await erin.type('nickname', 'Erin');
    await erin.click('enter-btn');
    await erin.waitFor(shown('screen-lobby'), 'Erin joins the same room');
    assert.equal(await erin.visible('start-btn'), false, 'Erin is not host');
    await dana.waitFor(`document.querySelectorAll('#lobby-players li').length === 2`, 'Dana sees two players');

    // Erin joined by code; now she opens her group's link in a new tab, which rejoins with her token.
    const groupLink = `${site.url}/?room=${unused}#key=${'E'.repeat(22)}`;
    const erinTab2 = await open('erin-tab2', erin.contextId);
    await erinTab2.goto(groupLink);
    await erinTab2.waitFor(shown('screen-lobby'), 'Erin rejoins');
    assert.equal(await erinTab2.evaluate(`document.getElementById('share-link').value`), groupLink, "the room takes the link's key");
    await dana.waitFor(`document.getElementById('share-link').value === ${JSON.stringify(groupLink)}`, 'Dana gets it too');
  });

  await step('no page errors and no unexpected requests', async () => {
    assert.deepEqual(pages.flatMap((page) => page.problems), []);
    // Only the page and the game WebSocket: a request for app.js or style.css means the page isn't one file.
    // A request with a key would send the group's secret to the web host (group-stats D5).
    const allowed = new RegExp(`^${site.url}/(\\?room=[A-Z]{4})?$|^ws://localhost:3000/ws$`);
    const unexpected = [...new Set(pages.flatMap((page) => page.requests))].filter((url) => !allowed.test(url));
    assert.deepEqual(unexpected, []);
  });
});
