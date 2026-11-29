# Design

## Context

- **Building:** `build:client` runs `tsc -p client/tsconfig.json`, which emits `dist/client/app.js` (an ES module with no imports), then copies `client/index.html` and `client/style.css` into `dist/client/`.
- **Loading:** `index.html` loads them with `<link rel="stylesheet" href="style.css">` and `<script type="module" src="app.js"></script>`.
- **Publishing:** the Pages workflow runs `npm run build:client` and publishes `dist/client/`.
- **Serving:** GitHub Pages sends `cache-control: max-age=600` for every file, so browsers cache each file separately and may combine files from different builds (see the proposal).

## Goals / Non-Goals

**Goals:**
- One file per build, so mixing builds is impossible.
- No new dependencies.
- The build fails loudly if inlining can't be done exactly.

**Non-Goals:**
- Changing cache lifetimes, which GitHub Pages doesn't let us set.
- Minifying.
- Changing anything players see.

## Decisions

### D1. Inline at build time into `dist/client/index.html`
`tools/build-page.ts` reads `client/index.html`, `client/style.css` and the compiled `dist/client/app.js`, then writes `dist/client/index.html` with:
- the `<link rel="stylesheet" href="style.css">` tag replaced by `<style>…</style>`;
- the `<script type="module" src="app.js"></script>` tag replaced by `<script type="module">…</script>`. An inline module script runs after the document is parsed, like the external one did, so the start-up order doesn't change.

It then deletes `dist/client/app.js`, so `dist/client/` holds only `index.html`.

*Alternatives:*
- **Versioned links (`app.js?v=<commit>`):** GitHub Pages ignores the query and serves the current file, so a cached old HTML can still fetch a newer script.
- **Content-hashed filenames:** each Pages deploy replaces the whole site, so an old HTML's hashed file is gone and returns 404.
- **A bundler:** it would add a dependency for something about 30 lines can do.

### D2. Exact, safe replacement
The core is a pure function, `inlinePage(html, script, css)`, which the tests call directly:
- **Exactly one tag:** each of the two tags must appear exactly once. Otherwise it throws, naming the tag, so a renamed or duplicated tag fails the build instead of shipping a page without its script.
- **Literal text:** replacement uses a function replacer, so text in the script such as `$&` or `$'` is inserted literally and never treated as a replacement pattern.
- **Escaping:** any `</script` in the script, ignoring case, becomes `<\/script`, which means the same in JavaScript strings and regular expressions. The stylesheet must not contain `</style`, and if it does, the function throws. Neither occurs today.

A small main block runs only when the file is executed directly. It does the file reading, writing and deleting.

### D3. Compiling the build step
- **Its own small `tsconfig`:** `tools/build-page.tsconfig.json` extends the root `tsconfig.json`, compiles only `tools/build-page.ts`, and emits `dist/tools/build-page.js`.
- **The build script:** `build:client` becomes `tsc -p client/tsconfig.json && tsc -p tools/build-page.tsconfig.json && node dist/tools/build-page.js`, so the Pages workflow, which runs only `build:client`, still works.
- **The full build:** the root `tsconfig.json` already includes `tools/`, so `npm run build` compiles it as part of the server project too. That's harmless.

### D4. Tests and workflow
- **The browser test:**
  - Its static server serves only `index.html` (at `/` and `/index.html`).
  - Its allowed-request pattern keeps the page URL, with or without `?room=CODE`, and the game WebSocket.
  - A request for `app.js` or `style.css` would now fail the "no unexpected requests" step, which is the regression check.
- **The Pages workflow:** its `paths` gain `tools/build-page.ts` and `tools/build-page.tsconfig.json`.

## Risks / Trade-offs

- **[The first ~10 minutes after this deploy]**
  - A browser holding the old cached `index.html` requests `app.js`, which now returns 404, until its cache expires or the page is reloaded.
  - It's one-time and short. Keeping the old files around wouldn't help, because they'd contain the new build and mismatch the old HTML anyway.
- **[A page deploy can take up to 10 minutes to reach a browser that has the page cached]** → That's unchanged, and now consistent: the browser shows either the whole old page or the whole new one.
- **[Shipping restarts the server]** → `package.json` is in Render's build filter, and this change edits its `build:client` script, so Render redeploys. Rooms in memory are lost, but their codes and links reopen them. Ship when nobody is playing.
- **[Debugging a single file in the browser]** → The script is inlined unminified, so it stays readable in developer tools.

## Migration Plan

1. Ship by pushing to `main` when nobody is playing. The Pages workflow redeploys the page, and Render redeploys the server (see Risks).
2. To roll back, revert the commit, and Pages serves three files again.
