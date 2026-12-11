# Tasks

## 1. Server

- [x] 1.1 Add `QUESTION_COUNT_CHOICES` and `QUESTION_SECONDS_CHOICES` to `server/config.ts`, and the optional `questionCount` and `questionSeconds` to `StartMessage` in `shared/protocol.ts` (D1, D2).
- [x] 1.2 In `server/game.ts`, change `startGame` to check and apply the choices, with defaults from the config (D2, D3). Add `Room.questionMs` and use it in `openQuestion` and `closeQuestion` (D4). `Draw` takes `count` (D5). Pass the fields through in `server/net.ts`, and cap the count at the bank size in `server/index.ts`.
- [x] 1.3 Tests:
  - `test/game-flow.test.ts`: a chosen count and time, values outside the choices, omitted fields, and different choices in a later game.
  - `test/scoring.test.ts`: halfway through a 60-second question scores 750.
  - `test/net.test.ts`: a refused `start`, then an accepted one, over a real WebSocket.

  Pass `count` through in the test draws (`test/helpers.ts`, `test/ws-client.ts`, `test/e2e.test.ts`). Verify that `npm run typecheck` and `npm test` pass.

## 2. Client, browser test and docs

- [x] 2.1 Add the two selects to the lobby, shown only to the host, and send their values with `start`. In `test/browser/game.browser.ts`:
  - Check that only the host sees the selects, with 10 and 20 preselected.
  - Choose 5 questions of 10 seconds.
  - Check the countdown and "1 of 5", then play all 5 questions.

  Verify that `npm run test:browser` passes.
- [x] 2.2 Describe the choices in the README.

  Note on 1–2 (2026-12-11): the type check passes. 170 of 170 unit tests passed in six consecutive runs, and 12 of 12 browser tests passed.

## 3. Ship

- [x] 3.1 Open a PR from the fork to `timbortnik/trivia`. Merging to `main` restarts the Render server and redeploys Pages, so merge when nobody is playing. Verify:
  - CI passes.
  - On the live page, the host sees the choices and a 5-question game shows "Question 1 of 5".

  Note on 3.1 (2026-12-11): #9 was merged. CI passed, and the Render and Pages deploys succeeded. The game was then checked by hand on the live page.

## 4. Follow-up from the review of PR #9

- [x] 4.1 In `server/questions.ts`, add `makeDraw(bank)`, the production draw that caps the count at the bank size (D5). Use it in `server/index.ts`, `test/e2e.test.ts` and `test/browser/game.browser.ts`. In `test/questions.test.ts`, test the scenario "Bank smaller than the chosen number of questions".
- [x] 4.2 Add a unit test that reads `client/index.html` and checks that both selects offer exactly `QUESTION_COUNT_CHOICES` and `QUESTION_SECONDS_CHOICES`, with the `DEFAULTS` preselected (D1).
- [x] 4.3 Tidy-ups:
  - The comments in `shared/protocol.ts` point to `server/config.ts` instead of listing the values (D1).
  - The `MESSAGE_FIELDS` comment in `server/net.ts` says that the optional `start` fields are checked in `startGame` (D2).
  - `startGame` uses a type guard instead of `as number` casts.
- [x] 4.4 Verify that `npm run typecheck`, `npm test` and `npm run test:browser` pass.
