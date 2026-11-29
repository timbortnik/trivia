# Proposal

## Why

We want a trivia game that friends can play together from different places, with nothing to install, costing nothing to run and needing almost no maintenance. Players sit behind home routers and firewalls, so the game must work over plain outbound HTTPS/WebSocket connections, with one server deciding everything.

## What Changes

- A static browser client published to GitHub Pages at `trivia.bortnik.org`, and a Node WebSocket game server on Render Free at `trivia-server.bortnik.org`.
- While the Render server wakes from sleep (about a minute), the page shows its own "waking the game server" message and connects as soon as the server is up.
- Players create a room, share its code or link, and join with a nickname. No accounts.
- The server runs each game as a state machine: lobby → question → reveal → scoreboard → … → final results. It advances phases on server-side timers; the host only starts the game.
- Multiple-choice questions come from a JSON file bundled with the app. Each game draws a random subset.
- Correct answers score points, with a bonus for answering quickly. A leaderboard is shown between questions and at the end.
- The server sends clients versioned snapshots of the room's state. Reconnecting players resume with their score. The correct answer is never sent before the reveal.
- One runtime dependency (`ws`); no frameworks, build step or client libraries.

Defaults assumed for v1, all easy to change later: 10 questions per game, 20 s to answer, 4 options per question, up to 20 players per room, English only.

Out of scope for v1: accounts and persistent stats, user-written question sets in the UI, external question APIs, confidence betting, chat, HTTP proxy support, and surviving a server restart mid-game.

## Capabilities

### New Capabilities
- `game-rooms`: creating rooms with short codes, joining by code or link, nicknames, player identity across reconnects, the host role, and room cleanup.
- `game-flow`: the per-room phase state machine, server-side deadlines, closing a question early when everyone has answered, late joiners, and replaying.
- `scoring`: points for correct answers, the speed bonus, and leaderboard ordering.
- `question-bank`: loading and validating the bundled question file, drawing questions for a game, and shuffling options.
- `realtime-sync`: the WebSocket protocol, versioned state snapshots, keeping answers secret until the reveal, heartbeats, reconnection, and server clock offset for countdowns.

### Modified Capabilities
<!-- None: this is the first change in the project. -->

## Impact

- New codebase in the public GitHub repo `timbortnik/trivia`: Node server, static browser client, bundled question file, Render config (`render.yaml`), GitHub Actions workflow for Pages.
- Dependencies: Node LTS runtime (see design D13) and `ws` (no transitive dependencies).
- Hosting: GitHub Pages for the client and one Render Free web service for the game server: two deploys and two DNS CNAMEs under `bortnik.org`. All game state is in memory, so a Render restart ends any games in progress. Clients must handle that cleanly.
