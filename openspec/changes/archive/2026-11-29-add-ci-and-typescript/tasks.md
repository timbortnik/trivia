# Tasks

## 1. Tooling

- [x] 1.1 Add the dev dependencies `typescript` ^7.0.2, `@types/node` ^24 and `@types/ws` ^8.18.2 (design D5). Verify that `npx tsc --version` prints 7.0.x and that `npm ls --omit=dev --all` still lists only `ws`.
- [x] 1.2 Add `tsconfig.json` and `client/tsconfig.json` (D2) and the npm scripts (D4). Add `dist/` and `test-results/` to `.gitignore`, and update the constraints in `openspec/config.yaml` (D11). Verify that `npm run typecheck` exits 0.

## 2. Shared contract

- [x] 2.1 Write `shared/protocol.ts` with the D17 types (D3), plus `test/protocol.types.ts`, a compile-only file whose `// @ts-expect-error` lines use wrong shapes: a missing `version`, an unknown `phase`, an unknown error code, an `answer` without `option`. Verify that `npm run typecheck` passes, and fails if any one of those `@ts-expect-error` lines is removed.

## 3. Server port (tests ported with each module)

- [x] 3.1 Port `server/config.js` and `server/questions.js` to `.ts` with `git mv`, and port `test/questions.test.js` and `test/helpers.js`. Use the compiled-location path to `data/questions.json` (D1). Verify that `npm test` passes the ported question tests, including the real-file test.
- [x] 3.2 Port `server/game.js` to `.ts`, with `snapshot()` returning `StateMessage`, and port the rooms, game-flow, scoring and snapshot tests. Verify that `npm test` passes them all.
- [x] 3.3 Port `server/net.js` and `server/index.js` to `.ts`, with `parseMessage()` returning `ClientMessage` (D10), and port `test/ws-client.js` and the HTTP, network and end-to-end tests. Remove every remaining `.js` file under `server/` and `test/`. Verify:
  - `npm test` reports **113 passing, 0 failing**. The "115" from before counted `helpers.js` and `ws-client.js` as test files; every test file has the same number of tests as before;
  - `npm run build && npm start` then `curl localhost:3000/healthz` returns `ok`;
  - `QUESTIONS_FILE=<broken file> npm start` exits 1 and lists the problems.

## 4. Client port

- [x] 4.1 Move `public/index.html` and `public/style.css` to `client/` with `git mv`, and port `public/app.js` to `client/app.ts`. Type incoming frames as `ServerMessage` and outgoing ones as `ClientMessage`, with only `import type` from `shared/`. Remove `public/`. Verify that `npm run build:client` leaves exactly `index.html`, `style.css` and `app.js` in `dist/client/`, that `dist/client/app.js` has no import statements, and that `npm run client` serves all three (curl returns 200).

## 5. Browser test

- [x] 5.1 Write `test/browser/game.browser.ts` as in D9. Verify that `npm run test:browser` passes locally and covers every listed scenario.
- [x] 5.2 Make the browser test fail clearly and leave evidence. Verify:
  - with `CHROME_PATH=/nonexistent` it fails saying Chrome wasn't found;
  - with `npm start` holding port 3000 it fails saying the port is in use;
  - after temporarily changing one expected text, it fails and saves screenshots in `test-results/`. Revert the change afterwards.

## 6. Deployment, CI and docs

- [x] 6.1 Update `render.yaml` as in D6. Verify by acting out the Render build in a fresh clone (`npm ci --include=dev && npm run build:server && npm prune --omit=dev`): `npm ls --all` then lists only `ws`, and `node dist/server/index.js` answers `ok` on `/healthz`.
- [x] 6.2 Rewrite `.github/workflows/pages.yml` as in D7. Verify that the YAML parses and that the steps match D7. The deploy itself is checked in 7.1.
- [x] 6.3 Add `.github/workflows/ci.yml` as in D8. Verify that the YAML parses and that the steps match D8. The first real run is checked in 7.1.
- [x] 6.4 Update `README.md`: layout, build-before-start, the scripts, the browser test with `CHROME_PATH`, and CI. Verify every command in it runs as written from a fresh clone.
- [x] 6.5 Bring `add-multiplayer-trivia` into line. In its `design.md`, note that the "no build step" goal and D12, D15 and D16 are replaced by this change. Update its tasks 7.1 and 7.2 to the new build and start commands. Verify with `openspec validate add-multiplayer-trivia --strict` and a search of that change for `node server/index.js` and `npm ci --omit=dev`, which should find nothing in the design or in open tasks. Finished tasks keep their original wording as a record of what was done; only finished task 1.1 still mentions them.

## 7. Integration

- [x] 7.1 Push to `main`. Verify that the CI run on GitHub passes every step (typecheck, tests, browser test) and that the log shows Chrome was found. Once Pages is enabled (`add-multiplayer-trivia` task 7.4), verify that the Pages workflow deploys `dist/client` and that Dependabot PRs #1–#4 are closed (by Dependabot, or by hand if it doesn't).

## Workflow follow-up

- Archive this change with `/opsx:archive` after 7.1 passes, then carry on with `add-multiplayer-trivia` tasks 7.4–7.6.
