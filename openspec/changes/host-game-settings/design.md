# Design

## Context

- **Fixed values:** the number of questions (`QUESTIONS_PER_GAME`, 10) and the answer window (`QUESTION_MS`, 20 s) are fixed in `server/config.ts`, for all rooms.
- **Where they are read:**
  - `server/index.ts` binds the count into `draw`.
  - `openQuestion` and `closeQuestion` in `server/game.ts` read `QUESTION_MS` for the deadline and for `pointsFor`.
- **What the client sees:** it already receives `questionCount` and an absolute `deadline` in every `state`, so it never needed to know the settings.

See proposal.md for the motivation and the spec deltas for the behavior.

## Goals / Non-Goals

**Goals:**
- The host chooses both values for each game, from short fixed lists.
- No change for clients that send a bare `start`.

**Non-Goals:**
- Free-form values.
- Showing the choices to other players before the game starts.

## Decisions

### D1. Fixed lists, not ranges
- **The lists:** `QUESTION_COUNT_CHOICES = [5, 10, 15, 20, 30]` and `QUESTION_SECONDS_CHOICES = [10, 15, 20, 30, 45, 60]`, in `server/config.ts`.
- **Why lists:** a list is easy to choose from on a phone, and easy to check: `includes` also rejects strings, fractions and `null` without separate type checks.
- **The client:** the lists are written once more as `<option>`s in `client/index.html`. The client has no runtime imports from the server, so the server's list is the one that counts.
- **Keeping the copies in step:** a unit test reads `client/index.html` and checks that its options and preselected values match the server's lists and `DEFAULTS`. `shared/protocol.ts` names `server/config.ts` instead of repeating the lists.

### D2. The choices ride on `start`
- **The fields:** `start` carries optional `questionCount` and `questionSeconds`. `startGame` checks them and, if both are acceptable, stores the time as `room.questionMs` and passes the count to `draw`.
- **The checks:** each check runs after the host and phase checks. A refused value fails with `bad_message`, and its message names the allowed values. Nothing changes in the room.
- **Where they're checked:** `parseMessage` in `server/net.ts` checks only required fields. The optional `start` fields are checked in `startGame`, next to the lists.
- **Why not separate messages:** there's no settings state to keep in sync, and nothing to show other players before the game starts.
- *Alternative: a `settings` message that updates the lobby for everyone.* This would add a message type and state. It also isn't needed, because the game screens already show the count and the countdown.

### D3. Defaults come from the config
- **The default:** an omitted field falls back to `QUESTIONS_PER_GAME` and `QUESTION_MS`.
- **Why:** older clients keep the old game, and tests can still shorten games through `makeConfig`.
- **The page:** it always sends both fields, so in practice the defaults are the preselected options.

### D4. The answer window is per room
- **Where it's used:** `openQuestion` sets the deadline from `room.questionMs`, and `closeQuestion` passes it to `pointsFor`. So the speed bonus is the share of the room's own window, and the scoring formula is unchanged.
- **Lifetime:** `room.questionMs` is set again at every start.

### D5. `draw` takes the count
- **The signature:** `Draw` becomes `(exclude, count)`.
- **The production draw:** `makeDraw(bank)` in `server/questions.ts` caps `count` at the bank size. A custom `QUESTIONS_FILE` with fewer than 30 questions then gives a shorter game instead of a `RangeError` in the middle of a message handler.
- **Who uses it:** `server/index.ts`, the e2e test and the browser test, so these tests run the same draw as production.
- **The minimum bank size:** it stays at 10, as the question-bank spec says.

## Risks / Trade-offs

- **The browser test:** it no longer sets game length through the config, because the page always sends its choices. It picks 5 questions of 10 seconds, so it plays three more questions than before, which takes about 10 seconds longer.
