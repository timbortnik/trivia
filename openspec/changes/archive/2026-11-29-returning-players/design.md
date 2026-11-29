# Design

## Context

See proposal.md (Why). The current code:
- **`server/game.ts`:**
  - A `Player` has `connected` but no record of when it disconnected.
  - `disconnect` sets `connected = false` and, for the host, `room.hostLostAt`.
  - `joinRoom` checks, in order: that the room exists (otherwise it opens a new room), the nickname's format, that the room isn't full, and that no player in the room has the nickname, whether connected or not.
  - `rejoinRoom` finds the player by token.
  - All timed work goes through `nextWake(room)` (the earliest due time) and `tick(room, now)`. `net.ts` keeps one timer per room.
- **`server/net.ts`:** keys connections by room code and player id. It answers every successful create, join or rejoin with `joined` (code, player id, token), followed by state.
- **`client/app.ts`:**
  - **On connecting:** if the room code in the URL has a stored token (`trivia:token:<CODE>`), it sends `rejoin`; otherwise it sends the queued create or join.
  - **Join:** the home form sends `create` or `join`.
  - **A failed rejoin:** forgets the token and shows "Room CODE closed while it was empty. … Join to open it again."
  - **Storage:** three small functions read, write and remove tokens, each guarding against blocked storage.

## Goals / Non-Goals

**Goals:**
- One rule decides whether a player is away (D1). Removal and takeover both use it.
- No change to the wire protocol or to `net.ts`.
- Every rule is testable as a plain function, without sockets or timers.

**Non-Goals:**
- Removing disconnected players during a game.
- Accounts, or any proof of identity beyond the token.
- Changing how long a host has before the role moves on (15 s) or how long an empty room lives (10 min).

## Decisions

### D1. One rule for "away"
- **Recording the time:** `Player` gets `disconnectedAt: number | null`. `disconnect` sets it; a rejoin or a takeover clears it.
- **The rule:** a player is away when they're disconnected and `now - disconnectedAt >= PLAYER_AWAY_MS`.
- **The setting:** `PLAYER_AWAY_MS` is a new config value, 60 000 by default, next to `HOST_GRACE_MS` and `ROOM_IDLE_MS`.
- **When the clock starts:** the time counts from when the server notices the drop. A closed tab is noticed at once. A connection that dies silently is noticed by the heartbeat within about 50 s (realtime-sync spec).

*Alternative:* count from the last message received from the player. That would treat a quiet but connected player as gone.

### D2. Removal in the lobby runs on the room's timer
- **What it does:** `removeAwayPlayers(room, now)` does nothing outside the lobby. In the lobby, it deletes every away player except the host, and increases the room version if it removed anyone.
- **When it runs:**
  - from `tick`, after the host handover check, so a host who was replaced is by then a regular player;
  - at the end of `playAgain`, which returns the room to the lobby.
- **Scheduling:** in the lobby, `nextWake` also considers `disconnectedAt + PLAYER_AWAY_MS` for each disconnected player who isn't the host. `net.ts` needs no change.
- **Removal doesn't wait for an audience:** it happens when it's due, even if nobody is connected. That keeps the rule simple. Whoever comes back after 60 s rejoins through Join (D5), which costs one press, with the nickname already filled in (D6).
- **Why the host is never removed:** once someone else is connected, the role moves after 15 s, so a host who left becomes a regular player and is removed at their 60 s mark. With nobody connected, the host stays, and the room is deleted after 10 minutes, as today.

*Alternatives:*
- **One timer per player:** it breaks the one-timer-per-room pattern that `nextWake` and `tick` give us.
- **Removing in every phase:** players would lose their scores mid-game, which the spec forbids.
- **Removing only while someone is connected:** the first player to come back would trigger the removals anyway, so nobody gains anything from it.

### D3. Takeover inside `joinRoom`
- **The new order of checks:** the room exists, the nickname's format, a player with the same nickname (compared case-insensitively), then that the room isn't full.
- **When the nickname is in use:**
  - If its player is connected, or disconnected but not yet away, the join is refused with `nickname_taken`, as today.
  - If its player is away, the join takes over that player. The player gets a new token from `randomUUID()` and comes back through the same steps as a rejoin (D4).
- **The full-room check comes after the nickname check,** so a takeover works in a full room.
- **The player keeps their original nickname,** including its capitalisation.
- **`net.ts` sends `joined`** with the same player id and the new token. Connections are keyed by player id, so everything else behaves as for a rejoin.

*Alternatives:*
- **Keeping the old token:** whoever still holds it, perhaps on someone else's device, could keep acting as the player. A new token makes the takeover final.
- **A new `takeover` message:** it would add protocol surface for something a join already expresses.

### D4. One way back into a room
`rejoinRoom` and takeover share a helper, `bringBack(room, player, now)`. It sets `connected = true` and `disconnectedAt = null`, clears `hostLostAt` if the player is the host, and runs the existing `playerConnected` bookkeeping. That bookkeeping clears `emptySince`, increases the version and checks the host handover.

### D5. Client: Join tries the saved token first
- **The intercept:** one function, `enterRoom(msg)`, sends what the player chose, from the form or from the queue in `onOpen`. For a `join` whose code has a stored token, it sends `rejoin` with that token instead, and remembers the join in `rejoinFallback`.
- **If that rejoin fails:** `onError` forgets the token and sends the remembered join, without showing a message. The player pressed Join, so joining is what they asked for.
- **If the connection drops while that rejoin is waiting:** `onClose` puts the join back in the queue, the same as a lost join today, so the intent survives the reconnect.
- **An automatic rejoin (`onOpen`, with no fallback) that fails** shows the new message: "You're no longer in room CODE. Press Join to go back in.", or "Enter a nickname and press Join to go back in." when the field is empty. It uses the same neutral info box and the same focus rules as the message it replaces. The server's reply is the same for a missing room and for a missing player, so one message covers both. In both cases, Join gets the player back in.

*Alternative:* have the server tell a missing room apart from a missing player, with a new error code, and keep the "closed while it was empty" message for the first. That's more protocol for a difference the player doesn't need: what they do next is the same.

### D6. Client: the remembered nickname
- **Writing it:** in `onJoined`, when the request that was answered was a `create` or `join`, the client saves that request's nickname, trimmed, under `trivia:nickname`. A rejoin doesn't change the nickname, and a refused request never reaches `onJoined`, so neither writes anything.
- **Reading it:** at start-up, if the nickname field is empty (browser autofill may have filled it), the client fills it from storage.
- **One set of storage helpers:** the guarded storage functions become `readStored`, `writeStored` and `removeStored`, each taking a key, and both tokens and the nickname use them. Blocked storage keeps working as today: a warning in the console, and no prefill.

### D7. Tests
- **Unit tests (`test/rooms.test.ts`):**
  - removal at 60 s and not before;
  - never the host;
  - removal after Play again;
  - nobody removed during a question or the final results;
  - `nextWake` in the lobby;
  - takeover: same id and score, a new token, the old token refused, works in a full room;
  - `nickname_taken` before 60 s and while connected.
- **A network test:** a takeover over a real WebSocket. `joined` carries the same player id with a new token, and the old token's rejoin is refused.
- **The browser test** starts its server with `PLAYER_AWAY_MS: 2000`, and:
  - **takeover:** during the final results, Bob's page closes. After the away time, a fresh browser context opens the link and joins as `bob`. It sees the final results with Bob's score, and Alice sees one Bob, connected.
  - **the second-tab step:** it opens the plain home page instead of the link, checks that the nickname is prefilled, types the code and presses Join. That covers D5 and D6, and the first tab is still replaced.
  - **the server-restart step:** it expects the new message.

## Risks / Trade-offs

- **[Anyone who knows an away player's nickname can take them over]** → It's a game among friends with no accounts, by design. The 60 s wait means a refresh or a short drop can't be taken over. The old token stops working, so the takeover is visible: the old device is told it's no longer in the room.
- **[A silent drop is noticed up to about 50 s late]** → "Away" can start up to about 110 s after the real loss. That's acceptable for a lobby list and a takeover.
- **[The old device after a takeover]** → Its rejoin fails, and it shows "You're no longer in room CODE". Pressing Join with the same nickname is refused as taken, because the nickname belongs to the connected player. That's correct.
- **[The browser test's short away time could remove players during other steps]** → Removal happens only in the lobby. The test's lobby steps either have every player connected or have just restarted the server.
- **[Shipping restarts the server]** → `server/` changes, so Render redeploys. Rooms in memory are lost, but their codes and links reopen them. Ship when nobody is playing.

## Migration Plan

1. Ship by pushing to `main` when nobody is playing. Render redeploys the server, and Pages redeploys the page.
2. No data migrates: rooms live only in memory, and a token from before the restart fails as it does today, with the new message.
3. To roll back, revert the commit and push. That restarts the server again.
