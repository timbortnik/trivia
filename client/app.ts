// Trivia browser client. It speaks the wire contract in design D17
// (openspec/changes/archive/2026-11-29-add-multiplayer-trivia/design.md); the server owns all game state.
// Types come from shared/protocol.ts with `import type`, so the compiled file has no imports.

import type {
  Award,
  AwardKind,
  ClientMessage,
  CreateMessage,
  ErrorMessage,
  GroupMessage,
  JoinedMessage,
  JoinMessage,
  PlayerStats,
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
// The key of the link this page was opened with, until a room is joined. Another tab in the same room
// may store the room's old key again before this page has sent the link's (group-stats D5).
let linkKey: { code: string; key: string } | null = null;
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
// The names of a group, for the picker on the home form (group-stats D5).
let group: GroupMessage | null = null;
let lookedUp: string | null = null; // the code last asked about on this connection
let lookupPending = false;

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
    const key = groupKeyFor(roomCode);
    request({ type: 'rejoin', code: roomCode, token, ...(key && { key }) });
  } else if (queued) {
    enterRoom(queued);
  } else {
    render(state); // on the home form, this asks for the group's names
  }
}

function onClose(event: CloseEvent): void {
  ws = null;
  lookedUp = null; // ask again after reconnecting
  lookupPending = false;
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
// with the token first, so the player isn't refused because of their own nickname (D5). Only when
// the chosen nickname is the one that token belongs to: another name joins as that name.
function enterRoom(msg: CreateMessage | JoinMessage): void {
  const token = msg.type === 'join' ? readStored(tokenKey(msg.code)) : null;
  if (msg.type === 'join' && token && sameNickname(readStored(nicknameKey(msg.code)), msg.nickname)) {
    request({ type: 'rejoin', code: msg.code, token, ...(msg.key && { key: msg.key }) }, msg);
  } else {
    request(msg);
  }
}

// The server compares nicknames trimmed and case-insensitively. A token saved before the nickname
// was saved with it matches no name.
function sameNickname(stored: string | null, chosen: string): boolean {
  return stored !== null && stored.toLowerCase() === chosen.trim().toLowerCase();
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
    case 'group': onGroup(msg); break;
    default:
      showError(`The server sent a message this page does not understand: ${(msg as { type?: unknown }).type}`);
  }
}

function onJoined(msg: JoinedMessage): void {
  roomCode = msg.code;
  linkKey = null; // sent; from now on the room says which key it has
  writeStored(tokenKey(msg.code), msg.token);
  writeStored(ROOM_KEY, msg.code);
  // The server accepted this nickname, so offer it next time (returning-players D6). A rejoin
  // doesn't change the nickname, and a refused one never gets here.
  if (awaiting && awaiting.type !== 'rejoin') {
    writeStored(NICKNAME_KEY, awaiting.nickname.trim());
    writeStored(nicknameKey(msg.code), awaiting.nickname.trim()); // whose token this is
  }
  history.replaceState(null, '', roomPath(msg.code));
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
  // The group's key comes with every state, and may change once if the room takes a joiner's (D5).
  if (msg.groupKey && readStored(groupKeyKey(msg.code)) !== msg.groupKey) {
    writeStored(groupKeyKey(msg.code), msg.groupKey);
    history.replaceState(null, '', roomPath(msg.code, msg.groupKey));
  }
  if (sentAnswer && sentAnswer.questionIndex !== msg.questionIndex) sentAnswer = null;
  state = msg;
  render(state);
}

function onGroup(msg: GroupMessage): void {
  lookupPending = false;
  group = msg;
  if (!state) render(state);
}

function onError(msg: ErrorMessage): void {
  if (lookupPending && awaiting === null && msg.code === 'bad_message') {
    // An older server doesn't know `lookup`. Names can still be typed, so there's nothing to report.
    lookupPending = false;
    return;
  }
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
  enterFromForm();
}

function enterFromForm(): void {
  clearError();
  const nickname = $<HTMLInputElement>('nickname').value;
  const code = $<HTMLInputElement>('code').value.trim().toUpperCase();
  // An empty code creates a room with a random code; any code joins or reopens that room (D2).
  const key = code ? groupKeyFor(code) : null;
  const msg: CreateMessage | JoinMessage = code
    ? { type: 'join', code, nickname, ...(key && { key }) }
    : { type: 'create', nickname };
  if (isOpen()) {
    enterRoom(msg);
  } else {
    queued = msg; // sent by onOpen
    render(state);
  }
}

// One tap on a name joins as that player.
function pickName(nickname: string): void {
  $<HTMLInputElement>('nickname').value = nickname;
  enterFromForm();
}

function useRecentRoom(): void {
  $<HTMLInputElement>('code').value = readStored(ROOM_KEY) ?? '';
  renderHome();
  $('nickname').focus();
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

  const code = $<HTMLInputElement>('code').value.trim().toUpperCase();
  const recent = readStored(ROOM_KEY);
  $('recent-btn').hidden = !recent || code !== '';
  $('recent-btn').textContent = `Play in room ${recent} again`;
  renderPicker(code);
}

// The names of players who were in this group before; asks the server once per code. Only the
// group's key, from its link, opens them (group-stats D5).
function renderPicker(code: string): void {
  const valid = /^[A-Z]{4}$/.test(code);
  const key = valid ? groupKeyFor(code) : null;
  if (key && code !== lookedUp && isOpen() && awaiting === null) {
    lookedUp = code;
    lookupPending = true;
    send({ type: 'lookup', code, key });
  }
  $('picker-hint').hidden = !valid || key !== null;
  const players = key && group?.code === code ? group.players : [];
  $('picker').hidden = players.length === 0;
  $('picker-names').replaceChildren(...players.map((p) => {
    const button = el('button', 'pick');
    button.type = 'button';
    button.disabled = p.inRoom || awaiting !== null;
    button.append(avatar(p.nickname), el('span', 'name', p.nickname),
      el('span', 'tag', p.inRoom ? 'already in' : plural(p.games, 'game')));
    button.addEventListener('click', () => pickName(p.nickname));
    return button;
  }));
}

function renderLobby(s: StateMessage): void {
  $('lobby-code').textContent = s.code;
  $<HTMLInputElement>('share-link').value = location.origin + roomPath(s.code, s.groupKey);
  renderPlayers($('lobby-players'), s, false);
  $('game-settings').hidden = !s.you.isHost;
  $('start-btn').hidden = !s.you.isHost;
  $('lobby-wait').hidden = s.you.isHost;
  renderStats($('lobby-stats'), s);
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
    const body = el('div', 'body'); // the tags move below the text when both don't fit
    body.append(el('span', 'text', text));
    if (i === correct || i === mine) {
      const tags = el('span', 'tags');
      if (i === correct) tags.append(el('span', 'tag done', 'correct'));
      if (i === mine) tags.append(el('span', 'tag', 'your answer'));
      body.append(tags);
    }
    item.append(el('span', 'letter', letter(i)), body);
    return item;
  }));
  if (mine === null) {
    $('r-you').textContent = `You did not answer. The correct answer was ${letter(correct)}.`;
  } else if (mine === correct) {
    $('r-you').textContent = `Correct! You gained ${reveal.gained[s.you.id] ?? 0} points.`;
  } else {
    $('r-you').textContent = `Wrong answer. The correct answer was ${letter(correct)}.`;
  }
  $('r-you').className = `result ${mine === null ? '' : mine === correct ? 'good' : 'bad'}`;

  const facts: string[] = [];
  const fastest = s.players.find((p) => p.id === reveal.round?.fastest);
  if (fastest) facts.push(`⚡ Fastest: ${fastest.id === s.you.id ? 'you' : fastest.nickname}`);
  const streak = reveal.round?.streaks[s.you.id] ?? 0;
  if (streak >= 2) facts.push(`🔥 You have ${streak} right in a row`);
  $('r-round').textContent = facts.join(' · ');
  $('r-round').hidden = facts.length === 0;
  renderStandings($('r-standings'), s, true);
}

function renderFinal(s: StateMessage): void {
  renderStandings($('final-standings'), s, false);
  $('again-btn').hidden = !s.you.isHost;
  $('final-wait').hidden = s.you.isHost;
  renderPodium(s);
  renderAwards(s);
  renderStats($('final-stats'), s);
}

function renderPodium(s: StateMessage): void {
  const top = s.players.slice(0, 3).filter((p) => p.score > 0);
  $('podium').hidden = top.length < 2;
  $('podium').replaceChildren(...top.map((p, i) => {
    const step = el('div', `step place-${i + 1}`);
    step.append(avatar(p.nickname), el('span', 'podium-name', p.nickname),
      el('span', 'block', ['🥇', '🥈', '🥉'][i]));
    return step;
  }));
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

// The wording of the awards (group-stats D3): teasing is fine, making fun of someone is not.
const AWARDS: Record<AwardKind, { icon: string; title: string; why: (value: number) => string }> = {
  lightning: { icon: '⚡', title: 'Lightning Fingers', why: (v) => `right in ${seconds(v)} on average` },
  onFire: { icon: '🔥', title: 'On Fire', why: (v) => `${v} right answers in a row` },
  buzzer: { icon: '⏰', title: 'Buzzer Beater', why: (v) => `right with ${seconds(v)} to spare` },
  loneGenius: {
    icon: '🧠', title: 'Lone Genius',
    why: (v) => (v === 1 ? 'knew something nobody else did' : `knew ${v} things nobody else did`),
  },
  comeback: { icon: '🚀', title: 'Comeback Kid', why: (v) => `climbed ${plural(v, 'place')}` },
  deepThinker: { icon: '🦉', title: 'Deep Thinker', why: (v) => `takes ${seconds(v)}, and gets there` },
  boldGuesser: { icon: '🎲', title: 'Bold Guesser', why: (v) => `needed only ${seconds(v)} to pick a creative answer` },
  greatMinds: { icon: '🤝', title: 'Great Minds', why: (v) => `picked the same answer ${v} times` },
  goodSport: { icon: '🎉', title: 'Life of the Party', why: () => "it wouldn't be a game without you" },
};

function renderAwards(s: StateMessage): void {
  // A newer server may know awards this page doesn't.
  const awards = (s.awards ?? []).filter((a: Award) => Object.hasOwn(AWARDS, a.kind));
  $('awards-box').hidden = awards.length === 0;
  $('awards').replaceChildren(...awards.map((award) => {
    const { icon, title, why } = AWARDS[award.kind];
    const names = award.playerIds.map((id) => s.players.find((p) => p.id === id)?.nickname ?? 'someone');
    const item = el('li', award.playerIds.includes(s.you.id) ? 'mine' : '');
    const symbol = el('span', 'icon', icon);
    symbol.setAttribute('aria-hidden', 'true');
    const body = el('div');
    body.append(el('strong', '', title), el('div', 'winner', names.join(' & ')), el('div', 'why', why(award.value)));
    item.append(symbol, body);
    return item;
  }));
}

// The group's all-time stats, in the lobby and on the final screen.
function renderStats(box: HTMLElement, s: StateMessage): void {
  const { stats } = s;
  box.hidden = !stats;
  if (!stats) return;
  const list = el('ul', 'stats');
  list.append(...stats.players.map((p) => {
    const item = el('li');
    const head = el('div', 'player');
    head.append(avatar(p.nickname), el('span', 'name', p.nickname), el('span', 'tag', plural(p.wins, 'win')),
      el('span', 'tag', plural(p.games, 'game')));
    const facts = el('ul', 'facts');
    facts.append(...statFacts(p).map((fact) => el('li', '', fact)));
    item.append(head, facts);
    return item;
  }));
  box.replaceChildren(el('h3', '', `All-time stats of ${s.code}: ${plural(stats.games, 'game')}`), list);
  if (!stats.saved) box.append(el('p', 'hint', 'These stats may be lost when the room closes.'));
}

function statFacts(p: PlayerStats): string[] {
  const facts = [`🎯 ${p.accuracy}% right`, `🏆 Best game: ${p.bestAverage} points per question`];
  if (p.bestStreak >= 2) facts.push(`🔥 Best streak: ${p.bestStreak}`);
  if (p.favourite) facts.push(`💛 Knows best: ${p.favourite}`);
  if (p.rival) facts.push(`⚔️ Closest rival: ${p.rival.nickname} (${p.rival.ahead}–${p.rival.behind})`);
  return facts;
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
    if (withRound && s.reveal?.round) {
      const streak = s.reveal.round.streaks[p.id] ?? 0;
      const move = s.reveal.round.moves[p.id] ?? 0;
      if (streak >= 3) who.append(el('span', 'tag', `🔥 ${streak}`));
      if (move !== 0) who.append(el('span', `tag ${move > 0 ? 'done' : ''}`, `${move > 0 ? '▲' : '▼'} ${Math.abs(move)}`));
    }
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

// The first letter of a name on a colour that is always the same for that name.
function avatar(nickname: string): HTMLElement {
  let hash = 0x811c9dc5; // FNV-1a; the top bits are the best mixed
  for (const char of nickname.toLowerCase()) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  const node = el('span', `avatar colour-${hash >>> 29}`, [...nickname][0]?.toUpperCase());
  node.setAttribute('aria-hidden', 'true');
  return node;
}

// Avatar, connection dot, nickname, and tags for "you", "host" and "disconnected".
function playerLabel(p: PlayerView, s: StateMessage): HTMLElement[] {
  const dot = el('span', p.connected ? 'dot' : 'dot off');
  dot.setAttribute('aria-hidden', 'true');
  const nodes: HTMLElement[] = [avatar(p.nickname), dot, el('span', 'name', p.nickname)];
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
  if (state.questionMs) {
    $('q-timebar').style.width = `${Math.min(100, (100 * msLeft) / state.questionMs)}%`;
    $('q-timebar').classList.toggle('low', msLeft <= 5000);
  }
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

// The page's address for a room. The group's key rides along, so the link opens the group's names
// and stats. It comes after `#`, which browsers don't send to the web host (group-stats D5).
function roomPath(code: string, key = readStored(groupKeyKey(code))): string {
  const query = `?room=${encodeURIComponent(code)}`;
  return location.pathname + (key ? `${query}#key=${encodeURIComponent(key)}` : query);
}

// Keeps the group key of the link this page was opened with, for the name list and for reopening the
// room (D5). The first links had `&key=` instead of `#key=`; they still work, and the address is
// updated. A damaged key is ignored, so it can't replace a good one.
function keepLinkKey(): void {
  const oldKey = new URLSearchParams(location.search).get('key');
  const key = new URLSearchParams(location.hash.slice(1)).get('key') ?? oldKey;
  if (!roomCode || !key || !/^[A-Za-z0-9_-]{22}$/.test(key)) return;
  linkKey = { code: roomCode, key };
  writeStored(groupKeyKey(roomCode), key);
  if (oldKey) history.replaceState(null, '', roomPath(roomCode, key));
}

// The group key to send for a room: the link's, else the one this device keeps.
function groupKeyFor(code: string): string | null {
  return linkKey?.code === code ? linkKey.key : readStored(groupKeyKey(code));
}

// ---- Storage: player tokens (design D17) and the last nickname (returning-players D6) ----
// localStorage can be blocked by browser settings; the game still works then,
// only a refresh cannot rejoin and the nickname isn't filled in.

const tokenKey = (code: string) => `trivia:token:${code}`;
const nicknameKey = (code: string) => `trivia:name:${code}`; // the nickname the token belongs to
const groupKeyKey = (code: string) => `trivia:group:${code}`; // the group key from the room's link (group-stats D5)
const NICKNAME_KEY = 'trivia:nickname';
const ROOM_KEY = 'trivia:room'; // the last room joined, offered on the home form (group-stats D5)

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
$('code').addEventListener('input', renderHome);
$('recent-btn').addEventListener('click', useRecentRoom);
optionButtons.forEach((button, i) => button.addEventListener('click', () => answer(i)));
$('start-btn').addEventListener('click', () => sendAction({
  type: 'start',
  questionCount: Number($<HTMLSelectElement>('question-count').value),
  questionSeconds: Number($<HTMLSelectElement>('question-seconds').value),
}));
$('again-btn').addEventListener('click', () => sendAction({ type: 'playAgain' }));
$('copy-btn').addEventListener('click', () => void copyLink());
$('reload-btn').addEventListener('click', () => location.reload());
// Opening the group's link in a tab that already shows the same room code only changes the part after
// `#`, which doesn't load the page. Load it, so that link works like any other (group-stats D5).
window.addEventListener('hashchange', () => location.reload());

$<HTMLInputElement>('code').value = roomCode;
keepLinkKey();
// Offer the last accepted nickname, unless the browser has already filled the field (D6).
const nicknameInput = $<HTMLInputElement>('nickname');
if (!nicknameInput.value) nicknameInput.value = readStored(NICKNAME_KEY) ?? '';
render(state);
connect();
setInterval(tick, 250);
setTimeout(() => {
  if (!everConnected) setNotice(NOTICE_STARTING);
}, SLOW_START_MS);
