# Tasks

## 1. Scaffolding

- [x] 1.1 Initialise git with a `.gitignore` (`node_modules/`), a `package.json` (`private`, `"type": "module"`, `engines.node >=22`, scripts `start` = `node server/index.js` and `test` = `node --test`) and a `.node-version` containing `24`. Verify with `npm install`: it succeeds and creates `package-lock.json`.
- [x] 1.2 Add `ws` as the only dependency. Verify `npm ls --all` lists `ws` and nothing else.
- [x] 1.3 Create `server/config.js` exporting the limits from design D11, plus a way for tests to override them. Verify that importing it with `node -e` prints the expected values.

## 2. Question bank

- [x] 2.1 Implement loading and validation in `server/questions.js`, with errors that name each bad entry by position (question-bank spec). Verify `node --test test/questions.test.js` covers: missing file, invalid JSON, fewer than 10 questions, wrong option count, duplicate or empty options, invalid correct option, empty text.
- [x] 2.2 Implement drawing: 10 distinct questions, avoiding the room's previous game when possible, options shuffled with the correct index remapped, randomness injectable for tests. Verify the drawing tests pass, including the "no repeats within a game" and "play again" scenarios.
- [x] 2.3 Write `data/questions.json` with at least 50 English general-knowledge questions. Verify with a test that loads the real file and checks that it is valid and has at least 50 entries.

## 3. Game core (pure functions, fake clock)

- [x] 3.1 Implement rooms in `server/game.js`: create (4-letter code, no I/O, cap of 100), join by code (case-insensitive), nickname rules, cap of 20 players, secret token plus a separate public id, rejoin by token. Verify `test/rooms.test.js` covers every game-rooms scenario except handover and cleanup.
- [x] 3.2 Implement the phase machine: host-only start, 20 s deadline as an absolute time, early close counting connected players only, one answer per question checked against `questionIndex`, rejection of late or invalid answers, 8 s reveal, final, `playAgain` resetting scores. Timers are returned as effects. Verify `test/game-flow.test.js` covers every game-flow scenario.
- [x] 3.3 Implement scoring: 500 + floor(500 × remaining fraction), timed only by the server, standings ordered by score, then correct-answer time, then nickname. Verify `test/scoring.test.js` covers every scoring scenario (1000, 750, ≥500, 0, tie-break, early close).
- [x] 3.4 Implement connected/disconnected flags, host handover after 15 s and room deletion after 10 idle minutes. Verify the host-handover and room-cleanup scenarios pass in `test/rooms.test.js`.
- [x] 3.5 Implement the per-player snapshot builder (design D5). Verify `test/snapshot.test.js`: no correct option or choices during a question, both present during the reveal, the `you` part shows only the player's own choice, no token anywhere, and `version` increases on every change.

## 4. Server networking

- [x] 4.1 Implement the server's HTTP routes from design D8 with `node:http`: `/healthz` returns `200 ok`, everything except the `/ws` upgrade returns 404. Verify `test/http.test.js` checks with `fetch` against a server on a random port that `/healthz` returns `ok` and that `/`, `/index.html` and `/../package.json` return 404.
- [x] 4.2 Implement the WebSocket layer on `/ws`: `maxPayload` of 4 KB, checks for JSON, message type and required fields, `error` replies, connection-to-player mapping, `replaced` when a token reconnects, one `setTimeout` per room driven by the core's timer effects, snapshot broadcast after every change. Verify `test/net.test.js` covers the invalid-message, one-live-connection and snapshot-on-join scenarios.
- [x] 4.3 Implement the heartbeat: ping every `HEARTBEAT_MS`, close connections that miss a pong, mark the player disconnected. Verify with a test that uses a shortened interval and a client that stops answering pings.
- [x] 4.4 Create the entry point `server/index.js`: read `PORT` (default 3000), load questions (exit non-zero with the validation errors if invalid), start HTTP and WebSocket. Verify that `npm start` followed by `curl localhost:3000/healthz` returns `ok`, and that a broken question file makes `npm start` exit with the error.

## 5. Browser client

- [x] 5.1 Build `public/index.html` and `public/style.css` with screens for home (create or join), lobby, question, reveal and final, readable at 400 px width. Add an `npm run client` script that serves `public/` on port 8080 with `python3 -m http.server` (design D15). Verify by running `npm run client` and opening each screen at `http://localhost:8080` at phone width.
- [x] 5.2 Build `public/app.js`:
  - pick the server address as in design D15 (`ws://localhost:3000/ws` on localhost, otherwise `wss://trivia-server.bortnik.org/ws`);
  - if the first connection fails, show the "game server is starting, may take up to a minute" notice, keep the form usable, and send the queued create or join request once connected;
  - connect, then create, join or rejoin, storing the token in `localStorage` per room;
  - ignore older snapshot versions;
  - render one screen per phase;
  - countdown adjusted by the server clock offset;
  - reconnect with delays of 1, 2, 4… up to 10 s, with a visible notice;
  - handle `replaced` and "room no longer exists".

  Verify manually with two browser windows:
  - open the page before starting the server, see the wake-up notice, fill in the form, start the server, and see the request go through;
  - play a full game;
  - refresh mid-question and see your choice kept;
  - stop the server and see the reconnecting notice;
  - open a second tab and see the first one say the game is open elsewhere.
- [x] 5.3 Add join by link: `?room=ABCD` pre-fills the code, and the lobby has a "copy link" button that builds the link from the page's own origin and path. Verify that opening a copied link in a fresh browser profile asks only for a nickname.

## 6. Integration and docs

- [x] 6.1 Write an end-to-end test (`test/e2e.test.js`): start the server on a random port with short timings, connect two players with Node's built-in `WebSocket`, play a 2-question game. Assert the phase order, the scores and that answers stay secret during questions. Verify `npm test` passes in full.
- [x] 6.2 Write `README.md` covering: running locally (`npm start` plus `npm run client`), running tests, the question file format, both deploys (Pages and Render) with their DNS records, and the cold-start tip (open the link a minute early). Verify every command in it runs as written from a fresh clone.

## 7. Deployment

- [x] 7.1 Add `render.yaml`: web service, Node runtime, free plan, build `npm ci --include=dev && npm run build:server && npm prune --omit=dev`, start `node dist/server/index.js`, `healthCheckPath: /healthz`, auto-deploy on, and the build filter from `add-ci-and-typescript` D6. Verify Render accepts the Blueprint (task 7.5), and that a later push changing only `client/` doesn't trigger a Render deploy.
- [x] 7.2 Add `.github/workflows/pages.yml`: on pushes to `main` touching `client/**` or `shared/**` (plus manual runs), build the client and publish `dist/client/` with GitHub's official Pages actions (`add-ci-and-typescript` D7). Verify after the push in task 7.4 that the workflow run succeeds and the page loads.
- [x] 7.3 Add `.github/dependabot.yml` with weekly updates for `npm` and `github-actions`. Verify GitHub lists Dependabot as enabled for the repository after the push.
- [x] 7.4 (You, in GitHub and DNS)
  - Add the `timbortnik` account to `gh` (`gh auth login`), and make sure git can push as that account.
  - Create the public repo `timbortnik/trivia` and push.
  - In the Pages settings, set the source to GitHub Actions and the custom domain to `trivia.bortnik.org`.
  - Add DNS `CNAME trivia → timbortnik.github.io`, then turn on Enforce HTTPS once it's offered.

  Verify that `https://trivia.bortnik.org` loads the page and shows the wake-up notice while the server isn't deployed yet.
- [x] 7.5 (You, in Render and DNS) Create the service from the Blueprint, add the custom domain `trivia-server.bortnik.org` and the DNS CNAME Render shows, and wait for TLS. Verify that `https://trivia-server.bortnik.org/healthz` returns `ok`, and that the build log shows a Node 24.x version (checks design D13).
- [x] 7.6 Smoke test across networks:
  - One player on home Wi-Fi and one on mobile data play a full game at `https://trivia.bortnik.org`. Toggle Wi-Fi mid-question.
  - Repeat once after the server has been idle for more than 15 minutes.

  Verify that the game continues, the reconnected player keeps their score, the cold start shows the wake-up notice and then works, and nobody needs any network setup.

  Played on 2026-11-29 by the user and a partner. The user reported that everything worked.
  - Covered: Wi-Fi was switched off and on during a question, and the player came back with their score. A game after the server had been idle for more than 15 minutes showed the wake-up notice and then worked.
  - Not covered: a player on mobile data. The user chose to tick the task without that leg.

## Workflow follow-up

- Archive the change with `/opsx:archive` once the deployment smoke test (7.6) passes.
