# Tasks

## 1. One button, a hint and a neutral message

- [x] 1.1 In `client/index.html`, replace `#join-btn`, `.or` and `#create-btn` with one primary submit button, `#enter-btn` (D1). Add `#code-hint` under `#code`, linked with `aria-describedby` (D3), and an `#info` element with `role="status"` next to `#error` (D4). In `client/style.css`, add `.hint` (muted, small) and `.info`, which uses the existing `--surface`, `--border` and `--text` tokens, and drop the unused `.or` rule. Verify that `npm run build:client` passes and that `dist/client/index.html` has one submit button.
- [x] 1.2 In `client/app.ts`:
  - Add `updateEnterLabel()` and call it on `#code` input, in `renderHome()`, and wherever the page sets the code (D1).
  - In `onHomeSubmit`, send `create` for an empty code and `join` otherwise, and remove the empty-code error (D2).
  - Add `showInfo()`, make `clearError()` clear both messages, and show the closed-room message through `showInfo()`. The wording depends on whether the nickname is empty, and so does where focus goes (D4).
  - Keep the buttons disabled while a request is pending.

  Verify that `npm run typecheck` passes.
- [x] 1.3 In `test/browser/game.browser.ts`:
  - Click `enter-btn` instead of `create-btn` and `join-btn`.
  - In the cold-start step, check that the label is "Create a new room" with an empty code.
  - In the join-by-link step, check that it's "Join room CODE" when the link fills the code.
  - In the server-restart step, expect the closed-room text in `#info` while `#error` stays hidden, and the label "Join room CODE".

  Verify that `npm run test:browser` passes three times in a row and `npm test` passes.

## 2. Ship

- [x] 2.1 Push to `main`. The Pages workflow redeploys, and Render doesn't restart because only `client/` and `test/` changed. Verify:
  - CI passes.
  - The Pages deploy succeeds, and no Render deployment appears for the commit.
  - Screenshots of the live page at 400 px show one button: "Create a new room" at `https://trivia.bortnik.org/`, and "Join room CORE" at `https://trivia.bortnik.org/?room=CORE`.

  Note on 2.1 (2026-11-29): 264eabf was pushed to `main`. CI passed and the Pages deploy succeeded. The only deployment for the commit is `github-pages`, so Render did not restart. Live screenshots at 400 px show one button: "Create a new room" at `/`, and "Join room CORE" at `/?room=CORE`, with the hint under the code field.
