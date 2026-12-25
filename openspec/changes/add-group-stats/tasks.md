# Tasks

## 1. Server

- [x] 1.1 Record closed questions, and compute round facts, awards, results and all-time stats in `server/stats.ts` (D1–D4).
- [x] 1.2 Add the memory, file and Turso stores in `server/store.ts`, chosen by the environment (D6).
- [x] 1.3 Add `lookup`, and load and save results in `server/net.ts` (D5, D7).
- [x] 1.4 Tests: `test/stats.test.ts`, `test/store.test.ts` (also run against a real libSQL server in Docker) and `test/group-stats.test.ts`.

## 2. Client and docs

- [x] 2.1 Name picker, last room, round facts, awards and stats.
- [x] 2.2 Avatars, podium, time bar and result colours.
- [x] 2.3 Browser test: awards and stats after a game, and picking a name on a new device after a server restart.
- [x] 2.4 README.

## 3. Review follow-up

- [x] 3.1 A tapped name joins as that name, even where the device holds another player's token.
- [x] 3.2 Store history under a group key carried in the link; `lookup` and loading need it (D5).
- [x] 3.3 No deleting in the game: the host's delete button was built and removed again.
- [x] 3.4 Spec, design, README and tests.
- [x] 3.5 Read the history again if reading failed when the room took a key.
- [x] 3.6 Carry the key after `#` in the link, and still take the first links (D5).
- [x] 3.7 Don't lose the link's key when a room is reopened, on a rejoin, or while a join waits (D5).
- [x] 3.8 Don't lose the link's key to another tab, and say that a key without results can always be replaced (D5).

## 4. Ship

- [x] 4.1 The owner agrees to storing stats, creates the Turso database and sets both variables in Render.
- [ ] 4.2 Merge when nobody is playing. Then play a game on the live page, restart the server, and check that names and stats are still there.
