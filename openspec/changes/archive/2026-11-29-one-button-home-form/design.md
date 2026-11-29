# Design

## Context

- **The form:** in `client/index.html`, the home form `#home-form` has a nickname field, a code field `#code` (maxlength 4), a primary submit `#join-btn`, a separator `.or`, and a second submit `#create-btn`.
- **Submitting:** `onHomeSubmit` in `client/app.ts` reads which button submitted the form (`event.submitter.value`). It sends `create`, or `join` with the code. If Join is pressed with an empty code, it shows "Enter a room code to join, or create a new room."
- **Messages:** go into `#error` (`.error`, red, `role="alert"`). The yellow `#notice` box is for connection state, such as waking up and reconnecting.
- **The rejoin failure:** in `onError`, a failed rejoin with `room_not_found` shows "Room CODE closed while it was empty…" through `showError`.
- **The server:** `create` gets a random code without I or O, and `join` with any 4 letters A–Z joins or reopens that room (`reopen-rooms-from-links`).

## Goals / Non-Goals

**Goals:** one obvious action whose label says exactly what will happen, and calm wording when a room has closed.

**Non-Goals:**
- Server, protocol or validation changes.
- Changing the code field's input rules.
- Changing the other screens.

## Decisions

### D1. One submit button, `#enter-btn`, labelled from the code field
- **The markup:** `#join-btn`, `.or` and `#create-btn` are replaced by one primary submit button, `#enter-btn`.
- **The label:** a function `updateEnterLabel()` sets it from `#code`, trimmed and uppercased.
  - Empty: **Create a new room**.
  - Otherwise: **Join room** followed by the code, for example **Join room EZQB**.
- **When it runs:**
  - on every `input` event of `#code`;
  - in `renderHome()`;
  - whenever the page sets the code itself (from the `?room=` link, or after a failed rejoin).

A partial code such as `EZ` reads **Join room EZ**. The server then refuses it with "Room EZ does not exist. Room codes are 4 letters.", the same message a typed invalid code gets today.

*Alternatives:*
- **Keep two buttons with new labels:** simpler, but it keeps the false choice between joining and creating.
- **One fixed label such as "Play":** it hides whether you'll create a room or join one.
- **Keep the `join-btn` id:** less churn in the tests, but the id would mislabel a button that also creates.

### D2. Submitting sends `create` or `join` from the code field
`onHomeSubmit` sends `create` when the trimmed code is empty, and `join` with the code otherwise. It no longer looks at `event.submitter`. The empty-code error message is removed, since it can't happen any more.

### D3. A hint under the code field
`<p id="code-hint" class="hint">Leave empty for a new room with a random code.</p>` goes right after `#code`, in muted text. It's tied to the field with `aria-describedby`.

### D4. Informational messages in a neutral style
- **The element:** a new `<p id="info" class="info" role="status" hidden>` next to `#error`, styled with the existing `--surface`, `--border` and `--text` tokens. It works in light and dark themes with no new colors.
- **The functions:** `showInfo(text)` fills it. `clearError()` clears both `#error` and `#info`, and each of the two show functions hides the other element.
- **What uses it:** only the closed-room message (from `onError`), which reads "Room CODE closed while it was empty. Press Join to open it again."
  - If the nickname field is empty, the second sentence is "Enter a nickname and press Join to open it again." and the nickname field gets focus.
  - Otherwise the button gets focus.

Errors keep `#error` and `role="alert"`.

## Risks / Trade-offs

- **[Someone who wants a fresh random room arrives by link]** → They clear the code field, and the label turns into **Create a new room**. The hint says so.
- **[Screen readers announce label changes on every keystroke]** → The button has no live region, so its label is read only when focused. The code field's hint carries the explanation.
- **[A cached old page next to the new one]** → There's no protocol change, so both work.

## Migration Plan

1. Ship by pushing to `main`. The Pages workflow redeploys the page. `client/` and `test/` aren't in Render's build filter, so the server isn't restarted.
2. To roll back, revert the commit, and Pages redeploys the old page.
