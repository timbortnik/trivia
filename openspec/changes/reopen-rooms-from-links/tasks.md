# Tasks

## 1. Server: reopen rooms on join

- [x] 1.1 In `server/game.ts`, move room setup into an internal `openRoom(lobby, code, name, now)`, used by `createRoom` (with `newCode`) and by `joinRoom` (D1). When no room matches a valid code, `joinRoom` opens one, after checking the nickname and then the room limit (D3). Codes that aren't exactly 4 letters from `CODE_LETTERS` get `room_not_found`, with a message saying what a room code looks like (D2). In `test/rooms.test.ts`, replace "unknown code is refused with room_not_found" with tests for the spec scenarios:
  - **Unused code opens the room:** `abcd` opens `ABCD`, and the visitor is host in the lobby.
  - **Link to a room that was deleted:** a room left empty for 10 minutes is deleted by `tick`. Joining its code opens a new room with the joiner as host, and a second visitor then joins that room.
  - **Invalid code:** `ABC`, `ABCO`, `AB1D`, `ABCDE` and an empty code each get `room_not_found`, the message mentions 4 letters, and no room is created.
  - **Room limit reached when opening by code:** an unused code at 100 rooms gets `server_full`, and no room is created.

  Also test that a blank nickname with an unused code gets `nickname_invalid` and creates no room. Verify that `npm test` passes.
- [x] 1.2 In `test/net.test.ts`, change the refused-requests test so its `room_not_found` case uses an invalid code. Add a network test: a `join` with an unused code over a real WebSocket gets `joined` with that code, and then a `state` where `you` is host in the lobby. Verify that `npm test` passes.

## 2. Client, browser test and docs

- [x] 2.1 In `client/app.ts`, when a rejoin gets `room_not_found`, forget the token but keep the code in the form and `?room=CODE` in the URL. Show "Room CODE closed while it was empty. Enter a nickname and press Join to open it again." and focus the nickname box (D4). In `test/browser/game.browser.ts`:
  - **Change the server-restart step:** after the restart, the home screen shows that message with the code still filled in and still in the URL. When Bob presses Join, he becomes host of a room with the same code.
  - **Add a step:** a fresh page opens a link to an unused code and joins as host, and a second page that opens the same link joins that room.

  Verify that `npm run test:browser` passes three times in a row.
- [x] 2.2 In the README, say that a room code or link keeps working: if its room has closed, the first person to join reopens it as host, and a code that isn't 4 letters (without I or O) is refused. Verify that the text matches the behavior in 1.1 and 2.1.

## 3. Ship

- [x] 3.1 Run `npm run typecheck && npm test && npm run test:browser` locally, then push to `main` when nobody is playing. That restarts the Render server and redeploys Pages. Verify:
  - CI passes.
  - The Render deployment for the commit reaches success, and `/healthz` returns `ok`.
  - The Pages deploy succeeds.
  - On the live server, a `join` with a random unused code gets `joined`, with a `state` showing the joiner as host.

  Note on 3.1 (2026-11-29): locally, the type check passes, 143 of 143 unit tests and 10 of 10 browser tests pass. `main` was fast-forwarded to 46b7b58 and pushed. CI passed, the Pages deploy succeeded, Render deployment 8142569313 reached success, and `/healthz` returns ok. On the live server, `join` with the unused code `txmx` got `joined` for room TXMX, with a lobby `state` where the joiner is host and the only player. `join` with `AB1D` got `room_not_found`: "Room AB1D does not exist. Room codes are 4 letters, without I or O." The live page serves the new "closed while it was empty" message.

## 4. Allow I and O in joined codes

- [x] 4.1 In `server/game.ts`, check joined codes against exactly 4 letters A–Z, while `newCode` keeps `CODE_LETTERS` (D2). The invalid-code message becomes "Room X does not exist. Room codes are 4 letters." In `test/rooms.test.ts`:
  - Drop `ABCO` and `ABCI` from the invalid-code list, and match the new message.
  - Add the spec scenario "Chosen word with I or O": `core` opens `CORE` with the visitor as host.
  - Keep a test that generated codes contain no I or O.

  Update the README sentence about room codes. Verify that `npm run typecheck`, `npm test` and `npm run test:browser` pass.
- [x] 4.2 Push to `main` when nobody is playing, which restarts the Render server. Verify:
  - CI passes.
  - The Render deployment reaches success, and `/healthz` returns `ok`.
  - On the live server, `join` with `CORE` opens room CORE (or joins it if it exists) with a `state`, and `join` with `AB1D` gets `room_not_found` with the new message.

  Note on 4.1–4.2 (2026-11-29): locally, the type check passes, 144 of 144 unit tests pass, and the browser test passed 10 of 10 twice. 5a07dde was pushed to `main`. CI passed, Render deployment 8142669745 reached success, and `/healthz` returns `ok`. On the live server, `join` with `core` got `joined` for room CORE, in the lobby with the joiner as host. `join` with `AB1D` got `room_not_found`: "Room AB1D does not exist. Room codes are 4 letters."

## Workflow follow-up

- Archive `add-multiplayer-trivia` first, after its smoke test with colleagues. This change's `game-rooms` delta needs that spec to exist.
- Then archive this change.
