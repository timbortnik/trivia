# Proposal

## Why

The same friends play together again and again, but every game is forgotten when the room closes. There is no way to see who usually wins, and players type their nickname again on each new device. Remembering results gives a group something to talk about between games.

## What Changes

- **Names:** the group's link lists the players who were in the group before. One tap on a name joins as that player. The plain address offers the last room played on this device.
- **Privacy:** a group is a random key carried in its link, not the guessable room code. The host can delete the group's results; nothing expires on its own.
- **After each question:** the fastest correct player, streaks, and places gained or lost.
- **After each game:** awards with a light tone, at least one for everyone who took part, and the group's all-time stats. The lobby shows those stats too.
- **Storage:** results are kept in a Turso database (free plan, no card), called with `fetch`. Without it the server runs as before and keeps stats in memory.
- **Look:** avatars, a podium, a time bar, and a clearer right or wrong message.

This reverses "persistent stats" being out of scope in add-multiplayer-trivia. Accounts stay out of scope.

Out of scope: accounts or passwords, deleting or renaming one player, expiry of old results, stats across groups, and stats per question.

## Capabilities

### New Capabilities

- `group-stats`: names to pick from, facts per question, awards, all-time stats, and keeping results.

### Modified Capabilities

None.

## Impact

- **Protocol:** new `lookup` and `deleteHistory` messages, the `group` answer, an optional `key` on `join`, `groupKey` on `state`, and optional fields on `state`. Older pages keep working with the new server, and the new page with an older server.
- **Server:** new `server/stats.ts` and `server/store.ts`; `game.ts` records each question; `net.ts` loads and saves.
- **Client:** `client/index.html`, `client/app.ts` and `client/style.css`.
- **Dependencies:** none added.
- **Deployment:** the owner creates the database and sets `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in Render. Merging restarts the server, so merge when nobody is playing.
