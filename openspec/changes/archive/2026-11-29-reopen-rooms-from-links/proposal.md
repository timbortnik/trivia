# Proposal

## Why

A room lives only in the server's memory. It's deleted 10 minutes after its last player leaves, and every room is lost when Render puts the free server to sleep (after 15 minutes without traffic) or restarts it. So a link shared in the morning for a game in the evening leads to "Room ABCD no longer exists", and someone has to create a new room and share a new link. An empty room holds nothing worth keeping: no game has started and no scores exist. So the link can simply bring the room back, without storing anything.

## What Changes

- Joining a room code that isn't in use opens a fresh room with that code, and the person joining becomes its host. This happens whether the code comes from a shared link or is typed into the Room code box.
- Any 4 letters A–Z work when joining, including I and O, so a room can have a memorable code someone chose, like CORE. Codes the server generates for Create a new room still avoid I and O.
- Anything that isn't exactly 4 letters A–Z (such as `AB1D`) is still refused with `room_not_found`, with a message saying what a room code looks like.
- The 100-room limit still applies. Opening a room when it's reached is refused with `server_full`, as creating one is.
- Rejoining with a saved token still fails for a room that's gone, because a token belongs to the old room. The page then keeps the code and the link, and tells the player to press Join to open the room again. Today it clears both and offers to create a new room.
- **BREAKING (behavior):** a typed code that matches no room no longer gives an error. A typo, such as ABDC instead of ABCD, opens a new empty room, and its creator is alone in it. This was chosen on purpose, over reopening only from links.

No protocol changes: the client keeps sending `join`, and the server answers with the usual `joined` and `state`.

Out of scope: keeping rooms, players or scores across restarts, which would need storage that the free plan doesn't have.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `game-rooms`:
  - **Join a room by code or link:** an unknown valid code opens a room instead of failing. Invalid codes and the room limit are refused.
  - **Room cleanup:** after a failed rejoin, the client keeps the code and offers to reopen the room, instead of offering a new one.

  The capability is defined in the unarchived change `add-multiplayer-trivia`, so that change must be archived first.

## Impact

- **Server:** in `server/game.ts`, `joinRoom` opens a missing room when the code is valid, sharing room setup with `createRoom`. `rejoinRoom` and the error codes don't change.
- **Client:** in `client/app.ts`, a failed rejoin keeps the code in the form and in the URL, with a new message.
- **Tests:**
  - `test/rooms.test.ts` and `test/net.test.ts`: the unknown-code tests become reopen tests, with new cases for invalid codes and the room limit.
  - The browser test: the server-restart step now expects the code to be kept, and joining to reopen the room. A new step opens a link to an unused code.
- **Docs:** the README describes links that keep working.
- **Deployment:** both server and client change, so shipping restarts the Render server and redeploys Pages. Ship when nobody is playing.
