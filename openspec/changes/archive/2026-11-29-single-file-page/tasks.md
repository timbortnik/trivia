# Tasks

## 1. Build the page as one file

- [x] 1.1 Add `tools/build-page.ts`, with an exported `inlinePage(html, script, css)` and a main block that runs only when the file is executed (D1, D2). Add `tools/build-page.tsconfig.json` (D3), and change `build:client` in `package.json` to compile and run the build step. In a new `test/build-page.test.ts`, test that `inlinePage`:
  - inlines both the stylesheet and the script;
  - escapes `</script` inside the script;
  - inserts `$&` and `$'` from the script literally;
  - throws when either tag is missing or appears twice;
  - throws when the stylesheet contains `</style`.

  Verify that `npm run build:client` leaves only `index.html` in `dist/client/`, that this file has no `src="app.js"` and no `href="style.css"`, and that `npm run typecheck` and `npm test` pass.
- [x] 1.2 In `test/browser/game.browser.ts`, serve only `index.html` and allow requests only for the page and the WebSocket (D4). Add the build step's two files to the Pages workflow's `paths`. In the README, describe `dist/client/index.html` as a single file with the script and styles inlined. Verify:
  - `npm run test:browser` passes three times in a row.
  - With `npm run client` running, `curl` of `http://localhost:8080/` returns 200 with an inline `<script type="module">`, and `/app.js` returns 404.

## 2. Ship

- [x] 2.1 Push to `main`. The Pages workflow redeploys the page. Render redeploys too, which restarts the server, because `package.json` is in its build filter. Verify:
  - CI passes.
  - The Pages deploy succeeds.
  - The live `https://trivia.bortnik.org/` has an inline `<script type="module">` and doesn't reference `app.js` or `style.css`.
  - A 400 px screenshot of `https://trivia.bortnik.org/?room=COW` shows the form with "Join room COW".

  Shipped on 2026-11-29 as e05c5c4, and all four checks passed. This task first said Render wouldn't restart and that `github-pages` would be the commit's only deployment. In fact Render deployed too (`main - trivia-server`, finished 09:17 UTC) and restarted the server, because this change edits the `build:client` script in `package.json`.
