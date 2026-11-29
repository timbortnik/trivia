# Proposal

## Why

Since `reopen-rooms-from-links`, joining an unused room code opens that room. So the home form's two buttons, **Join room** and **Create a new room**, now differ only in who picks the code: you, or the server at random. Showing them as two separate choices is confusing, especially when a link's room has closed and the page says to press Join to open it, with a Create button right below. The "closed while it was empty" message also uses the red error style, though nothing went wrong.

## What Changes

- **One submit button** replaces the two, and its label follows the room code field:
  - **Code field empty:** the button reads **Create a new room** and sends `create`, so the server picks a random code.
  - **Code field filled:** the button reads **Join room ABCD** and sends `join`, which joins the room or reopens it.

  The "or" separator goes.
- **A hint under the code field:** "Leave empty for a new room with a random code."
- **The closed-room message moves to a neutral info style** instead of the red error box, and is shorter: "Room ABCD closed while it was empty. Press Join to open it again." If the nickname field is empty, it says "Enter a nickname and press Join to open it again."
- **An unreachable error goes:** "Enter a room code to join, or create a new room." can no longer happen, so it's removed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. The `game-rooms` requirements still hold as written:
- **Create a room:** "submits a nickname and chooses to create a room" is now "leaves the code empty and presses Create".
- **Join by link:** the form appears "with the code already filled in, asking only for a nickname".
- **Rejoining a deleted room:** "keeps the room code, and offers to open the room again by joining".

This change is presentation only, so the change sets `skip_specs: true`.

## Impact

- **Client:** `client/index.html` gets one button, the hint and an info message element. `client/style.css` gets the hint and info styles, in light and dark themes. In `client/app.ts`, the button label follows the code field, and submitting sends `create` or `join` depending on it. The closed-room message is shown as information.
- **Tests:** the browser test clicks the single button, checks its label in both states, and expects the closed-room message in the info style.
- **No server, protocol or data change.** Shipping redeploys only the page through Pages. The Render server doesn't restart, so games in progress aren't interrupted.
