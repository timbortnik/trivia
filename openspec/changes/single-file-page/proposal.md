# Proposal

## Why

Right after the `one-button-home-form` deploy, opening `https://trivia.bortnik.org/?room=COw` gave a broken page.
- **The page is three files:** `index.html`, `app.js` and `style.css`. GitHub Pages lets browsers cache each one for 10 minutes (`cache-control: max-age=600`), separately.
- **The query counts as a new file:** a `?room=` address is a separate cache entry for the HTML. So the browser fetched the new `index.html`, which has one button, but used its cached old `app.js`, which looks for the two old buttons.
- **The result:** the script stopped before showing any screen.

This can happen after any page deploy, for anyone who had the page cached when it shipped.

## What Changes

- **One self-contained file:** the build produces a single `dist/client/index.html`, with the compiled script and the stylesheet inside it. A browser then always runs HTML, script and styles from the same build.
- **Pages publishes only that file:** `app.js` and `style.css` are no longer in `dist/client/`.
- **A small build step does the inlining.** It refuses to build, with a clear error, if the expected `<link>` or `<script>` tag is missing or appears twice, or if the content would end the inline block early.
- **No change to what players see.**

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This changes how the page is built and delivered, not how the game behaves, so the change sets `skip_specs: true`.

## Impact

- **Build:**
  - a new `tools/build-page.ts` with its own small `tsconfig`;
  - `build:client` in `package.json` runs it after compiling the client;
  - `npm run client` still serves `dist/client/` for local play.
- **Tests:** a new `test/build-page.test.ts`. The browser test's static server and allowed-request list keep only the page and the WebSocket.
- **CI and deployment:**
  - The Pages workflow also runs when the build step changes.
  - Render redeploys too, which restarts the server. `tools/` isn't in Render's build filter, but `package.json` is, and this change edits its `build:client` script. The server's code doesn't change, and it doesn't serve the page.
- **Docs:** the README describes the single file.
- **A one-time transition:** for up to 10 minutes after this deploy, a browser still holding the old cached `index.html` asks for `app.js`, which no longer exists. A reload fixes it. After that, the problem is gone for good.
