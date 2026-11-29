# Proposal

## Why

The CI run for f21bff4 (run 46248254505) got stuck in `npm run test:browser`. The previous run, on the same code, passed.
- **What the log shows:** `✖ two players play a game in headless Chrome (15095ms)` with no steps before it. So the test failed during setup, before its first step, after about 15 s. In setup, the only 15 s limit is the wait for Chrome to open its debugging port. The error text itself prints only at the end of a run, which never came, so it's unverified.
- **Why the step never ended:** the test registers its cleanup only after Chrome has started. When start-up fails, the local web server is already listening, Chrome is running in its own process group, and nothing stops either. Both keep Node's process alive.
- **Why the job wasn't stopped:** the CI job has no `timeout-minutes`, so GitHub's default limit of 6 hours applies.
- **Why Chrome was slow is unknown:** the test discards Chrome's output.

A start-up failure should fail the test in seconds, with Chrome's own explanation, and not hold a runner for hours.

## What Changes

- **Cleanup runs however far setup got.** The test registers its cleanup before starting anything, and the cleanup stops whatever has started: Chrome, the game server, the web server and Chrome's profile folder.
- **A failed Chrome start cleans up after itself.** If Chrome doesn't open its debugging port in time, exits early, or can't be started, the start-up function stops that Chrome before reporting the error.
- **Start-up errors include Chrome's output.** The test keeps the last part of Chrome's error output and adds it to the start-up error message, so the next slow or failed start-up says why. The 15 s limit stays as it is until we know the cause.
- **Time limits in CI:**
  - The browser test step gets its own limit, `timeout-minutes: 5`. The test has its own 3-minute limit, but nothing limited the step, which kept running after the test failed.
  - The whole job gets `timeout-minutes: 15`.
  - A normal job takes under a minute.
- **The README** mentions the CI time limit.

Out of scope: finding out why Chrome was slow in that run. The new error message is meant to answer that the next time it happens.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes how the browser test starts and stops and how long CI may run, not how the game behaves, so the change sets `skip_specs: true`.

## Impact

- **Tests:** `test/browser/game.browser.ts`, only its setup, cleanup and Chrome start-up code. The game steps don't change.
- **CI:** `.github/workflows/ci.yml` gets a time limit on the browser test step and one on the job.
- **Docs:** one sentence in the README.
- **Deployment:** none. None of these files is in Render's build filter (`server/**`, `shared/**`, `data/**`, `package.json`, `package-lock.json`, `tsconfig.json`, `.node-version`, `render.yaml`) or in the Pages workflow's `paths`, so shipping runs only CI. The server doesn't restart.
- **The stuck run:** CI cancels an older run on `main` when a newer commit is pushed (`cancel-in-progress`), so shipping this also stops run 46248254505 if it's still going.
