# Tasks

## 1. Server: away players

- [x] 1.1 Groundwork (D1, D4):
  - Add `PLAYER_AWAY_MS: 60_000` to `DEFAULTS` in `server/config.ts`.
  - Add `disconnectedAt` to `Player`: set by `disconnect`, `null` otherwise.
  - Add the `bringBack` helper, and make `rejoinRoom` use it.

  Verify that `npm run typecheck` and `npm test` pass, with no test changed.
- [x] 1.2 Removal in the lobby (D2): add `removeAwayPlayers`; call it from `tick` (after the host handover check) and at the end of `playAgain`; and add away times to `nextWake` in the lobby. In `test/rooms.test.ts`, test:
  - a non-host player disconnected in the lobby is still there at 59 999 ms and removed at 60 000 ms, and the room version increases;
  - a player who reconnects within 60 s is still there;
  - a host with nobody connected is never removed;
  - a host replaced after 15 s, with Bob connected, is removed at their 60 s mark;
  - nobody is removed during a question or the final results, even after 5 minutes;
  - Play again removes players who have been away for 60 s or more and keeps the rest;
  - in the lobby, `nextWake` returns the earliest away time.

  Verify that `npm test` passes.
- [x] 1.3 Takeover (D3): in `joinRoom`, check for a player with the same nickname before checking that the room isn't full. Refuse with `nickname_taken` if that player is connected or not yet away; take them over through `bringBack` with a new token if they are away. In `test/rooms.test.ts`, test:
  - a takeover keeps the player's id, nickname (in its original capitalisation), score and host role, connects them, and changes the token;
  - the old token's rejoin is refused with `room_not_found`;
  - a takeover works in a room with 20 players, and the room still has 20;
  - the nickname is refused as taken while its player is connected, and while they've been disconnected for under 60 s.

  In `test/net.test.ts`, add a takeover over real connections: Host and Bob join; Bob disconnects; after `PLAYER_AWAY_MS` (shortened in the test's config), a new connection joins as `bob` and gets `joined` with Bob's player id and a different token; a rejoin with Bob's old token is refused. In the README's "Rooms and links" paragraph, add that a player disconnected for a minute leaves the lobby, keeps their place during a game, and can come back by joining with their nickname. Verify that `npm test` passes.

## 2. Client: returning players

- [x] 2.1 Shared storage and the remembered nickname (D6):
  - Replace the three token functions in `client/app.ts` with `readStored`, `writeStored` and `removeStored`, each taking a key.
  - In `onJoined`, save the trimmed nickname of an answered `create` or `join` under `trivia:nickname`.
  - At start-up, fill the nickname field from storage if it's empty.

  Verify:
  - `npm run typecheck` passes.
  - `npm run test:browser` passes, with no test changed.
- [x] 2.2 Join with a saved token, and the new message (D5):
  - Add `enterRoom(msg)` and `rejoinFallback`, and use `enterRoom` from both `onHomeSubmit` and `onOpen`'s queued path.
  - In `onError`, a failed rejoin that has a fallback forgets the token and sends the join. One without a fallback shows "You're no longer in room CODE. Press Join to go back in.", or "Enter a nickname and press Join to go back in." when the field is empty.
  - In `onClose`, a lost rejoin that has a fallback puts the join back in the queue.

  Verify that `npm run typecheck` passes.
- [x] 2.3 Browser test and README (D7). In `test/browser/game.browser.ts`:
  - start the game server with `PLAYER_AWAY_MS: 2000`;
  - add a takeover step: during the final results, Bob's page closes; after the away time, a fresh browser context opens the room link and joins as `bob`; it sees the final results with Bob's score, and Alice sees one Bob, connected;
  - change the second-tab step to open the plain home page, check that "Alice" is prefilled, type the room code and press Join, so Alice is the same player and the first tab is replaced;
  - change the server-restart step to expect "You're no longer in room CODE. … Join to go back in."

  In the README, add the remembered nickname and the Join behaviour to the description of rooms, and add takeover to the list of what the browser test checks. Verify that `npm run test:browser` passes three times in a row, and that `npm test` passes.

## 3. Ship

- [x] 3.1 Ask the user to confirm nobody is playing, then push to `main`. Before pushing, list the changed files against Render's build filter and the Pages workflow's `paths`: both deploys are expected. Verify:
  - CI passes.
  - The commit has a successful `main - trivia-server` deployment and a successful `github-pages` deployment.
  - `https://trivia-server.bortnik.org/healthz` returns 200.
  - In headless Chrome against the live site, creating a room as `Smoke` and then opening the home page again shows `Smoke` in the nickname field.

  Shipped on 2026-11-29 as 137f7a5, after the user confirmed nobody was playing.
  - The changed files included `server/` (Render) and `client/` (Pages), so both deploys were expected.
  - CI run 46253122937 passed, and so did the Pages run.
  - Both deployments succeeded: `main - trivia-server` at 10:36:33 UTC and `github-pages` at 10:36:41 UTC.
  - `/healthz` returned 200.
  - In headless Chrome, the nickname field was empty on a first visit. After creating room DDRS as `Smoke`, the next visit showed `Smoke`.
  - Extra live check over WebSocket: in a lobby, the host saw Bob join, saw him disconnected about 10 s after his connection closed, and saw him removed 70.2 s after the close, which is 60 s after he was marked disconnected.
  - In five more rounds, the host saw Bob join within about 0.5 s each time. Two earlier attempts had failed because of a bug in that first check script, which also matched a stale snapshot when run against a local server.

## Workflow follow-up

- Archive in order: `add-multiplayer-trivia` (after its colleague smoke test), then `reopen-rooms-from-links`, then this change. Its `game-rooms` delta modifies requirements those changes define.
