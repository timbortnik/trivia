# Trivia

A multiplayer trivia game for friends in different places. One player creates a room and shares the link; everyone answers the same timed multiple-choice questions, and the fastest correct answers score the most.

Play at **https://trivia.bortnik.org**.

## How it works

- **Page**: plain HTML, CSS and JavaScript in `public/`, served by GitHub Pages at `trivia.bortnik.org`.
- **Game server**: one Node process in `server/` on Render's free plan at `trivia-server.bortnik.org`. It holds every room in memory and decides everything: phases, timers, scores.
- **Connection**: each browser opens one outgoing secure WebSocket to the server. That works from behind home routers and firewalls without any setup.
- **Dependencies**: Node's standard library plus [`ws`](https://github.com/websockets/ws). No frameworks and no build step.

The full plan (requirements, design decisions, tasks) is in `openspec/`.

## Run it locally

You need Node.js 22 or newer and Python 3 (used only to serve the page locally).

```sh
npm install
npm start          # game server on http://localhost:3000 (health check: /healthz)
npm run client     # in a second terminal: the page on http://localhost:8080
```

Open http://localhost:8080 in two browser windows and play against yourself. When the page is opened from `localhost`, it connects to `ws://localhost:3000/ws`; otherwise it connects to the production server.

## Tests

```sh
npm test
```

The tests use Node's built-in test runner and cover the game rules with a fake clock, the network protocol, the question file checks, and an end-to-end game over real WebSockets.

## Questions

Questions live in `data/questions.json`, an array of entries like this:

```json
{
  "text": "Which planet is known as the Red Planet?",
  "options": ["Venus", "Mars", "Jupiter", "Mercury"],
  "correct": 1,
  "category": "Science"
}
```

- `options` must be exactly 4 distinct, non-empty strings.
- `correct` is the index (0–3) of the right option, in the order written. The game shuffles option order for each game.
- `category` is optional.
- The file needs at least 10 questions; each game uses 10.

The server checks the whole file at startup. If anything is wrong, it refuses to start and lists every problem by entry number. To test a different file, set `QUESTIONS_FILE=/path/to/file.json npm start`.

## Configuration

- Limits and timings are in `server/config.js`: players per room, seconds per question, and so on.
- The server listens on `PORT`, default 3000.

## Deployment

Pushes to `main` deploy automatically: changes under `public/` go to Pages, and server changes go to Render.

**Page (GitHub Pages)**, set up once:
1. In the repository's Settings → Pages, set the source to **GitHub Actions** and the custom domain to `trivia.bortnik.org`.
2. In DNS, add `CNAME trivia → timbortnik.github.io`.
3. Once GitHub offers it, turn on **Enforce HTTPS**.

`.github/workflows/pages.yml` publishes `public/` whenever it changes, or when run by hand from the Actions tab.

**Game server (Render)**, set up once:
1. In Render, create a new Blueprint from this repository. It reads `render.yaml`: free plan, Node, health check on `/healthz`.
2. In DNS, add the CNAME Render shows for `trivia-server.bortnik.org`, then wait for the TLS certificate.

The build filter in `render.yaml` means a push that only changes the page doesn't restart the server, so games in progress aren't interrupted.

**Cold starts:** Render's free plan puts the server to sleep after 15 minutes without players, and waking it takes about a minute. The page shows a "game server is starting" message meanwhile, so open the link a minute before you want to play.

**Dependency updates:** Dependabot opens weekly pull requests for `ws` and the GitHub Actions used. Merging one redeploys automatically.
