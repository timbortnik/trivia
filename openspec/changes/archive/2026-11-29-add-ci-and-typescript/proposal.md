# Proposal

## Why

The client and server are separate programs that must agree on the wire contract (design D17 of `add-multiplayer-trivia`). Today only tests guard that agreement, and those tests run only on one developer's machine: nothing checks Dependabot's pull requests before they are merged, and the browser client has no automated test at all. Moving to TypeScript with one shared protocol type makes contract mismatches compile errors. CI makes every push and pull request prove that it builds and passes the tests, including a real browser run.

## What Changes

- **Everything becomes TypeScript:** server code in `server/`, the browser client in `client/` (replacing `public/`), and a types-only protocol module in `shared/` that both import. The tests in `test/` move to TypeScript too.
- **`tsc` builds two outputs:** `dist/server/` for Node, and `dist/client/` for GitHub Pages (the compiled `app.js` plus the copied `index.html` and `style.css`). This replaces the current "no build step" rule.
- **npm scripts:** `build`, `typecheck`, `start` (runs `dist/`), `test` (builds, then runs the compiled tests), `test:browser` (new), and `client` (serves `dist/client/`).
- **New browser test:** `npm run test:browser` turns the one-off headless-Chrome smoke test into a repeatable test. It plays a real game in Chrome against the real server.
- **Render** installs dev dependencies to build, then removes them, and starts from `dist/`. The build filter follows the new paths.
- **The Pages workflow** builds the client and publishes `dist/client/`, using the current major versions of the GitHub actions. That makes Dependabot pull requests #1–#4 obsolete.
- **New CI workflow** (`.github/workflows/ci.yml`): on every push to `main` and every pull request, it installs, type-checks, and runs `npm test` and `npm run test:browser` on `ubuntu-latest`, which ships Chrome.
- **Project constraints** in `openspec/config.yaml` are updated. A `tsc` build step is now allowed. The dev-only dependencies are `typescript`, `@types/node` and `@types/ws`. The only runtime dependency is still `ws`.

**No game behaviour changes:** the wire protocol, rules, timings and UI all stay the same. The existing 115 tests are ported, not rewritten, and must still pass.

Out of scope: bundlers, linters or formatters, test coverage tooling, and moving `data/questions.json`.

## Capabilities

### New Capabilities
<!-- None. This change is build tooling, types and CI; no spec-level behaviour changes. -->

### Modified Capabilities
<!-- None. `.openspec.yaml` sets `skip_specs: true`. -->

## Impact

- **Code:** every source file becomes `.ts`, and `public/` becomes `client/`. Imports keep explicit `.js` extensions, as Node ES modules require.
- **Dependencies:** dev-only `typescript` 7, `@types/node` 24 and `@types/ws` 8. Nothing new reaches Render (pruned after the build) or Pages (static output only).
- **Deployment:**
  - `render.yaml`: build command, start command and build filter.
  - `.github/workflows/pages.yml`: build job and paths.
  - New `.github/workflows/ci.yml`.
- **Local development:** run `npm run build` before `npm start`. The `npm test` and `npm run client` scripts build first. Python 3 is still used to serve the page locally.
- **The other change, `add-multiplayer-trivia`:** this change replaces the build-related parts of its design: the "no build step" goal and D12, D15 and D16 (file paths, scripts and deploy steps). Implement this change before that change's task 7.5 creates the Render service, so the service starts from the final `render.yaml`.
