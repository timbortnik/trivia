# Proposal

## Why

Every game is 10 questions of 20 seconds each, fixed in the server's config. A group that has five minutes wants a short game, and a group that plays slowly, or reads questions aloud on a call, wants more time per question. Only the host can start a game, so the host is the natural person to choose.

## What Changes

- In the lobby, the host sees two choices next to Start game:
  - **Questions:** 5, 10, 15, 20 or 30, with 10 preselected.
  - **Seconds per question:** 10, 15, 20, 30, 45 or 60, with 20 preselected.

  Other players don't see the choices. They see the result once the game starts, in "Question 1 of N" and the countdown.
- The `start` message gets two optional integer fields, `questionCount` and `questionSeconds`. The server accepts only the listed values and refuses anything else with `bad_message`, leaving the room in the lobby. An omitted field means the server default, so an older client keeps working.
- The speed bonus scales with the chosen time: an answer halfway through a 60-second question scores 750, as halfway through a 20-second one does.
- The choices apply to one game. Play again returns to the lobby, where the host can choose again. The page keeps the last choice.

Out of scope: changing the reveal time (8 seconds), and per-category or per-difficulty choices.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `game-flow`:
  - **Host starts the game:** the host chooses the number of questions and the time per question.
  - **Game phases** and **Timed questions:** they use the chosen values instead of a fixed 10 and 20 seconds.
- `scoring`:
  - **Points per answer:** the bonus scales with the chosen answer window.
- `question-bank`:
  - **Drawing questions for a game:** a game draws as many questions as the host chose, or the whole bank if it holds fewer, instead of a fixed 10.

## Impact

- **Protocol:** `shared/protocol.ts` gets optional fields on `StartMessage`. The change is backward compatible in both directions: an older page sends no fields and gets the defaults.
- **Server:**
  - `server/config.ts` gets the two lists of choices.
  - `server/game.ts`: `startGame` checks and stores the choices, and `Room` gets `questionMs`. `Draw` takes the number of questions.
  - `server/net.ts` passes the fields through.
  - `server/questions.ts` gets `makeDraw`, the production draw, which caps the count at the bank size.
- **Client:** two selects in the lobby (`client/index.html`, `client/app.ts`, `client/style.css`).
- **Tests:** unit, network and browser tests for the choices, and a check that the lobby's choices match the server's. The browser test now sets its game length through the selects.
- **Docs:** the README describes the choices.
- **Deployment:** both server and client change. Merging to `main` restarts the Render server and redeploys Pages, so merge when nobody is playing.
