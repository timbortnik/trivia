// Trivia browser client. It speaks the wire contract in design D17
// (openspec/changes/archive/2026-11-29-add-multiplayer-trivia/design.md); the server owns all game state.
// Types come from shared/protocol.ts with `import type`, so the compiled file has no imports.

import type {
  ClientMessage,
  CreateMessage,
  ErrorMessage,
  JoinedMessage,
  JoinMessage,
  PlayerView,
  RejoinMessage,
  ServerMessage,
  StateMessage,
} from '../shared/protocol.js';

type RoomRequest = CreateMessage | JoinMessage | RejoinMessage;
type Screen = 'home' | 'rejoin' | StateMessage['phase'];

const SERVER_URL = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'ws://localhost:3000/ws'
  : 'wss://trivia-server.bortnik.org/ws';
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 10000;
// If the very first connection neither opens nor fails within this time, the
// server is probably waking up, so show the wake-up notice anyway.
const SLOW_START_MS = 3000;
const CLOSE_REPLACED = 4001;
const LETTERS = ['A', 'B', 'C', 'D'];

const NOTICE_STARTING = 'The game server is starting. This may take up to a minute.';
const NOTICE_RECONNECTING = 'Connection lost. Reconnecting…';
const NOTICE_REPLACED = 'The game is open in another tab, so this tab has stopped.';

// Connection
let ws: WebSocket | null = null;
let everConnected = false;
let retryMs = FIRST_RETRY_MS;
let stopped = false; // set by `replaced`: never reconnect automatically

// Room and requests
let roomCode = (new URLSearchParams(location.search).get('room') || '').trim().toUpperCase();
let queued: CreateMessage | JoinMessage | null = null; // chosen while not connected; sent on open
let awaiting: RoomRequest | null = null; // sent and not yet answered
// The join the player chose, when enterRoom sent a rejoin with a stored token instead (returning-players D5).
let rejoinFallback: JoinMessage | null = null;
let shownVersion = -1; // version of the snapshot on screen
let state: StateMessage | null = null; // the snapshot on screen
let clockOffset = 0; // server clock minus device clock, in ms
// The answer sent for a question; option becomes null if the server rejects it.
let sentAnswer: { questionIndex: number; option: number | null } | null = null;
let currentScreen: Screen | null = null;

/** The element with this id; the page is broken if it is missing. */
function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const optionButtons = [...document.querySelectorAll<HTMLButtonElement>('#q-options button')];

function letter(index: number): string {
  return LETTERS[index] ?? String(index + 1);
}

// ---- Connection -----------------------------------------------------------

function connect(): void {
  ws = new WebSocket(SERVER_URL);
  ws.addEventListener('open', onOpen);
  ws.addEventListener('message', onMessage);
  ws.addEventListener('close', onClose);
}

function isOpen(): boolean {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

function send(msg: ClientMessage): void {
  ws?.send(JSON.stringify(msg));
}

function onOpen(): void {
  everConnected = true;
  retryMs = FIRST_RETRY_MS;
  setNotice(null);
  const token = roomCode ? readStored(tokenKey(roomCode)) : null;
  if (token) {
    request({ type: 'rejoin', code: roomCode, token });
  } else if (queued) {
    enterRoom(queued);
  }
}

function onClose(event: CloseEvent): void {
  ws = null;
  // A create or join that got no answer is sent again after reconnecting, including a join that
  // was waiting on its rejoin-with-token first (D5).
  const lost = awaiting?.type === 'rejoin' ? rejoinFallback : awaiting;
  if (lost) queued = lost;
  awaiting = null;
  rejoinFallback = null;
  if (event.code === CLOSE_REPLACED) stopped = true;
  if (stopped) {
    setNotice(NOTICE_REPLACED, true);
    return;
  }
  setNotice(everConnected ? NOTICE_RECONNECTING : NOTICE_STARTING);
  setTimeout(connect, retryMs);
  retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
  render(state);
}

// Sends a create, join or rejoin; the reply is `joined` or `error`. `fallback` is the join to send
// instead if this rejoin fails.
function request(msg: RoomRequest, fallback: JoinMessage | null = null): void {
  queued = null;
  awaiting = msg;
  rejoinFallback = fallback;
  send(msg);
  render(state);
}

// Sends the create or join the player chose. For a room this device holds a token for, it rejoins
// with the token first, so the player isn't refused because of their own nickname (D5).
function enterRoom(msg: CreateMessage | JoinMessage): void {
  const token = msg.type === 'join' ? readStored(tokenKey(msg.code)) : null;
  if (msg.type === 'join' && token) request({ type: 'rejoin', code: msg.code, token }, msg);
  else request(msg);
}

// Sends start, playAgain or answer. Returns whether it was sent.
// Nothing is sent while a rejoin is still waiting for its reply.
function sendAction(msg: ClientMessage): boolean {
  clearError();
  if (!isOpen() || awaiting !== null) {
    showError('Not connected yet. Try again in a moment.');
    return false;
  }
  send(msg);
  return true;
}

// ---- Messages from the server ---------------------------------------------

function onMessage(event: MessageEvent<string>): void {
  let msg: ServerMessage;
  try {
    msg = JSON.parse(event.data) as ServerMessage;
  } catch {
    showError('The server sent a message this page cannot read.');
    return;
  }
  switch (msg.type) {
    case 'joined': onJoined(msg); break;
    case 'state': onState(msg); break;
    case 'error': onError(msg); break;
    case 'replaced': onReplaced(); break;
    default:
      showError(`The server sent a message this page does not understand: ${(msg as { type?: unknown }).type}`);
  }
}

function onJoined(msg: JoinedMessage): void {
  roomCode = msg.code;
  writeStored(tokenKey(msg.code), msg.token);
  // The server accepted this nickname, so offer it next time (returning-players D6). A rejoin
  // doesn't change the nickname, and a refused one never gets here.
  if (awaiting && awaiting.type !== 'rejoin') writeStored(NICKNAME_KEY, awaiting.nickname.trim());
  history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(msg.code)}`);
  awaiting = null;
  rejoinFallback = null;
  queued = null;
  shownVersion = -1; // a new room, or a restarted server, counts versions from 0 again
  sentAnswer = null;
  // The `state` that always follows draws the screen.
}

function onState(msg: StateMessage): void {
  if (msg.version <= shownVersion) return; // older than what is on screen
  shownVersion = msg.version;
  clockOffset = msg.serverNow - Date.now();
  if (sentAnswer && sentAnswer.questionIndex !== msg.questionIndex) sentAnswer = null;
  state = msg;
  render(state);
}

function onError(msg: ErrorMessage): void {
  const failed = awaiting;
  const fallback = rejoinFallback;
  awaiting = null;
  rejoinFallback = null;
  if (failed && failed.type === 'rejoin') {
    // The stored token is no good any more: forget it.
    removeStored(tokenKey(failed.code));
    if (fallback) {
      // The player pressed Join, so join with their nickname, without a message (D5).
      request(fallback);
      return;
    }
    // An automatic rejoin failed: back to the home form.
    state = null;
    shownVersion = -1;
    if (msg.code === 'room_not_found') {
      // The room is gone or no longer has this player; either way, Join gets them back in, so keep
      // the code and the link (reopen-rooms-from-links D4, returning-players D5). It's information,
      // not a problem, so it uses the neutral box (one-button-home-form D4).
      $<HTMLInputElement>('code').value = failed.code;
      render(state);
      const needsNickname = $<HTMLInputElement>('nickname').value.trim() === '';
      showInfo(`You're no longer in room ${failed.code}. ` +
        `${needsNickname ? 'Enter a nickname and press' : 'Press'} Join to go back in.`);
      $(needsNickname ? 'nickname' : 'enter-btn').focus();
      return;
    }
    $<HTMLInputElement>('code').value = failed.code;
  }
  if (msg.code === 'answer_rejected' && sentAnswer) sentAnswer.option = null;
  render(state);
  showError(msg.message || `The server refused the request (${msg.code}).`);
}

function onReplaced(): void {
  stopped = true; // the server closes with 4001 next; onClose must not reconnect
  setNotice(NOTICE_REPLACED, true);
}

// ---- Player actions --------------------------------------------------------

function onHomeSubmit(event: SubmitEvent): void {
  event.preventDefault();
  clearError();
  const nickname = $<HTMLInputElement>('nickname').value;
  const code = $<HTMLInputElement>('code').value.trim().toUpperCase();
  // An empty code creates a room with a random code; any code joins or reopens that room (D2).
  const msg: CreateMessage | JoinMessage = code ? { type: 'join', code, nickname } : { type: 'create', nickname };
  if (isOpen()) {
    enterRoom(msg);
  } else {
    queued = msg; // sent by onOpen
    render(state);
  }
}

function answer(option: number): void {
  if (!state || state.phase !== 'question' || state.questionIndex === null) return;
  if (state.you.choice !== null) return;
  if (sentAnswer && sentAnswer.questionIndex === state.questionIndex) return;
  if (!sendAction({ type: 'answer', questionIndex: state.questionIndex, option })) return;
  sentAnswer = { questionIndex: state.questionIndex, option };
  render(state);
}

async function copyLink(): Promise<void> {
  const input = $<HTMLInputElement>('share-link');
  try {
    await navigator.clipboard.writeText(input.value);
    $('copy-status').textContent = 'Link copied.';
  } catch {
    input.select();
    $('copy-status').textContent = 'Could not copy automatically. The link is selected, so copy it from there.';
  }
}

// ---- Rendering --------------------------------------------------------------

function render(s: StateMessage | null): void {
  if (!s) {
    if (roomCode && readStored(tokenKey(roomCode))) {
      $('rejoin-code').textContent = roomCode;
      showScreen('rejoin');
    } else {
      renderHome();
      showScreen('home');
    }
    return;
  }
  switch (s.phase) {
    case 'lobby': renderLobby(s); break;
    case 'question': renderQuestion(s); break;
    case 'reveal': renderReveal(s); break;
    case 'final': renderFinal(s); break;
    default:
      showError(`The server sent an unknown game phase: ${(s as { phase?: unknown }).phase}`);
      return;
  }
  showScreen(s.phase);
  tick();
}

// The one home-form button says what it will do (one-button-home-form D1).
function updateEnterLabel(): void {
  const code = $<HTMLInputElement>('code').value.trim().toUpperCase();
  $('enter-btn').textContent = code ? `Join room ${code}` : 'Create a new room';
}

function renderHome(): void {
  $<HTMLButtonElement>('enter-btn').disabled = awaiting !== null;
  updateEnterLabel();
  let status = '';
  if (awaiting) {
    status = awaiting.type === 'create' ? 'Creating a room…' : `Joining room ${awaiting.code}…`;
  } else if (queued) {
    status = queued.type === 'create'
      ? 'Waiting for the game server. Your room will be created as soon as it is up.'
      : `Waiting for the game server. You will join room ${queued.code} as soon as it is up.`;
  }
  $('home-status').textContent = status;
}

function renderLobby(s: StateMessage): void {
  $('lobby-code').textContent = s.code;
  $<HTMLInputElement>('share-link').value = location.origin + location.pathname + '?room=' + s.code;
  renderPlayers($('lobby-players'), s, false);
  $('game-settings').hidden = !s.you.isHost;
  $('start-btn').hidden = !s.you.isHost;
  $('lobby-wait').hidden = s.you.isHost;
}

function renderQuestion(s: StateMessage): void {
  const { question, questionIndex } = s;
  if (!question || questionIndex === null) return showError('The server sent a question without its text.');
  const sentHere = sentAnswer !== null && sentAnswer.questionIndex === questionIndex;
  const mine = s.you.choice ?? (sentHere ? sentAnswer!.option : null);
  const locked = s.you.choice !== null || sentHere;

  $('q-heading').textContent = `Question ${questionIndex + 1} of ${s.questionCount}`;
  $('q-category').textContent = question.category || '';
  $('q-category').hidden = !question.category;
  $('q-text').textContent = question.text;
  optionButtons.forEach((button, i) => {
    const text = button.querySelector('.text');
    if (text) text.textContent = question.options[i] ?? '';
    button.disabled = locked;
    button.classList.toggle('chosen', i === mine);
    button.setAttribute('aria-pressed', String(i === mine));
  });
  if (mine !== null) {
    $('q-status').textContent = `You chose ${letter(mine)}. Waiting for the others…`;
  } else {
    $('q-status').textContent = locked ? 'Your answer was not accepted.' : 'Choose your answer.';
  }
  renderPlayers($('q-players'), s, true);
}

function renderReveal(s: StateMessage): void {
  const { question, questionIndex, reveal } = s;
  if (!question || !reveal || questionIndex === null) return showError('The server sent a reveal without its answer.');
  const last = questionIndex + 1 >= s.questionCount;
  const correct = reveal.correct;
  const mine = s.you.choice;

  $('r-heading').textContent = `Question ${questionIndex + 1} of ${s.questionCount}`;
  $('r-next').textContent = last ? 'Final results' : 'Next question';
  $('r-text').textContent = question.text;
  $('r-options').replaceChildren(...question.options.map((text, i) => {
    const item = el('li', 'option');
    item.classList.toggle('correct', i === correct);
    item.classList.toggle('chosen', i === mine);
    item.append(el('span', 'letter', letter(i)), el('span', 'text', text));
    if (i === correct) item.append(el('span', 'tag done', 'correct'));
    if (i === mine) item.append(el('span', 'tag', 'your answer'));
    return item;
  }));
  if (mine === null) {
    $('r-you').textContent = `You did not answer. The correct answer was ${letter(correct)}.`;
  } else if (mine === correct) {
    $('r-you').textContent = `Correct! You gained ${reveal.gained[s.you.id] ?? 0} points.`;
  } else {
    $('r-you').textContent = `Wrong answer. The correct answer was ${letter(correct)}.`;
  }
  renderStandings($('r-standings'), s, true);
}

function renderFinal(s: StateMessage): void {
  renderStandings($('final-standings'), s, false);
  $('again-btn').hidden = !s.you.isHost;
  $('final-wait').hidden = s.you.isHost;
}

// Lobby and question screens: one line per player.
function renderPlayers(list: HTMLElement, s: StateMessage, showAnswered: boolean): void {
  list.replaceChildren(...s.players.map((p) => {
    const item = el('li', p.connected ? '' : 'offline');
    item.append(...playerLabel(p, s));
    if (showAnswered) {
      item.append(p.answered ? el('span', 'tag done', 'answered') : el('span', 'tag', 'not yet'));
    }
    return item;
  }));
}

// Reveal and final screens: a table in standings order (the server sorts `players`).
function renderStandings(tbody: HTMLElement, s: StateMessage, withRound: boolean): void {
  tbody.replaceChildren(...s.players.map((p, i) => {
    const row = el('tr', p.id === s.you.id ? 'me' : '');
    const who = el('div', 'player');
    who.append(...playerLabel(p, s));
    const nameCell = el('td');
    nameCell.append(who);
    row.append(el('td', 'num', String(i + 1)), nameCell);
    if (withRound && s.reveal) {
      const choice = s.reveal.choices[p.id];
      row.append(el('td', '', choice === undefined ? 'none' : letter(choice)));
      row.append(el('td', 'num', `+${s.reveal.gained[p.id] ?? 0}`));
    }
    row.append(el('td', 'num', String(p.score)));
    return row;
  }));
}

// Connection dot, nickname, and tags for "you", "host" and "disconnected".
function playerLabel(p: PlayerView, s: StateMessage): HTMLElement[] {
  const dot = el('span', p.connected ? 'dot' : 'dot off');
  dot.setAttribute('aria-hidden', 'true');
  const nodes: HTMLElement[] = [dot, el('span', 'name', p.nickname)];
  if (p.id === s.you.id) nodes.push(el('span', 'tag', 'you'));
  if (p.isHost) nodes.push(el('span', 'tag', 'host'));
  if (!p.connected) nodes.push(el('span', 'tag', 'disconnected'));
  return nodes;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showScreen(name: Screen): void {
  for (const section of document.querySelectorAll<HTMLElement>('main > section')) {
    section.hidden = section.id !== `screen-${name}`;
  }
  if (name === currentScreen) return;
  const firstScreen = currentScreen === null;
  currentScreen = name;
  clearError();
  // Move focus to the new screen's heading so screen readers announce it.
  if (!firstScreen) $(`screen-${name}`).querySelector('h2')?.focus();
}

// Countdown from the server's deadline, corrected for the device clock.
function tick(): void {
  if (!state || state.deadline === null) return;
  const msLeft = Math.max(0, state.deadline - (Date.now() + clockOffset));
  const text = String(Math.ceil(msLeft / 1000));
  for (const span of document.querySelectorAll('.seconds')) span.textContent = text;
}

function setNotice(text: string | null, offerReload = false): void {
  $('notice').hidden = !text;
  $('notice-text').textContent = text || '';
  $('reload-btn').hidden = !offerReload;
}

function showError(text: string): void {
  clearError();
  $('error').textContent = text;
  $('error').hidden = false;
}

// Information that needs no alarm, in the neutral box (one-button-home-form D4).
function showInfo(text: string): void {
  clearError();
  $('info').textContent = text;
  $('info').hidden = false;
}

// Clears both the error and the information message.
function clearError(): void {
  for (const id of ['error', 'info']) {
    $(id).hidden = true;
    $(id).textContent = '';
  }
}

// ---- Storage: player tokens (design D17) and the last nickname (returning-players D6) ----
// localStorage can be blocked by browser settings; the game still works then,
// only a refresh cannot rejoin and the nickname isn't filled in.

const tokenKey = (code: string) => `trivia:token:${code}`;
const NICKNAME_KEY = 'trivia:nickname';

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    console.warn('Cannot read localStorage:', err);
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.warn('Cannot write localStorage:', err);
  }
}

function removeStored(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.warn('Cannot write localStorage:', err);
  }
}

// ---- Start -------------------------------------------------------------------

$<HTMLFormElement>('home-form').addEventListener('submit', onHomeSubmit);
$('code').addEventListener('input', updateEnterLabel);
optionButtons.forEach((button, i) => button.addEventListener('click', () => answer(i)));
$('start-btn').addEventListener('click', () => sendAction({
  type: 'start',
  questionCount: Number($<HTMLSelectElement>('question-count').value),
  questionSeconds: Number($<HTMLSelectElement>('question-seconds').value),
}));
$('again-btn').addEventListener('click', () => sendAction({ type: 'playAgain' }));
$('copy-btn').addEventListener('click', () => void copyLink());
$('reload-btn').addEventListener('click', () => location.reload());

$<HTMLInputElement>('code').value = roomCode;
// Offer the last accepted nickname, unless the browser has already filled the field (D6).
const nicknameInput = $<HTMLInputElement>('nickname');
if (!nicknameInput.value) nicknameInput.value = readStored(NICKNAME_KEY) ?? '';
render(state);
connect();
setInterval(tick, 250);
setTimeout(() => {
  if (!everConnected) setNotice(NOTICE_STARTING);
}, SLOW_START_MS);
