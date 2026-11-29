# Design

## Context

See proposal.md (Why) for the stuck run. In `test/browser/game.browser.ts` today:
- **Setup order:** the test checks that port 3000 is free, starts the static web server, creates a temporary Chrome profile folder, and starts Chrome with `launchChrome`. Only then does it register its `t.after` cleanup, which stops Chrome, closes the game and web servers, and deletes the profile.
- **Starting Chrome:** `launchChrome` spawns Chrome detached (its own process group, so cleanup can kill its helper processes) with `stdio: 'ignore'`. It then races two promises:
  - one that polls every 100 ms, up to 150 times, for Chrome's `DevToolsActivePort` file;
  - one that rejects if Chrome can't be spawned or exits.

  On failure it throws, and the caller never gets the Chrome process to stop.
- **Time limits:**
  - The test sets `{ timeout: 180_000 }`.
  - The CI workflow sets no `timeout-minutes`, either on the job or on any step.
  - A normal CI job takes about 25 s, and `npm run test:browser` takes about 10 to 20 s of that.

## Goals / Non-Goals

**Goals:**
- Any failure during setup ends the test process promptly, with nothing left running and the profile folder deleted.
- A failed Chrome start says what Chrome printed.
- No CI job can run for hours, whatever hangs.

**Non-Goals:**
- Changing the game steps or what they check.
- Changing the 15 s start-up limit, or retrying a failed start.
- New dependencies.

## Decisions

### D1. Register cleanup before starting anything
- **Order:** the test declares its resources (web server, profile folder, Chrome, game server) as empty variables, registers `t.after` first, and then starts them one by one.
- **Cleanup:** it stops only what exists, in the current order: Chrome (wait for it to exit), the game server, the web server, then the profile folder.

*Alternative:* a `try/finally` around setup. It would duplicate the cleanup that `t.after` already does for failures after setup.

### D2. `launchChrome` stops its own Chrome when start-up fails
- **One loop instead of a race:** every 100 ms, up to 150 times, it checks, in order:
  - Did spawning fail? (The `'error'` event, for example when `google-chrome` isn't installed.)
  - Has Chrome exited?
  - Has Chrome written its port file?

  It returns the port or throws. Today, after an early exit, the losing poller keeps running for up to 15 s. With one loop, nothing keeps polling once the result is known.
- **On any failure:** it stops Chrome before throwing, using one helper shared with the cleanup in D1, `stopChrome(chrome)`:
  - If Chrome never got a process ID (spawn failed), there's nothing to stop. Node may not send `'exit'` after a spawn error, so the helper doesn't wait for it.
  - If Chrome has already exited, there's nothing to do.
  - Otherwise it kills the process group, as `killChrome` does today, and waits for `'exit'`.
  - In every case, it then closes the test's end of Chrome's stderr pipe (D3). A pipe stays open while any process holds it, so a Chrome helper outside the process group could otherwise keep Node alive through it.

  Waiting for the exit matters, because the profile folder is deleted afterwards (see the `killChrome` comment about ENOTEMPTY).

*Alternative:* return the Chrome process to the caller even on failure. That spreads one function's cleanup across two places.

### D3. Keep the end of Chrome's error output
- **Capturing it:** Chrome's stderr becomes a pipe (`stdio: ['ignore', 'ignore', 'pipe']`), and the test keeps the last 2,000 characters of it.
- **Reading it for Chrome's whole life:** a pipe that nobody reads fills up, and then Chrome blocks on its next write.
- **Using it:** start-up errors (timeout, early exit, spawn failure) end with `Chrome's output: …`, or say that it printed nothing.

*Alternatives:*
- **Chrome's own log file (`--enable-logging --log-file=…`):** it lives in the profile folder, which cleanup deletes.
- **More verbose logging (`--v=1`):** it's noisy, and we don't yet know it's needed.

### D4. Time limits in CI
- **Step limit:** `timeout-minutes: 5` on the `npm run test:browser` step. That's the limit for the Chrome test itself. It's above the test's own 180 s plus the build, so normally the test reports its own failure first, and the step limit only catches a process that doesn't exit.
- **Job limit:** `timeout-minutes: 15` on the job, as a backstop for every other step (`npm ci`, `npm test`, uploads).

*Alternatives:*
- **`node --test --test-force-exit`:** Node would exit after the tests even with something left open. But a detached Chrome would keep running, and the leaks D1 and D2 fix would be hidden instead of fixed.
- **Only a job limit:** a stuck Chrome test would hold the runner for 15 minutes instead of 5.

### D5. Checking the fix with a fake Chrome
- **Fake Chromes:** the test already reads `CHROME_PATH`. Three throwaway fakes, kept in the session scratchpad and not committed, exercise the failure paths:
  - a script that prints a line to stderr and then sleeps (start-up timeout);
  - a script that prints a line and exits with code 1 (early exit);
  - a path that doesn't exist (spawn failure).
- **Before the fix:** the first fake should reproduce the hang. This checks the diagnosis instead of assuming it.
- **After the fix:** each fake should make the test fail promptly (within about 15 s for the timeout, at once for the others), with the fake's line in the error. No fake process or profile folder should be left behind.

*Alternative:* a committed regression test. It would need the browser test's internals exported, or a second test that runs the browser test as a child process. That's more machinery than the fix itself, for a path that the CI limits in D4 now cap anyway.

## Risks / Trade-offs

- **[A step or job limit stops a run that's only slow]** → Both are many times a normal run, and the step limit is above the test's own limit.
- **[It's unverified whether the `test-results` upload (`if: failure()`) runs after a step hits its time limit]** → Only the failure screenshots would be lost; the job still fails visibly.
- **[Why Chrome was slow in run 46248254505 stays unknown]** → D3 makes the next occurrence explain itself. Raising the 15 s limit before knowing the cause would be a guess.
- **[A pipe on a detached process could keep Node alive]** → Cleanup always stops Chrome and closes the test's end of the pipe (D1, D2).

## Migration Plan

1. Ship by pushing to `main`. Only CI runs: none of the changed files is in Render's build filter or the Pages workflow's `paths`, so nothing deploys and the server doesn't restart.
2. The push makes CI cancel run 46248254505 if it's still going (`cancel-in-progress`).
3. To roll back, revert the commit.
