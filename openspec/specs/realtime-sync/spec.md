# realtime-sync Specification

## Purpose

Keeps every player's screen in step with the server's view of the room over connections that work from behind NATs and firewalls, and recovers cleanly when a connection drops.

## Requirements

### Requirement: Client-initiated connections
The browser client SHALL be served over HTTPS from a static host. Its live connection to the game server SHALL use secure WebSocket on port 443 at the server's own address. All connections SHALL be opened by the client; the system SHALL never need an incoming connection to a player's device.

#### Scenario: Player behind a home router
- **WHEN** a player behind NAT and a firewall that allows outbound HTTPS opens the game link
- **THEN** the page loads and the live connection succeeds without any network setup

### Requirement: Versioned room snapshots
After every change to a room, the server SHALL send each connected player in that room the full current room state, tagged with a version number that increases with every change. Clients SHALL show the snapshot with the highest version they have received and SHALL discard older ones.

#### Scenario: State change
- **WHEN** a player answers and the room's state changes
- **THEN** every connected player in the room receives a snapshot with a higher version than the previous one

#### Scenario: Out-of-date snapshot
- **WHEN** a client that is showing version 42 receives version 41
- **THEN** the client keeps showing version 42

### Requirement: Snapshot on join
The server SHALL send a player the current snapshot as soon as they join or rejoin a room. That snapshot alone SHALL be enough to show the correct screen.

#### Scenario: Rejoin mid-reveal
- **WHEN** a player reconnects while the room is in the reveal phase
- **THEN** they immediately see the reveal screen with the current standings

### Requirement: Answers stay secret until the reveal
While a question is open, snapshots SHALL NOT contain the correct option or which option any player chose. They SHALL show only which players have answered. Both SHALL be included once the reveal begins.

#### Scenario: Inspecting traffic during a question
- **WHEN** a player inspects the messages their browser receives while a question is open
- **THEN** they find neither the correct option nor any other player's choice

#### Scenario: Reveal
- **WHEN** the room moves to the reveal phase
- **THEN** snapshots include the correct option and every player's choice for that question

### Requirement: Countdown uses server time
Every snapshot SHALL include the server's current time. Clients SHALL draw countdowns from the phase deadline adjusted by the gap between server and device clocks, so that a wrong device clock does not change the countdown.

#### Scenario: Device clock is 30 seconds fast
- **WHEN** a player whose device clock is 30 seconds ahead receives a question with 20 seconds left
- **THEN** their countdown shows about 20 seconds, not about -10

### Requirement: Heartbeat
The server SHALL check each connection every 25 seconds. A connection that does not respond to one check before the next SHALL be closed, and its player marked disconnected. The checks also stop routers from dropping connections that look idle.

#### Scenario: Silent dead connection
- **WHEN** a player's device loses network without closing the connection, and misses a heartbeat check
- **THEN** within about 50 seconds the server closes the connection and other players see that player as disconnected

### Requirement: Automatic reconnection
When the live connection drops, the client SHALL show that it is reconnecting and retry automatically, waiting 1 s, 2 s, 4 s and so on between attempts, up to 10 s. When a connection succeeds, it SHALL rejoin with the stored player token.

#### Scenario: Network switch
- **WHEN** a player's phone switches from Wi-Fi to mobile data during a game
- **THEN** the client shows a reconnecting notice, reconnects and resumes the game as the same player

### Requirement: Server wake-up notice
If the client cannot reach the game server when the page loads, it SHALL say that the game server is starting and may take up to a minute. It SHALL keep retrying as described under automatic reconnection. The join and create form SHALL stay usable meanwhile, and SHALL be submitted once the connection succeeds.

#### Scenario: Cold start
- **WHEN** a visitor opens the game page while the game server is asleep
- **THEN** the page loads immediately and shows that the game server is starting
- **AND** the visitor can enter a nickname and choose create or join while waiting
- **AND** the request is sent as soon as the connection succeeds

### Requirement: One live connection per player
If a player connects again with the same token while an earlier connection is still open, the server SHALL close the earlier connection and keep the new one.

#### Scenario: Second tab
- **WHEN** a player opens the game in a second tab on the same device
- **THEN** the first tab's connection is closed and the first tab tells the player the game is open elsewhere

### Requirement: Invalid messages are rejected
The server SHALL reject messages that are not valid JSON, have an unknown type or are missing required fields. It SHALL reply with an error naming the problem and leave the room's state unchanged. A message larger than 4 KB SHALL close the connection with WebSocket close code 1009 (message too big). Refused requests, such as joining a full room, SHALL also get an error with a readable reason.

#### Scenario: Malformed message
- **WHEN** a client sends text that is not valid JSON
- **THEN** the server replies with an error saying the message is malformed
- **AND** no room's state changes
