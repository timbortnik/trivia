# Design

## Context

Rooms live only in the server's memory. Render Free restarts at any time and has no persistent disk, the project must cost nothing, and `ws` is the only runtime dependency. Room codes can be reused: joining a code whose room is gone opens it again.

## Goals / Non-Goals

**Goals:**
- A returning group sees its names and stats without signing up.
- The game never waits for the database, and never fails because of it.

**Non-Goals:**
- Proof of identity. Anyone with the group's link can see its names and pick one, as nicknames already work.
- Deleting or expiry in the game. Results are kept; on request, the owner deletes a group's rows in the database, by the key in its link. A delete button for the host was built and removed: it is rarely needed, can't be undone, and any friend with the link can become host.

## Decisions

### D1. The room keeps a log of closed questions
`closeQuestion` adds the answers, times and standings to `room.log`. Everything else is worked out from it by pure functions in `server/stats.ts`.

### D2. Round facts are part of the reveal
`reveal.round` has the fastest correct player, streaks and moves. Moves compare only players present both times, so a late joiner moves nobody.

### D3. The server decides awards, the page words them
- `state.awards` carries a kind, player ids and a value. The page holds the titles and wording, and skips kinds it doesn't know.
- Ties share an award. Some awards need a minimum, such as three in a row, so that they mean something.
- Everyone who took part gets at least one: `goodSport` goes to whoever has no other.

### D4. Only results are stored, stats are computed
- One row per player per game. A new stat needs no migration if the row already holds its data.
- "Best game" is points per question, because games have different lengths.
- The latest 5,000 results of a group count, about 1,000 games of five players.
- Games with fewer than two participants aren't stored.

### D5. A secret group key, carried in the link
- A 4-letter code is easy to guess (about 457,000 of them, and words like `CORE` come first), so it can't guard a permanent record. History is stored under a group key instead: 128 random bits in base64url, made when a room opens. The code still joins or opens a room, as before.
- The share link carries both: `?room=CORE#key=…`. Browsers don't send the part after `#`, so the key doesn't reach the web host or its logs. The first links had `&key=…`; the page still takes them and updates the address. A key that isn't well-formed is ignored. Opening a link that differs only after `#` reloads the page, so it works in a tab that already shows the room code. The page keeps the key per code, so "Play in room CORE again" and typing the code on the same device still find the group. Every `state` carries the key, so a player who joined by code alone gets it too.
- Opening a code with a key reads that group's history. Opening it without one starts a new group with a new key. So a guessed code, or a new random code that another group used before, shows no history.
- `lookup` needs the key. A wrong or missing key gets an empty list, and the answer only says who is in the room when the room has that key. Guessing a key is hopeless, so the per-connection limit of 30 reads is only there to cap the database work one page can cause.
- Someone without the link may open the code before the group arrives. Until the room's key has results, a player who joins or rejoins with another key gives it to the room, and everyone in it gets the new key. The same goes for a room opened with a key that has no results: it may be one the server made up for an earlier room. If the results can't be read, the key stays. A room made with "Create a new room" also keeps its key, because its link may already be shared. The host stays the same. Two keys without results can replace each other this way, for example when a player reconnects with the old one. We accept that, because keeping the first one could refuse the group's real key. Once the key has results it is kept: a joiner with another key joins and takes the room's key.
- What a guessed code still gives: if the room is open, joining it and seeing what it shows, the group's stats included. The page also gets the key, so that person can open the group's history later. We accept this, because friends who join by code alone should belong to the group too.
- *Alternative: accounts.* Out of proportion for a game among friends.
- *Alternative: the room code as the group.* Simpler, but anyone could read a group's names by trying codes, and a new random code could land on another group's history.

### D6. Turso over HTTPS, behind a small interface
- `StatsStore` has `load` and `save`, with three versions: Turso, a JSON file for local play, and memory.
- Turso's HTTP API needs only `fetch`. Its free plan needs no card (checked 2026-12-23).
- A game is saved with one `INSERT OR IGNORE`, so it is stored completely or not at all, and a retry adds nothing twice.
- *Alternative: Render's disk.* Not available on the free plan.

### D7. Database problems never stop a game
- Saving is tried three times, then again with the room's next game. Requests stop after 5 seconds.
- While results aren't safe, `stats.saved` is false and the page says the stats may be lost.

## Risks / Trade-offs

- **[Someone with the link]** → The link opens the group's names and stats, so it is as private as the group keeps it.
- **[Typing the code on a new device]** → Without the link the page shows no names, and says to open the group's link. If the room is open, joining it gives the key anyway.
- **[A guesser joins an open room]** → They get the group's key, so they can see its names and stats later too. Accepted for a game among friends.
- **[Someone opens the code first without the link]** → The group's key replaces theirs when a group member joins, as long as no game has finished there yet (D5).
- **[A random code starts a new group]** → The form says to use the same link every time, and offers the last room.
- **[Two people with the same nickname]** → Their stats are added together, as the group sees one name.
