# Trivia

A multiplayer trivia game for friends in different places. One player creates a room and shares the link; everyone answers the same timed multiple-choice questions, and the fastest correct answers score the most. Before each game the host picks how many questions to play (5, 10, 15, 20 or 30; 10 by default) and how long each one lasts (10, 15, 20, 30, 45 or 60 seconds; 20 by default). The questions come from a bank of over 1,000 fact-checked questions in 11 categories.

Play at **https://trivia.bortnik.org**.

## How it works

- **Page**: the browser client, served by GitHub Pages at `trivia.bortnik.org`.
- **Game server**: one Node process on Render's free plan at `trivia-server.bortnik.org`. It holds every room in memory and decides everything: phases, timers, scores.
- **Rooms and links**: a room exists only in the server's memory. It closes 10 minutes after its last player leaves, and whenever the server sleeps or restarts. Its code and link keep working anyway: the first person to join a code whose room has closed opens it again as host, and the others join as usual. Any 4 letters work as a code, so you can share a memorable link like `?room=CORE`; anything else is refused. Codes the server picks for a new room leave out I and O, which are easy to misread as 1 and 0. A game in progress isn't kept across a restart, only the room's code.
- **Coming back**: a room's share link also carries a secret group key (after the `#`, so it isn't sent to the web host), and that key, not the 4-letter code, is what keeps your group's history. Open the same link next time and the page lists everyone who has played in the group; tap your name to join. While the room is closed, the code alone shows no names or stats. Anyone who joins an open room by its code sees its stats and gets its key. There are no passwords, so anyone with the link can see the names and pick one. On the plain address, the page offers the last room you played in, with its group.
- **Deleting stats**: results are kept, and the page can't delete them. To have a group's stats deleted, ask the owner and send the group's link: the rows are stored in the database under the key in it.
- **Stats**: after each question you see who was fastest, streaks, and places gained or lost. A finished game hands out awards such as Lightning Fingers and Comeback Kid, and adds to the group's all-time stats, shown there and in the lobby. A game counts once at least two players have answered something.
- **Players who leave**: a player who has been disconnected for a minute leaves the lobby. During a game they keep their place and score, and they can come back from any device by joining with the same nickname. The page remembers the last nickname you played with, and pressing Join for a room you're already in takes you back in as the same player.
- **Connection**: each browser opens one outgoing secure WebSocket to the server. That works from behind home routers and firewalls without any setup.
- **Code**: TypeScript compiled with plain `tsc`, with no bundler and no frameworks. The only runtime dependency is [`ws`](https://github.com/websockets/ws).
- **One shared contract**: client and server share the message types in `shared/protocol.ts`, so if they disagree about a message, the build fails.

```
server/    game server (Node)          → dist/server/
client/    browser page (HTML, CSS, TS) → dist/client/index.html   (one file; what Pages serves)
shared/    message types used by both (types only)
test/      unit, network and end-to-end tests; test/browser/ has the Chrome test
tools/     page build step, question report, rules for the shipped question bank
data/      questions.json, GUIDELINES.md (rules for questions), fact-checks.jsonl (check log)
```

The plan is in `openspec/`: the current requirements in `openspec/specs/`, and each change's proposal, design decisions and tasks in `openspec/changes/` (finished changes in `openspec/changes/archive/`).

## Run it locally

You need Node.js 22 to 26 and Python 3 (used only to serve the page locally). Production and CI run Node 26, pinned in `.node-version`.

```sh
npm install
npm run build      # compile everything into dist/
npm start          # game server on http://localhost:3000 (health check: /healthz)
                   # or: npm run start:local, which keeps stats in stats.local.json
npm run client     # in a second terminal: builds the page and serves it on http://localhost:8080
```

`npm start` runs whatever is in `dist/`, so run `npm run build` again after changing server code.

Open http://localhost:8080 in two browser windows and play against yourself. When the page is opened from `localhost`, it connects to `ws://localhost:3000/ws`; otherwise it connects to the production server.

## Tests

```sh
npm run typecheck      # type-check server, client and tests
npm test               # build, then run the unit, network and end-to-end tests
npm run test:browser   # build, then play a game in headless Chrome
```

- `npm test` runs on Node's built-in test runner. It covers the game rules with a fake clock, the network protocol, the question file checks, and a whole game over real WebSockets. It also holds the shipped `data/questions.json` to the bank's rules: at least 1,000 questions, every category at its target, the difficulty mix, the length limits, and the wording rules (see Questions below).
- `npm run test:browser` runs two players in headless Google Chrome against the real server. It checks the wake-up notice, joining by link, a refused duplicate nickname, a full game, refreshing mid-question, coming back from another device by nickname, Play again, the remembered nickname, a second tab, a server restart, and a link to an unused code. It also fails on any page error or unexpected network request.
  - It needs `google-chrome` on your `PATH`, or set `CHROME_PATH=/path/to/chrome`.
  - It uses port 3000, so stop `npm start` first.
  - If it fails, it saves a screenshot of each page to `test-results/`.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request: type check, `npm test`, then `npm run test:browser`. GitHub's Ubuntu runners include Chrome. If the browser test fails, its screenshots are attached to the run as the `test-results` artifact. So that a hang can't hold the run for hours, the browser test step stops after 5 minutes and the whole job after 15.

## Questions

Questions live in `data/questions.json`, an array of entries like this:

```json
{
  "text": "Which planet is known as the Red Planet?",
  "options": ["Venus", "Mars", "Jupiter", "Mercury"],
  "correct": 1,
  "category": "Science",
  "difficulty": "easy"
}
```

- `options` must be exactly 4 distinct, non-empty strings.
- `correct` is the index (0–3) of the right option, in the order written. The game shuffles option order for each game.
- `category` is optional.
- `difficulty` is optional; if present, it is `easy`, `medium` or `hard`. The game doesn't use it yet, and players never see it.
- No other fields are allowed, and no two entries may have the same question text (ignoring case and extra spaces).
- The file needs at least 10 questions. A game uses as many as the host chose, or the whole file if it holds fewer.

The shipped file is held to more than that. The tests require:
- at least 1,000 questions;
- every question to have a category from the 11 in the guidelines, and a difficulty;
- each category to reach its target;
- 20–30% easy, 45–55% medium and 20–30% hard questions;
- question text of at most 120 characters, and options of at most 40;
- no options like "All of the above", and no "not" or "except" in the question.

The server checks the whole file at startup. If anything is wrong, it refuses to start and lists every problem by entry number. To try a different file, run `npm run build` and then `QUESTIONS_FILE=/path/to/file.json npm start`.

**Adding questions.** [`data/GUIDELINES.md`](data/GUIDELINES.md) covers who the questions are for, the categories and targets, the topics to avoid, the writing rules and the fact check. Every question is fact-checked by someone other than its writer before it goes in. Each check, kept or dropped, is one line in `data/fact-checks.jsonl`:

```json
{"text": "Which planet is known as the Red Planet?", "category": "Science", "verdict": "keep", "reason": "Confirmed", "source": "https://en.wikipedia.org/wiki/Mars", "date": "2026-11-28"}
```

`verdict` is `keep` or `drop`. `source` is whatever the checker relied on, a link or any other reference. The server never reads this file.

`npm run questions:report` prints a review report on the bank and the log. Its findings are for review only; the test suite does the pass/fail checks. It covers:
- counts by category and difficulty against the targets, and the difficulty mix;
- how often the correct option is the longest one, among questions with a unique longest option (random order gives about 25%; below 15% or above 35% is flagged);
- possible duplicates: questions with the same correct answer, or very similar wording;
- the longest question texts and options, to check on a phone;
- fact-check results per category, every dropped question with its reason, and any question in the bank without a passed check.

It reads `data/questions.json` and `data/fact-checks.jsonl`. To report on other files, set `QUESTIONS_FILE` and `FACT_CHECKS_FILE`.

## Configuration

- Limits and timings are in `server/config.ts`: players per room, seconds per question, and so on.
- The server listens on `PORT`, default 3000.

## Deployment

Pushes to `main` deploy automatically: client changes go to Pages, and server changes go to Render. Each side builds its own part.

**Page (GitHub Pages)**, set up once:
1. In the repository's Settings → Pages, set the source to **GitHub Actions** and the custom domain to `trivia.bortnik.org`.
2. In DNS, add `CNAME trivia → timbortnik.github.io`.
3. Once GitHub offers it, turn on **Enforce HTTPS**.

`.github/workflows/pages.yml` builds the page and publishes `dist/client/`. It runs whenever `client/`, `shared/`, the page build step (`tools/build-page.*`), `package*.json` or the workflow itself changes, or by hand from the Actions tab.
- **One file.** `npm run build:client` compiles `client/app.ts`, then `tools/build-page.ts` inlines the script and `client/style.css` into `dist/client/index.html`, which is the only file published. Pages lets browsers cache each file for 10 minutes, so a page made of several files could mix a new `index.html` with an old cached script after a deploy. One file can't.
- **Two jobs.** One job builds and uploads, and a second deploys. Deploying straight after uploading in the same job fails now and then, because GitHub's artifact list can take a moment to show the upload (actions/deploy-pages#451).
- **One retry.** If the deploy still can't find the upload, it waits 60 seconds and tries once more.

**Game server (Render)**, set up once:
1. In Render, create a new Blueprint from this repository. It reads `render.yaml`: free plan, Node, health check on `/healthz`.
2. In DNS, add the CNAME Render shows for `trivia-server.bortnik.org`, then wait for the TLS certificate.

3. For stats that survive a restart, create a free [Turso](https://turso.tech) database (no card needed) and set two environment variables on the Render service. The server creates its table itself. Without them everything works, but a restart loses the stats, and the page says so.
   - `TURSO_DATABASE_URL`: from `turso db show <name> --url`
   - `TURSO_AUTH_TOKEN`: from `turso db tokens create <name>`. It's a secret, so set it only in Render, never in the repository.

Render installs the dev dependencies, runs `npm run build:server`, removes the dev dependencies again, and starts `node dist/server/index.js`. The build filter in `render.yaml` means a push that only changes the page doesn't restart the server, so games in progress aren't interrupted. Changes under `data/`, or to `package.json` or `package-lock.json` (Dependabot updates included), do restart it, so push them when nobody is playing. The full list of paths is in `render.yaml`. Render takes the Node version from `.node-version`, and the first lines of each deploy log show it ("Using Node.js version …").

**Cold starts:** Render's free plan puts the server to sleep after 15 minutes without players, and waking it takes about a minute. The page shows a "game server is starting" message meanwhile, so open the link a minute before you want to play. A link shared hours earlier still works; whoever joins first reopens the room.

**Dependency updates:** Dependabot opens weekly pull requests for npm packages and GitHub Actions. CI tests each one, and merging redeploys automatically. Keep `@types/node` on the same major version as `.node-version`. Newer types would let the code use Node features the server doesn't have, so bump both together.
