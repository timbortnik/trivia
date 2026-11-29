# Design

## Context

- **Codes:** rooms are created only by `create`. `newCode` picks a random 4-letter code from `CODE_LETTERS` (`ABCDEFGHJKLMNPQRSTUVWXYZ`, with no I or O) that no existing room uses.
- **Joining:** `join {code, nickname}` looks the code up case-insensitively, and answers `room_not_found` when nothing matches. This is in `server/game.ts`.
- **Rejoining:** `rejoin {code, token}` also answers `room_not_found` when the room, or a player with that token, is gone.
- **The page today:** on that rejoin failure, `client/app.ts` clears the code from the form and the URL, then says "Room X no longer exists. Enter a nickname to create a new room."
- **Room lifetime:** rooms live only in memory. They're deleted 10 minutes after the last player leaves (`ROOM_IDLE_MS`), and lost whenever Render sleeps or restarts the server.

See proposal.md for the motivation and the spec delta for the behavior.

## Goals / Non-Goals

**Goals:**
- A room code or link works whenever someone uses it, with no storage.
- No protocol change, so the deployed client and server stay compatible during the rollout.

**Non-Goals:**
- Keeping players, scores or the game in progress across a restart. A game interrupted by a restart is still lost, and the link just opens a fresh lobby.
- Reserving codes. A code is only "taken" while its room exists.

## Decisions

### D1. The server reopens rooms inside `join`
- **The behavior:** when `joinRoom` finds no room for a valid code, it opens one with that code and the visitor as host, with the same checks and room setup as `createRoom`. Invalid nickname is checked first, then the room limit.
- **Implementation:** that setup becomes one internal function `openRoom(lobby, code, name, now)`. `createRoom` calls it with `newCode(lobby)`, and `joinRoom` calls it with the normalized code.
- **Result:** reopening and creating produce the same room. The visitor gets `joined` with the code and their token, and `state` shows the lobby with them as host.

*Alternatives:*
- **A new `open` message, or a flag on `join`:** this would change the protocol, and with reopening on typed codes and links alike there's nothing to tell apart.
- **Reopening on `rejoin`:** a rejoin carries a token for the old room but no nickname, so it can't create a player. The client falls back to `join` instead (D4).

### D2. Code validation
- **The rule:** after trimming and uppercasing, a code must be exactly 4 letters A–Z. Anything else gets `room_not_found` with the message "Room AB1D does not exist. Room codes are 4 letters."
- **Why it's wider than `CODE_LETTERS`:** codes the server generates still come from `CODE_LETTERS`, without I and O, which are easy to misread as 1 and 0 when a code is read aloud. But a code someone chose for a link, like CORE, must work when joining.
- *Update 2026-11-29:* this rule originally used `CODE_LETTERS`, so `?room=CORE` was refused after shipping. It was widened to A–Z for joining, while generation was left unchanged.
- **Why `room_not_found`:** no room can have that code, and keeping the existing error code means no protocol change. The client already shows `message` for any error.
- **Rooms that already exist:** they're looked up exactly as before, so joining an existing room behaves identically.

### D3. Reopening respects the room limit
Reopening a room is creating one. At `MAX_ROOMS` (100), `join` with an unused code answers `server_full`, as `create` does.

### D4. The client keeps the code after a failed rejoin
When a stored token's rejoin answers `room_not_found`, the page:
- forgets the token, as it does today;
- keeps the code in the form and `?room=CODE` in the URL;
- shows "Room CODE closed while it was empty. Enter a nickname and press Join to open it again.", and focuses the nickname box.

The player presses Join, and D1 reopens the room. No other client change is needed. A fresh visitor with the link already gets the join form with the code filled in, and their `join` reopens the room.

### D5. A reopened room starts fresh
It has no memory of the old room: no players, and no list of previous questions to avoid repeating. That's correct, because nothing from an empty room is worth keeping, and the old room's state is gone after a restart anyway.

## Risks / Trade-offs

- **[A typo opens an empty room: ABDC instead of ABCD]**
  - You accepted this when choosing to reopen from typed codes as well as links.
  - The lobby shows the code, so the person can spot the mistake and leave. The empty room is deleted after 10 minutes.
- **[A random new room takes a deleted room's code, so an old link leads into strangers' lobby]**
  - Codes come from 24⁴ = 331,776, with at most 100 rooms, so a new room hits a specific old code with odds of about 1 in 331,776.
  - Accepted. Joining shows the other players, so it's obvious.
- **[Anyone can open rooms with codes they choose]** → Anyone could already create rooms. The 100-room limit and the 10-minute cleanup still bound the cost, so this is no new exposure.
- **[Two people open the same unused link at the same moment]** → The server handles messages one at a time. The first `join` opens the room, the second joins it, and the first becomes host.

## Migration Plan

1. Ship both sides in one push to `main`. That restarts the Render server and redeploys Pages, so do it when nobody is playing.
2. There are no ordering constraints, since the protocol doesn't change:
   - an old page with a new server can reopen rooms by joining, though a failed rejoin still clears its code until it reloads;
   - a new page with an old server just gets `room_not_found` as before.
3. To roll back, revert the commit.
