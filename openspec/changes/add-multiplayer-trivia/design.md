# Design

## Context

> **Update 2026-11-28:** the change `add-ci-and-typescript` converted the code to TypeScript compiled with `tsc`. File names below ending in `.js` are now `.ts`, and `public/` is now `client/`, built into `dist/client/`. That change's design (D1–D9) replaces the "no build step" goal and the build, path and deploy details of D8, D12, D15 and D16. Behaviour and the wire contract (D17) are unchanged.

This is a new, empty repository. Motivation and scope are in `proposal.md`; required behaviour is in `specs/`. The hosting and dependency constraints are in `openspec/config.yaml`. The ones that shape this design:

- **Two hosts**: the static client is on GitHub Pages (`trivia.bortnik.org`), and the game server is on Render (`trivia-server.bortnik.org`).
- **Render Free**: one instance, which can restart at any time, an ephemeral filesystem, and about 1 minute to wake after 15 minutes idle.
- **Network**: players are behind NATs and firewalls; HTTP proxies are out of scope.
- **Dependencies**: Node standard library plus `ws` only, to keep CVE patching close to zero.

## Goals / Non-Goals

**Goals:**
- One Node process holds all rooms in memory and is the only authority on game state.
- Game rules are plain functions that take the current time as a parameter, so they can be tested with no network and no real timers.
- ~~No build step: the files in the repository are exactly what runs, on the server and in the browser.~~ Replaced by `add-ci-and-typescript` (TypeScript, built with `tsc`).

**Non-Goals:**
- Running more than one instance, or sharing state between instances.
- Persisting anything: rooms, scores and questions-in-play live only in memory.
- Rate-limiting individual IP addresses (the global caps in the specs bound the damage).

## Decisions

### D1. Hosting: GitHub Pages for the client, Render Free for the game server
**Game server on Render Free, Node runtime environment.**
- Render can't bill you without a card on file. Over the limit, free services are suspended, not charged.
- A single service can't use up its 750 h/month, because a month has at most 744 h.
- Custom domains and TLS are included.
- Using Render's Node runtime instead of Docker means there is no base image for us to patch.

**Client on GitHub Pages.** Render sleeps after 15 idle minutes, and games are occasional, so nearly every session starts with a cold start. A page served by Render would leave players looking at Render's generic loading screen for about a minute. From Pages, the page loads at once and shows our own wake-up message (realtime-sync spec) while players type their nicknames.
- The repo `timbortnik/trivia` must be public, because GitHub Free only offers Pages for public repos. `bortnik.org` already points `lines` at `timbortnik.github.io`.
- Alternative: Render serves both page and WebSocket, giving one deploy and one domain. Rejected because of the cold-start experience.

Alternatives to Render, checked on 2026-11-28:
- **Cloudflare Workers + Durable Objects**: technically the closest match (no cold starts, state survives restarts). Rejected because it has a daily quota to keep in mind.
- **Fly.io, Northflank**: need a card on file.
- **Railway Free**: no custom domains.
- **Koyeb**: no free compute any more.
- **Cloud Run**: needs a billing account (from memory; its pricing page didn't load).

### D2. Transport: plain WebSocket with `ws`, not Socket.IO
Socket.IO's main extra is falling back to long-polling behind proxies, and proxies are out of scope. `ws` 8.23.1 has zero dependencies (checked on npm 2026-11-28); Socket.IO 4.8.4 has 6 direct ones.

`ws` provides what we need:
- ping frames for the heartbeat (browsers answer them automatically);
- a `maxPayload` limit that enforces the 4 KB message cap.

Client reconnection is about 15 lines of our own code.

### D3. Server-authoritative state machine as a pure core
`server/game.js` holds the rules: `(room, event, now) → room + effects`. Events are things like join, answer, start and timer fired. Effects are things like "schedule a timer at T" and "broadcast". It never touches sockets or real timers.

`server/net.js` is the thin layer that connects sockets and `setTimeout` to the core.

Alternative rejected: putting the logic inside socket handlers. That's hard to test, and timing bugs would only show up live.

### D4. One timer per room, deadlines as absolute times
Each room has at most one pending `setTimeout`, for the current phase's deadline (question close, reveal end, host handover or idle cleanup). Every phase change clears it and sets a new one.

Deadlines are stored and sent as absolute epoch milliseconds from `Date.now()`, never as durations. That makes late answers easy to detect and countdowns consistent for every player.

### D5. Snapshot = shared room view + a per-player `you` part
Each change increments the room's `version`. The server then builds one snapshot per connected player: the shared room view plus a `you` section holding that player's id, host flag and their own answer to the open question. The `you` section means a player who refreshes mid-question still sees what they picked, while other players' choices stay hidden as the spec requires.

A snapshot for 20 players is well under 4 KB, so the server always sends the full state, never just the changes. The exact shape is binding and is in D17.

### D6. Messages
| Client → server | Server → client |
|---|---|
| `create {nickname}` | `joined {code, playerId, token}` |
| `join {code, nickname}` | `state {…snapshot}` |
| `rejoin {code, token}` | `error {code, message}` |
| `start` | `replaced` (the connection was taken over by another tab) |
| `answer {questionIndex, option}` | |
| `playAgain` | |

- `answer` includes `questionIndex`, so an answer sent just as the question changes can't be counted against the next question.
- Each connection belongs to at most one room.
- Exact fields and error codes are binding and are in D17.

### D7. Identity: random token in the message, not a cookie
- The token is `crypto.randomUUID()`. The client stores it in `localStorage` under the room code.
- Players also get a separate short public id; that is the only id other players ever see.
- The token travels inside the `rejoin` message, never in a cookie. The browser therefore never attaches a credential automatically, which rules out cross-site WebSocket hijacking without needing to check the `Origin` header.

### D8. HTTP surface
**Game server** (`node:http`) on `trivia-server.bortnik.org`:

| Path | Serves |
|---|---|
| `/healthz` | `200 ok`, for Render's health check |
| `/ws` | The WebSocket upgrade |

Any other path returns 404. The server serves no files, so there is no path-traversal risk.

**Client** on GitHub Pages at `trivia.bortnik.org`: `public/index.html`, `public/app.js` and `public/style.css`, served as they are.
- Room links are `https://trivia.bortnik.org/?room=ABCD`. Pages only serves files that exist, so a path-style link like `/r/ABCD` would return 404.
- The client reads the `room` query parameter.

### D9. Reveal and scoreboard are one phase
The earlier sketch had separate `reveal` and `scoreboard` phases. Merging them into one 8-second `reveal` (correct answer, picks, points gained and standings) means one fewer phase, timer and screen. Nothing in the specs needs them apart.

### D10. Automatic pacing; the host only starts games
Phases advance on server timers, and the host's only controls are `start` and `playAgain`. So a host disconnecting mid-game can't stall it; host handover only matters in the lobby and at the final screen.

### D11. Limits in one module
`server/config.js` exports every limit, so they can be found and tuned in one place:

| Constant | Value |
|---|---|
| `MAX_ROOMS` | 100 |
| `MAX_PLAYERS` | 20 |
| `QUESTIONS_PER_GAME` | 10 |
| `QUESTION_MS` | 20 000 |
| `REVEAL_MS` | 8 000 |
| `HEARTBEAT_MS` | 25 000 |
| `HOST_GRACE_MS` | 15 000 |
| `ROOM_IDLE_MS` | 600 000 |
| `MAX_MESSAGE_BYTES` | 4 096 |

### D12. Tests with `node:test`, no dev dependencies
*Updated by `add-ci-and-typescript` D4 and D9: tests are TypeScript, compiled first; `typescript` and `@types/*` are dev dependencies; a headless-Chrome browser test runs as `npm run test:browser`.*

- **Unit tests** cover `game.js` and question-file validation with a fake clock.
- **One end-to-end test** starts the server on a random port and plays a short game using Node's built-in `WebSocket` client (available since Node 22).
- `npm test` runs `node --test`.

### D13. Node version: 24 LTS
Node 22 reaches end of life in April 2027, so the service runs on Node 24 LTS. `.node-version` pins only the major version (`24`). The code uses nothing newer than Node 22, so local development on 22 still works.

Render's Node docs (checked 2026-11-28) show Node 24 is supported; it is Render's own default (24.22.1). `.node-version` takes precedence over `engines` in `package.json`. The docs don't say how a bare `24` resolves. Render resolves version ranges with `node-version-alias`, so it probably means the newest 24.x. Confirm in the first deploy's build log (task 7.5).

*Update 2026-11-29: the service moves to Node 26.*
- **Why:** per the official Node release schedule, Node 24 entered maintenance on 2026-10-20. Node 26 has been Active LTS since 2026-10-28 and is supported until 2029-04-30, against 2028-04-30 for 24.
- **What changes:**
  - `.node-version` is `26`.
  - `@types/node` is ^26, so the types match production.
  - `engines.node` is `>=22 <27`. The code still uses nothing newer than Node 22, so local development on 22 keeps working, and Render's docs advise an upper bound.
- **Confirmation:** the first deploy's build log is the place to confirm Render resolves `26`. The first deploy on 24 resolved to 24.22.3.

### D14. Patching workflow
- GitHub Dependabot opens pull requests for `ws` and for the GitHub Actions used by the Pages workflow.
- Render auto-deploys on pushes to `main` that touch server files (D16). If D13's major-only pin works as expected, each deploy also picks up the newest Node 24 patch.
- So patching means merging a Dependabot pull request.

### D15. How the client finds the server
*Updated by `add-ci-and-typescript` D1 and D4: the client source is `client/app.ts`, and `npm run client` builds it and serves `dist/client/`. The server addresses are unchanged.*

- `public/app.js` holds the server address as a constant: `ws://localhost:3000/ws` when the page itself is opened from `localhost` or `127.0.0.1`, and `wss://trivia-server.bortnik.org/ws` otherwise.
- WebSockets aren't subject to CORS, so no server headers are needed.
- For local development, `npm run client` serves `public/` on port 8080 with `python3 -m http.server`. That is a tool on the developer's machine, not a dependency of the app.

Alternative rejected: having the Node server also serve `public/` in development. That's a development-only branch in server code, and it would bring back the path-traversal concern.

### D16. Two deploys
*Updated by `add-ci-and-typescript` D6 and D7: Render and the Pages workflow each build their part first; Pages publishes `dist/client/`.*

- **Pages**: `.github/workflows/pages.yml` publishes `public/` with GitHub's official Pages actions on pushes to `main` that touch `public/**`. The custom domain is set in the repository's Pages settings.
- **Render**: auto-deploys from `render.yaml`, with a build filter limited to the server's files (`server/**`, `data/**`, `package*.json`, `.node-version`, `render.yaml`). A push that only changes the page then doesn't restart the server and end games in progress.

Render's Blueprint docs (checked 2026-11-28) define `buildFilter.paths` with no plan restriction stated, and `autoDeployTrigger: commit` replaces the deprecated `autoDeploy`. Whether the filter actually skips page-only pushes on the free plan is confirmed in task 7.1. Without it, every push redeploys the server, which is harmless except for interrupting live games.

### D17. Wire contract (binding)
The client and server are built separately, so this contract is fixed: a change to it means changing both sides. All messages are JSON text frames with a `type` field.

**Client → server**

| Message | Fields |
|---|---|
| `create` | `nickname` |
| `join` | `code`, `nickname` |
| `rejoin` | `code`, `token` |
| `start` | none |
| `answer` | `questionIndex` (int), `option` (int 0–3) |
| `playAgain` | none |

**Server → client**
- `joined {code, playerId, token}`: sent after a successful create, join or rejoin. It is always followed by a `state` message.
- `state`: the snapshot, fields below.
- `error {code, message}`: `message` is readable text for players. `code` is one of: `bad_message`, `server_full`, `room_not_found`, `room_full`, `nickname_invalid`, `nickname_taken`, `not_in_room`, `already_in_room`, `not_host`, `wrong_phase`, `answer_rejected`.
- `replaced`: another tab took over this player. The server then closes the connection with code 4001, and the client does not reconnect automatically.

A second answer to the same question is ignored silently, as the game-flow spec requires. A message over `MAX_MESSAGE_BYTES` closes the connection with code 1009, which is how `ws` enforces `maxPayload`.

**`state` fields**

| Field | Type | Meaning |
|---|---|---|
| `version` | int | Room version; increases on every change |
| `serverNow` | int | Server time in epoch ms when the snapshot was built |
| `code` | string | Room code |
| `phase` | string | `lobby`, `question`, `reveal` or `final` |
| `questionIndex` | int or null | 0-based; null in `lobby` and `final` |
| `questionCount` | int | Number of questions in this game |
| `deadline` | int or null | Epoch ms when the current phase ends; null in `lobby` and `final` |
| `question` | object or null | `{text, options: string[4], category: string or null}`; present in `question` and `reveal` |
| `reveal` | object or null | `{correct: 0–3, choices: {playerId: option}, gained: {playerId: points}}`; present only in `reveal` |
| `players` | array | `{id, nickname, connected, score, answered, isHost}`, in standings order (scoring spec) |
| `you` | object | `{id, isHost, choice: 0–3 or null}` |

- In `reveal`, `choices` lists only players who answered, while `gained` has an entry for every player, with 0 for a wrong or missing answer.
- `answered` is true only in `question` and `reveal`, for players who answered the current question.
- `you.choice` is the player's own answer to the current question, and null in `lobby` and `final`.

**Client storage:** the token is kept in `localStorage` under the key `trivia:token:<CODE>`.

### D18. Question file and question module (binding)
`data/questions.json` is an array of `{text, options: [4 distinct non-empty strings], correct: 0–3, category?: string}`. Here `correct` indexes `options` in the order they are written in the file.

`server/questions.js` exports:
- `loadQuestions(path) → Question[]`. Throws `QuestionFileError` whose `problems` is a list of readable strings, one per invalid entry, each naming the entry's 1-based position. Its `message` joins them.
- `drawQuestions(bank, {count, exclude, random = Math.random}) → [{id, text, options, correct, category}]`:
  - `id` is the question's index in `bank`, and `exclude` is a `Set` of ids from the room's previous game.
  - It uses non-excluded questions first, and only takes excluded ones if there aren't enough others.
  - Options are shuffled, `correct` is remapped to match, and `category` is null when absent.
  - It throws if `count` is larger than the bank.

## Risks / Trade-offs

- **[Render restarts the service mid-game; the game is lost]** → Accepted for v1. Clients get "room no longer exists" and offer to create a new room (game-rooms spec).
- **[About 1 minute cold start for the first visitor]** → The page loads from Pages and shows its own wake-up message while it retries (D1). The README tells hosts to open the link a minute early.
- **[Render's response to a WebSocket connection during wake-up is unknown]** → It's unverified whether the connection waits or fails. The client's retry loop handles either.
- **[Other websites could connect to the game server]** → No cookies are involved (D7), so they can't act as another player. The room and player caps limit the cost. If it's ever abused, accept connections only from known page origins.
- **[Client and server deploy separately and could disagree on the protocol]** → Deploy the server first, and keep protocol changes backward compatible for one deploy. The client shows an `error` for anything it doesn't understand.
- **[Anyone can create rooms or flood messages]** → Caps of 100 rooms, 20 players and 4 KB per message bound memory use. Render may suspend the service for abnormal outbound traffic, which is accepted for a free hobby service.
- **[Speed bonus favours players with lower latency]** → A 200 ms latency difference is worth at most 5 points (500 × 0.2 s / 20 s). That's negligible, and it can't be removed without trusting client clocks.
- **[Countdown is off by the one-way network delay]** → Typically under 200 ms. Display only; scoring uses server receive time.
- **[Players can look answers up during the 20 s]** → Accepted; it's a game among friends.
- **[Render's free-tier terms change]** → They were checked on 2026-11-28. Nothing in the code depends on Render, so moving to another Node host only changes deployment.

## Migration Plan

1. Create the public repo `timbortnik/trivia`, push, and enable Dependabot.
2. **Pages**: set the source to GitHub Actions, set the custom domain to `trivia.bortnik.org`, add DNS `CNAME trivia → timbortnik.github.io`, and turn on Enforce HTTPS.
3. **Render**: create the service from `render.yaml` (Blueprint), with `healthCheckPath: /healthz`. Add the custom domain `trivia-server.bortnik.org`, then the DNS CNAME Render shows. Wait for the TLS certificate.
4. Smoke test:
   - Play a game with one player on home Wi-Fi and one on mobile data, and toggle Wi-Fi mid-game to test reconnection.
   - Open the page after the server has been idle for more than 15 minutes, to check the wake-up message.
5. Rollback: re-run an earlier Pages workflow run, or redeploy the previous build from the Render dashboard. There is no data to migrate.

## Open Questions

- **Question content.** The starter 50 questions will be written for this change and should be reviewed for accuracy before the first real game. Adding categories or an external source later doesn't change this design.
