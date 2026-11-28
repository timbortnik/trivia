// Trivia browser client. It speaks the wire contract in design D17
// (openspec/changes/add-multiplayer-trivia/design.md); the server owns all game state.

const SERVER_URL = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'ws://localhost:3000/ws'
  : 'wss://trivia-server.bortnik.org/ws';
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 10000;
// If the very first connection neither opens nor fails within this time, the
// server is probably waking up, so show the wake-up notice anyway.
const SLOW_START_MS = 3000;
const LETTERS = ['A', 'B', 'C', 'D'];

const NOTICE_STARTING = 'The game server is starting. This may take up to a minute.';
const NOTICE_RECONNECTING = 'Connection lost. Reconnecting…';
const NOTICE_REPLACED = 'The game is open in another tab, so this tab has stopped.';

// Connection
let ws = null;
let everConnected = false;
let retryMs = FIRST_RETRY_MS;
let stopped = false; // set by `replaced`: never reconnect automatically

// Room and requests
let roomCode = (new URLSearchParams(location.search).get('room') || '').trim().toUpperCase();
let queued = null;     // create or join chosen while not connected; sent on open
let awaiting = null;   // create, join or rejoin sent and not yet answered
let shownVersion = -1; // version of the snapshot on screen
let state = null;      // the snapshot on screen
let clockOffset = 0;   // server clock minus device clock, in ms
let sentAnswer = null; // {questionIndex, option}; option becomes null if the server rejects it
let currentScreen = null;

const $ = (id) => document.getElementById(id);
const optionButtons = [...document.querySelectorAll('#q-options button')];

// ---- Connection -----------------------------------------------------------

function connect() {
  ws = new WebSocket(SERVER_URL);
  ws.addEventListener('open', onOpen);
  ws.addEventListener('message', onMessage);
  ws.addEventListener('close', onClose);
}

function isOpen() {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

function onOpen() {
  everConnected = true;
  retryMs = FIRST_RETRY_MS;
  setNotice(null);
  const token = roomCode ? readToken(roomCode) : null;
  if (token) {
    request({ type: 'rejoin', code: roomCode, token });
  } else if (queued) {
    request(queued);
  }
}

function onClose(event) {
  ws = null;
  // A create or join that got no answer is sent again after reconnecting.
  if (awaiting && awaiting.type !== 'rejoin') queued = awaiting;
  awaiting = null;
  if (event.code === 4001) stopped = true;
  if (stopped) {
    setNotice(NOTICE_REPLACED, true);
    return;
  }
  setNotice(everConnected ? NOTICE_RECONNECTING : NOTICE_STARTING);
  setTimeout(connect, retryMs);
  retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
  render(state);
}

// Sends a create, join or rejoin; the reply is `joined` or `error`.
function request(msg) {
  queued = null;
  awaiting = msg;
  ws.send(JSON.stringify(msg));
  render(state);
}

// Sends start, playAgain or answer. Returns whether it was sent.
// Nothing is sent while a rejoin is still waiting for its reply.
function sendAction(msg) {
  clearError();
  if (!isOpen() || awaiting !== null) {
    showError('Not connected yet. Try again in a moment.');
    return false;
  }
  ws.send(JSON.stringify(msg));
  return true;
}

// ---- Messages from the server ---------------------------------------------

function onMessage(event) {
  let msg;
  try {
    msg = JSON.parse(event.data);
  } catch {
    showError('The server sent a message this page cannot read.');
    return;
  }
  switch (msg.type) {
    case 'joined': onJoined(msg); break;
    case 'state': onState(msg); break;
    case 'error': onError(msg); break;
    case 'replaced': onReplaced(); break;
    default: showError(`The server sent a message this page does not understand: ${msg.type}`);
  }
}

function onJoined(msg) {
  roomCode = msg.code;
  writeToken(msg.code, msg.token);
  history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(msg.code)}`);
  awaiting = null;
  queued = null;
  shownVersion = -1; // a new room, or a restarted server, counts versions from 0 again
  sentAnswer = null;
  // The `state` that always follows draws the screen.
}

function onState(msg) {
  if (msg.version <= shownVersion) return; // older than what is on screen
  shownVersion = msg.version;
  clockOffset = msg.serverNow - Date.now();
  if (sentAnswer && sentAnswer.questionIndex !== msg.questionIndex) sentAnswer = null;
  state = msg;
  render(state);
}

function onError(msg) {
  const failed = awaiting;
  awaiting = null;
  if (failed && failed.type === 'rejoin') {
    // The stored token is no good any more: forget it and fall back to the home form.
    removeToken(failed.code);
    state = null;
    shownVersion = -1;
    if (msg.code === 'room_not_found') {
      roomCode = '';
      $('code').value = '';
      history.replaceState(null, '', location.pathname);
      render(state);
      showError(`Room ${failed.code} no longer exists. Enter a nickname to create a new room.`);
      $('nickname').focus();
      return;
    }
    $('code').value = failed.code;
  }
  if (msg.code === 'answer_rejected' && sentAnswer) sentAnswer.option = null;
  render(state);
  showError(msg.message || `The server refused the request (${msg.code}).`);
}

function onReplaced() {
  stopped = true; // the server closes with 4001 next; onClose must not reconnect
  setNotice(NOTICE_REPLACED, true);
}

// ---- Player actions --------------------------------------------------------

function onHomeSubmit(event) {
  event.preventDefault();
  clearError();
  const nickname = $('nickname').value;
  const code = $('code').value.trim().toUpperCase();
  const create = event.submitter && event.submitter.value === 'create';
  if (!create && !code) {
    showError('Enter a room code to join, or create a new room.');
    return;
  }
  const msg = create ? { type: 'create', nickname } : { type: 'join', code, nickname };
  if (isOpen()) {
    request(msg);
  } else {
    queued = msg; // sent by onOpen
    render(state);
  }
}

function answer(option) {
  if (!state || state.phase !== 'question') return;
  if (state.you.choice !== null) return;
  if (sentAnswer && sentAnswer.questionIndex === state.questionIndex) return;
  if (!sendAction({ type: 'answer', questionIndex: state.questionIndex, option })) return;
  sentAnswer = { questionIndex: state.questionIndex, option };
  render(state);
}

async function copyLink() {
  const input = $('share-link');
  try {
    await navigator.clipboard.writeText(input.value);
    $('copy-status').textContent = 'Link copied.';
  } catch {
    input.select();
    $('copy-status').textContent = 'Could not copy automatically. The link is selected, so copy it from there.';
  }
}

// ---- Rendering --------------------------------------------------------------

function render(s) {
  if (!s) {
    if (roomCode && readToken(roomCode)) {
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
      showError(`The server sent an unknown game phase: ${s.phase}`);
      return;
  }
  showScreen(s.phase);
  tick();
}

function renderHome() {
  $('join-btn').disabled = awaiting !== null;
  $('create-btn').disabled = awaiting !== null;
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

function renderLobby(s) {
  $('lobby-code').textContent = s.code;
  $('share-link').value = location.origin + location.pathname + '?room=' + s.code;
  renderPlayers($('lobby-players'), s, false);
  $('start-btn').hidden = !s.you.isHost;
  $('lobby-wait').hidden = s.you.isHost;
}

function renderQuestion(s) {
  const sentHere = sentAnswer !== null && sentAnswer.questionIndex === s.questionIndex;
  const mine = s.you.choice ?? (sentHere ? sentAnswer.option : null);
  const locked = s.you.choice !== null || sentHere;

  $('q-heading').textContent = `Question ${s.questionIndex + 1} of ${s.questionCount}`;
  $('q-category').textContent = s.question.category || '';
  $('q-category').hidden = !s.question.category;
  $('q-text').textContent = s.question.text;
  optionButtons.forEach((button, i) => {
    button.querySelector('.text').textContent = s.question.options[i];
    button.disabled = locked;
    button.classList.toggle('chosen', i === mine);
    button.setAttribute('aria-pressed', String(i === mine));
  });
  if (mine !== null) {
    $('q-status').textContent = `You chose ${LETTERS[mine]}. Waiting for the others…`;
  } else {
    $('q-status').textContent = locked ? 'Your answer was not accepted.' : 'Choose your answer.';
  }
  renderPlayers($('q-players'), s, true);
}

function renderReveal(s) {
  const last = s.questionIndex + 1 >= s.questionCount;
  const correct = s.reveal.correct;
  const mine = s.you.choice;

  $('r-heading').textContent = `Question ${s.questionIndex + 1} of ${s.questionCount}`;
  $('r-next').textContent = last ? 'Final results' : 'Next question';
  $('r-text').textContent = s.question.text;
  $('r-options').replaceChildren(...s.question.options.map((text, i) => {
    const item = el('li', 'option');
    item.classList.toggle('correct', i === correct);
    item.classList.toggle('chosen', i === mine);
    item.append(el('span', 'letter', LETTERS[i]), el('span', 'text', text));
    if (i === correct) item.append(el('span', 'tag done', 'correct'));
    if (i === mine) item.append(el('span', 'tag', 'your answer'));
    return item;
  }));
  if (mine === null) {
    $('r-you').textContent = `You did not answer. The correct answer was ${LETTERS[correct]}.`;
  } else if (mine === correct) {
    $('r-you').textContent = `Correct! You gained ${s.reveal.gained[s.you.id] ?? 0} points.`;
  } else {
    $('r-you').textContent = `Wrong answer. The correct answer was ${LETTERS[correct]}.`;
  }
  renderStandings($('r-standings'), s, true);
}

function renderFinal(s) {
  renderStandings($('final-standings'), s, false);
  $('again-btn').hidden = !s.you.isHost;
  $('final-wait').hidden = s.you.isHost;
}

// Lobby and question screens: one line per player.
function renderPlayers(list, s, showAnswered) {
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
function renderStandings(tbody, s, withRound) {
  tbody.replaceChildren(...s.players.map((p, i) => {
    const row = el('tr', p.id === s.you.id ? 'me' : '');
    const who = el('div', 'player');
    who.append(...playerLabel(p, s));
    const nameCell = el('td');
    nameCell.append(who);
    row.append(el('td', 'num', String(i + 1)), nameCell);
    if (withRound) {
      const choice = s.reveal.choices[p.id];
      row.append(el('td', '', choice === undefined ? 'none' : LETTERS[choice]));
      row.append(el('td', 'num', `+${s.reveal.gained[p.id] ?? 0}`));
    }
    row.append(el('td', 'num', String(p.score)));
    return row;
  }));
}

// Connection dot, nickname, and tags for "you", "host" and "disconnected".
function playerLabel(p, s) {
  const dot = el('span', p.connected ? 'dot' : 'dot off');
  dot.setAttribute('aria-hidden', 'true');
  const nodes = [dot, el('span', 'name', p.nickname)];
  if (p.id === s.you.id) nodes.push(el('span', 'tag', 'you'));
  if (p.isHost) nodes.push(el('span', 'tag', 'host'));
  if (!p.connected) nodes.push(el('span', 'tag', 'disconnected'));
  return nodes;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showScreen(name) {
  for (const section of document.querySelectorAll('main > section')) {
    section.hidden = section.id !== `screen-${name}`;
  }
  if (name === currentScreen) return;
  const firstScreen = currentScreen === null;
  currentScreen = name;
  clearError();
  // Move focus to the new screen's heading so screen readers announce it.
  if (!firstScreen) $(`screen-${name}`).querySelector('h2').focus();
}

// Countdown from the server's deadline, corrected for the device clock.
function tick() {
  if (!state || state.deadline === null) return;
  const msLeft = Math.max(0, state.deadline - (Date.now() + clockOffset));
  const text = String(Math.ceil(msLeft / 1000));
  for (const span of document.querySelectorAll('.seconds')) span.textContent = text;
}

function setNotice(text, offerReload = false) {
  $('notice').hidden = !text;
  $('notice-text').textContent = text || '';
  $('reload-btn').hidden = !offerReload;
}

function showError(text) {
  $('error').textContent = text;
  $('error').hidden = false;
}

function clearError() {
  $('error').hidden = true;
  $('error').textContent = '';
}

// ---- Token storage (design D17: key trivia:token:<CODE>) ---------------------
// localStorage can be blocked by browser settings; the game still works then,
// only a refresh cannot rejoin.

function readToken(code) {
  try {
    return localStorage.getItem(`trivia:token:${code}`);
  } catch (err) {
    console.warn('Cannot read localStorage:', err);
    return null;
  }
}

function writeToken(code, token) {
  try {
    localStorage.setItem(`trivia:token:${code}`, token);
  } catch (err) {
    console.warn('Cannot write localStorage; a refresh will not rejoin:', err);
  }
}

function removeToken(code) {
  try {
    localStorage.removeItem(`trivia:token:${code}`);
  } catch (err) {
    console.warn('Cannot write localStorage:', err);
  }
}

// ---- Start -------------------------------------------------------------------

$('home-form').addEventListener('submit', onHomeSubmit);
optionButtons.forEach((button, i) => button.addEventListener('click', () => answer(i)));
$('start-btn').addEventListener('click', () => sendAction({ type: 'start' }));
$('again-btn').addEventListener('click', () => sendAction({ type: 'playAgain' }));
$('copy-btn').addEventListener('click', copyLink);
$('reload-btn').addEventListener('click', () => location.reload());

$('code').value = roomCode;
render(state);
connect();
setInterval(tick, 250);
setTimeout(() => {
  if (!everConnected) setNotice(NOTICE_STARTING);
}, SLOW_START_MS);
