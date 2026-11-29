# Tasks

## 1. Browser test start-up and cleanup

- [x] 1.1 Reproduce the hang before changing anything (D5). In the session scratchpad, create three fake Chromes:
  - a script that prints `fake chrome: stuck` to stderr and then sleeps for 600 s;
  - a script that prints `fake chrome: exiting` to stderr and exits with code 1;
  - a path that doesn't exist.

  Verify: with the sleeping fake as `CHROME_PATH`, `timeout 60 npm run -s test:browser` prints the test as failed after about 15 s and then hits the 60 s limit (exit code 124). Then stop any leftover fake process and record what was left.

  Result: reproduced. The test failed with `Chrome did not open its debugging port within 15 s`, and the run then hit the 60 s limit (exit code 124). Left behind: the fake Chrome's process group (the script and its `sleep 600`) and an empty profile folder in `/tmp`.
- [x] 1.2 In `test/browser/game.browser.ts`:
  - register cleanup before setup starts, and have it stop only what exists (D1);
  - replace the start-up race in `launchChrome` with one loop, and add a `stopChrome` helper that both `launchChrome` and cleanup use (D2);
  - pipe Chrome's stderr, keep the last 2,000 characters, and add them to every start-up error (D3).

  Verify:
  - With each fake as `CHROME_PATH`, `timeout 60 npm run -s test:browser` fails without hitting the limit: in about 15 s for the sleeping fake, at once for the other two. The error contains the fake's line, or says that Chrome printed nothing.
  - Afterwards, no fake process is left (`pgrep -f` for the fake's name), and no new `trivia-chrome-*` folder remains in the temp directory.
  - `npm run typecheck` passes.
  - With real Chrome, `npm run test:browser` passes three times in a row.

## 2. CI time limits

- [x] 2.1 In `.github/workflows/ci.yml`, add `timeout-minutes: 5` to the `npm run test:browser` step and `timeout-minutes: 15` to the `test` job (D4). In the README's CI paragraph, say that the browser test step stops after 5 minutes and the job after 15. Verify that `git diff` shows only these two limits in the workflow and the one README sentence; CI at ship confirms that the workflow file still parses.

## 3. Ship

- [x] 3.1 Push to `main`. Only CI runs. Verify:
  - CI passes on the new commit.
  - The commit has no deployments, neither `github-pages` nor `main - trivia-server`.
  - Run 46248254505 is no longer in progress (cancelled by the push, or by hand). If its log shows more than the `✖` line, record the start-up error here.

  Shipped on 2026-11-29 as 5f214c2.
  - CI run 46251137017 passed in 30 s: 152 unit tests and the 10 browser test steps.
  - The commit has no deployments.
  - The push cancelled run 46248254505 at 10:12 UTC, after 35 minutes in the browser test step. Its log ends at the `✖` line and `The operation was canceled.`, with no error text. The text, `Chrome did not open its debugging port within 15 s`, came from the local reproduction in 1.1.

## Workflow follow-up

- Archive this change after the earlier changes, in the order in the project's archive plan.
