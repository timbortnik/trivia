# Design

## Context

Motivation and scope are in `proposal.md`. The current code is plain ES modules: `server/*.js`, `public/{index.html,style.css,app.js}`, and `test/*.js` run by `node --test`. `ws` is the only dependency. Behaviour is fixed by the `add-multiplayer-trivia` specs and its D17 wire contract, which this change must not alter.

Facts checked on 2026-11-28 that shape this design:
- The local Node is 22.22.1, built without TypeScript support (`ERR_NO_TYPESCRIPT`), so `.ts` files must be compiled; they can't run directly.
- Render's default Node is 24.22.1.
- `typescript` 7.0.2, released 2026-07-08, is the native compiler. Its per-platform binaries are optional dependencies, so only the matching one installs.
- GitHub's Ubuntu 24.04 and 26.04 runner images both ship Google Chrome 158.
- Current action majors: checkout v7, setup-node v7, configure-pages v6, upload-pages-artifact v5, deploy-pages v5, upload-artifact v7.
- `node --test` accepts glob patterns on Node 22.

## Goals / Non-Goals

**Goals:**
- One shared type for every wire message, so a mismatch between client and server fails `tsc`.
- A single obvious build: `npm run build` produces everything that runs, and nothing else changes at runtime.
- CI proves every push and pull request type-checks and passes the unit, network, end-to-end and browser tests.

**Non-Goals:**
- Bundling, minifying or linting.
- Running TypeScript directly without compiling.
- Testing on several Node versions in CI. Production runs Node 24 and CI matches it; local development on 22 keeps working because `dist/` is plain JavaScript.

## Decisions

### D1. Layout: top-level `server/`, `client/`, `shared/`, `test/`; output mirrors it in `dist/`
```
server/{config,game,net,questions,index}.ts   → dist/server/*.js
client/app.ts + index.html + style.css        → dist/client/   (what Pages serves)
shared/protocol.ts   (types only)             → dist/shared/protocol.js (empty; never loaded)
test/*.test.ts, helpers.ts, ws-client.ts      → dist/test/
test/browser/game.browser.ts                  → dist/test/browser/
```
`public/` is removed, since its contents now need building. Alternative rejected: a `src/` level, which would make the output paths `dist/src/server/…` for no benefit.

**Paths to data files are relative to the compiled file.** `dist/server/index.js` finds the questions at `../../data/questions.json`, and so do compiled tests in `dist/test/`. The real-file tests (questions, end-to-end) catch a wrong path.

### D2. Two TypeScript projects, both compiled with plain `tsc -p`
- **`tsconfig.json`** at the root: `server/`, `shared/` and `test/`, with `module`/`moduleResolution` `nodenext`, `types: ["node"]`, `rootDir: "."` and `outDir: "dist"`.
- **`client/tsconfig.json`**: `client/` and `../shared/`, with `lib: ["ES2023", "DOM", "DOM.Iterable"]`, no Node types, `rootDir: ".."` and `outDir: "../dist"`. Browser code then can't use Node APIs, and server code can't use the DOM.
- **Shared settings:** `target: "ES2023"`, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `skipLibCheck`.
- An editor uses the nearest `tsconfig.json`, so client files get the DOM settings and everything else gets Node's.

Alternative rejected: project references (`tsc -b`) with a solution `tsconfig`. Referenced projects must be composite, and `shared/` belonging to two composite projects causes problems. Two plain `tsc -p` runs are simpler.

### D3. `shared/protocol.ts` holds types only
It contains `Phase`, `ErrorCode`, `PlayerView`, `StateMessage`, and the `ClientMessage` and `ServerMessage` unions (discriminated by `type`). These are exactly D17.
- With `verbatimModuleSyntax`, both sides must write `import type …`, so the import disappears from the compiled JavaScript.
- The client therefore never loads `dist/shared/` at runtime, and Pages only needs `dist/client/`.
- Runtime constants, such as close code 4001 or the error-code strings, stay as literals on each side, checked against these types.

Alternative rejected: shared runtime constants. Without a bundler the browser would have to load `shared/` as a separate module, and Pages would need to publish it.

### D4. npm scripts
| Script | Command |
|---|---|
| `build:server` | `tsc -p tsconfig.json` |
| `build:client` | `tsc -p client/tsconfig.json && cp client/index.html client/style.css dist/client/` |
| `build` | `rm -rf dist && npm run build:server && npm run build:client` |
| `typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p client/tsconfig.json --noEmit` |
| `start` | `node dist/server/index.js` |
| `pretest` | `npm run build` |
| `test` | `node --test "dist/test/*.test.js"` (the glob excludes `dist/test/browser/`) |
| `test:browser` | `npm run build && node --test dist/test/browser/` |
| `client` | `npm run build:client && python3 -m http.server 8080 --directory dist/client` |

`build` deletes `dist/` first, so a renamed or deleted test can't linger in `dist/` and keep running.

### D5. Dependencies: dev-only
`typescript` ^7.0.2, `@types/node` ^24 (matching Render's Node 24) and `@types/ws` ^8.18.2 are dev dependencies. `ws` stays the only runtime dependency.

If TypeScript 7's native compiler hits a blocker, fall back to `typescript` 6.0.3 (the last JavaScript-based compiler) with the same configs.

### D6. Render: build with dev dependencies, then prune
`render.yaml`:
- `buildCommand: npm ci --include=dev && npm run build:server && npm prune --omit=dev`. `--include=dev` is explicit, because whether Render sets `NODE_ENV=production` during builds is unverified.
- `startCommand: node dist/server/index.js`.
- `buildFilter.paths`: `server/**`, `shared/**`, `data/**`, `package.json`, `package-lock.json`, `tsconfig.json`, `.node-version`, `render.yaml`.

### D7. Pages workflow builds the client
`.github/workflows/pages.yml`:
- **Triggers:** pushes to `main` that touch `client/**`, `shared/**`, `package*.json` or the workflow itself, plus manual runs.
- **Steps:** checkout v7, setup-node v7 (`node-version-file: .node-version`, npm cache), `npm ci`, `npm run build:client`, configure-pages v6, upload-pages-artifact v5 with `dist/client`, deploy-pages v5.

This supersedes Dependabot PRs #1–#4. I expect Dependabot to close them once `main` has the newer versions; that's unverified, and if it doesn't, close them by hand.

*Update 2026-11-29:* the workflow is now two jobs.
- **Why:** deploying straight after uploading, in the same job, failed twice in a row on 2026-11-29 with "No artifacts named github-pages". It's a known lag in GitHub's artifact listing (actions/deploy-pages#451). Re-running doesn't help, because the re-run uploads a second artifact with the same name.
- **The two jobs:**
  - `build`: checkout, setup-node, `npm ci`, `build:client`, configure-pages, upload-pages-artifact.
  - `deploy` (`needs: build`): deploy-pages. If that fails, it waits 60 s and tries once more.
- **Why this works:** the second job starts later, which gives the listing time to catch up, and the retry covers the long tail of the reported lags.

### D8. CI workflow
`.github/workflows/ci.yml`:
- **Triggers:** pushes to `main` and all pull requests.
- **Runner:** `ubuntu-latest`, with `contents: read` permission. A newer run for the same branch cancels the older one.
- **Steps:**
  1. checkout v7
  2. setup-node v7 (`node-version-file: .node-version`, npm cache)
  3. `npm ci`
  4. `npm run typecheck`
  5. `npm test`
  6. `npm run test:browser`
- **On failure:** upload-artifact v7 uploads `test-results/`, which holds the browser test's screenshots and logs.

`ubuntu-latest` is fine as it is, since both candidate images ship Chrome (Context). If a future image drops Chrome, the browser test fails with "Chrome not found", and an install step would be the fix.

### D9. Browser test (`test/browser/game.browser.ts`)
It is the scratch smoke test turned into a `node:test` file, with no new dependencies.
- **Servers:** it starts the real game server in-process, using `createGameServer` with short timings on port 3000, the address D15 hard-codes for `localhost`. Next to it runs a tiny in-process static server for `dist/client`: three files on an allowlist, on a random port.
- **Chrome:** launched headless from `CHROME_PATH` or `google-chrome`, with `--remote-debugging-port=0` and a temporary profile. The test reads the real debugging port from the profile's `DevToolsActivePort` file, so nothing else needs a fixed port. It talks to Chrome over the DevTools protocol using Node's built-in `WebSocket`. If Chrome is missing or port 3000 is taken, the test fails with a message saying so.
- **Scenarios** (same as the smoke test):
  - cold-start notice, then a queued create once the server starts;
  - join by link, duplicate nickname, host-only buttons;
  - a 2-question game with a refresh mid-question and an early close;
  - final, play again, second tab;
  - server restart leading to "room no longer exists".
- **Extra checks:** no page exceptions, and no requests other than the three files and the WebSocket. Chrome's "connection refused" log lines are expected during the cold-start and restart steps and are ignored there.
- **On failure:** it saves a screenshot per player to `test-results/`, which is git-ignored.

### D10. Porting approach: mechanical, behaviour-preserving
- **Order:** files move in dependency order: shared types, config, questions, game, net, index, then the client.
- **Tests:** each module's tests are ported in the same step and must pass before the next module.
- **Logic:** the runtime logic stays as it is. Types are added; the only code changes are those the strict compiler requires, such as narrowing or null checks.
- **Test count:** `npm test` must still report 115 passing tests.
- **Server types:** `parseMessage` returns a typed `ClientMessage`, and `snapshot()` returns `StateMessage`. That is where the server is tied to the shared contract.
- **Client types:** `app.ts` types every incoming frame as `ServerMessage` and every outgoing one as `ClientMessage`.

### D11. Project constraints and git
- `openspec/config.yaml`: "no build step" becomes "TypeScript compiled with `tsc`, no bundler; runtime dependency `ws` only; dev dependencies limited to `typescript` and `@types/*`".
- `.gitignore` adds `dist/` and `test-results/`.

## Risks / Trade-offs

- **[A path is right in source but wrong once compiled]** → D1 rule. The questions and end-to-end tests load the real file from `dist/`.
- **[TypeScript 7's native compiler misbehaves]** → Fall back to 6.0.3 (D5). The configs use only long-standing options.
- **[The browser test is flaky on shared CI runners]** → Wait for conditions with generous timeouts instead of fixed sleeps, and upload screenshots on failure. If it stays flaky, mark the CI step `continue-on-error` while fixing it, not delete it.
- **[Port 3000 is busy locally while `npm start` runs]** → The test fails with a message saying so; stop the dev server first.
- **[Render keeps dev dependencies]** → `npm prune --omit=dev` after the build. Check the build log in task 7.5 of `add-multiplayer-trivia`.
- **[Local developers forget to build]** → `npm test`, `test:browser` and `client` build first. Only `npm start` assumes a build, and the README says so.

## Migration Plan

1. Implement and test locally, then push to `main`. CI runs for the first time and must pass.
2. With Pages enabled (from `add-multiplayer-trivia` task 7.4), run the Pages workflow and check `trivia.bortnik.org` serves the built client.
3. Then create the Render service (`add-multiplayer-trivia` task 7.5) from the updated `render.yaml`.
4. Rollback: revert the commits. The previous JavaScript version is self-contained and deploys with the old configs.
