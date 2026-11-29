# Proposal

## Why

The server never removes a player from a room, and a nickname stays taken by its disconnected player.
- **Ghosts in the lobby:** someone who closed the tab stays in the lobby's player list, marked disconnected, until the room is deleted.
- **No way back without the token:** a player who returns on another device, in another browser, or after the browser lost its stored data has no token. Joining with their own nickname is refused as "taken" by their own disconnected player.
- **The client gets in the way, too:**
  - Pressing Join for a room the device already has a token for sends a plain join, which is refused as "taken" by the device's own player.
  - The nickname must be typed again for every room.
  - After a failed rejoin, the client says the room "closed while it was empty". That's wrong once a player can be removed from a room that still exists.

## What Changes

- **Away players leave the lobby.** In the lobby, a player who has been disconnected for 60 seconds is removed from the room. During a game (question, reveal, final), disconnected players keep their place and score as today. When Play again returns the room to the lobby, players who have been away for 60 seconds are removed then. The host is never removed while still host. Once someone else is connected, the host role passes on after 15 seconds, as today.
- **A returning player takes back their nickname.** Joining with the nickname of a player who has been disconnected for 60 seconds or more takes over that player:
  - It's the same player, with the same nickname, score and host role.
  - The player is connected again and gets a new token. The old token stops working.
  - It works even when the room is full, because no player is added.

  A nickname whose player is connected, or has been disconnected for under 60 seconds, is still refused as taken.
- **Join uses a saved token first.** When a visitor presses Join for a room the device holds a token for, the client rejoins with the token. Only if the token is no longer valid does it join with the entered nickname.
- **The nickname is remembered.**
  - The client saves the last nickname the server accepted in `localStorage` (key `trivia:nickname`), and fills it into the nickname field when the page loads, if the field is empty.
  - A refused nickname isn't saved.
  - If storage is blocked, the game works as today, without the prefill.
- **A clearer message after a failed rejoin:** "You're no longer in room CODE. Press Join to go back in.", or "Enter a nickname and press Join to go back in." when the field is empty. It replaces "Room CODE closed while it was empty. … Join to open it again.", because a failed rejoin can now mean the player was removed, not only that the room is gone. As today, the code stays in the form, and Join opens the room again if it's gone.
- **A new setting:** `PLAYER_AWAY_MS`, 60 000 ms by default.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `game-rooms`:
  - **Nicknames:** a nickname is unique among players who aren't away.
  - **Connected status:** players who are away are removed in the lobby.
  - **Player identity survives reconnects:** Join tries the saved token first; a token stops working after removal or takeover; the message after a failed rejoin changes.
  - **Two new requirements:** Taking over an away player, and Remembered nickname.

## Impact

- **Server:**
  - `server/game.ts`: a player's disconnect time, removal in the lobby (on its own timer, through `nextWake` and `tick`), and takeover in `joinRoom`.
  - `server/config.ts`: the new setting.
  - `server/net.ts` and the wire protocol don't change.
- **Client:** `client/app.ts`, for Join with a saved token, the remembered nickname and the new message.
- **Tests:**
  - unit tests in `test/rooms.test.ts`;
  - one network test, for takeover over a real connection;
  - browser test steps for takeover, the remembered nickname, Join with a saved token, and the new message.
- **Docs:** the README's description of rooms.
- **Deployment:** server files change, so Render redeploys and restarts the server. Rooms in memory are lost, but their codes and links reopen them. Ship when nobody is playing. The page redeploys too.
- **Archive order:** the `game-rooms` changes build on `add-multiplayer-trivia`, which defines these requirements, so archive that change first, then `reopen-rooms-from-links`, then this one.
