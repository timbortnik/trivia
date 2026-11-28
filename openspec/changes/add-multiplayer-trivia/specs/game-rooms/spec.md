# Spec Delta

## Purpose

Lets a group of remote players gather in a shared, short-lived room identified by a code they can pass around, without accounts.

## ADDED Requirements

### Requirement: Create a room
The system SHALL let any visitor create a room. Each room SHALL get a 4-letter code that is unique among existing rooms and uses only uppercase letters that are hard to confuse (no I or O). The creator SHALL join the room as its host.

#### Scenario: Visitor creates a room
- **WHEN** a visitor submits a nickname and chooses to create a room
- **THEN** the system creates a room with a new 4-letter code
- **AND** the visitor becomes a player in that room with the host role
- **AND** the room is in the lobby phase

#### Scenario: Room limit reached
- **WHEN** a visitor tries to create a room while 100 rooms already exist
- **THEN** the system refuses with an error saying the server is full
- **AND** no room is created

### Requirement: Join a room by code or link
The system SHALL let a visitor join an existing room by entering its code, or by opening a link that contains the code. Codes SHALL be matched case-insensitively.

#### Scenario: Join by code
- **WHEN** a visitor enters code `abcd` and a nickname, and room `ABCD` exists
- **THEN** the visitor becomes a player in room `ABCD`

#### Scenario: Join by link
- **WHEN** a visitor opens the room link for `ABCD`
- **THEN** the join form appears with the code already filled in, asking only for a nickname

#### Scenario: Unknown code
- **WHEN** a visitor enters a code that matches no room
- **THEN** the system refuses with an error saying the room does not exist

### Requirement: Nicknames
The system SHALL require a nickname of 1–20 characters after trimming whitespace. A nickname SHALL be unique within its room, compared case-insensitively.

#### Scenario: Duplicate nickname
- **WHEN** a visitor tries to join room `ABCD` as `Alice` while a player named `alice` is in it
- **THEN** the system refuses with an error saying the nickname is taken

#### Scenario: Blank nickname
- **WHEN** a visitor submits a nickname made only of whitespace
- **THEN** the system refuses with an error saying a nickname is required

### Requirement: Room capacity
The system SHALL allow at most 20 players in a room.

#### Scenario: Room is full
- **WHEN** a visitor tries to join a room that has 20 players
- **THEN** the system refuses with an error saying the room is full

### Requirement: Player identity survives reconnects
The system SHALL give each player a secret token when they join. The client SHALL store it on the device. A player who comes back with a valid token SHALL rejoin as the same player, keeping nickname, score and host role. The token SHALL never be shown to other players.

#### Scenario: Page refresh
- **WHEN** a player refreshes the page during a game
- **THEN** they rejoin as the same player with the same score, without entering their nickname again

#### Scenario: Token stays private
- **WHEN** any client receives room state
- **THEN** that state contains no player's secret token

### Requirement: Connected status
The system SHALL show every player in a room whether each other player is currently connected. A disconnected player SHALL keep their place and score.

#### Scenario: Player drops
- **WHEN** a player's connection is lost
- **THEN** the other players see that player marked as disconnected
- **AND** the player keeps their score

### Requirement: Host handover
The host role SHALL pass to the connected player who joined earliest if the host has been disconnected for 15 seconds. A returning former host SHALL rejoin as a regular player.

#### Scenario: Host leaves the lobby
- **WHEN** the host has been disconnected for 15 seconds and two other players are connected
- **THEN** the host role moves to whichever of them joined earlier

### Requirement: Room cleanup
The system SHALL delete a room once no players have been connected to it for 10 minutes.

#### Scenario: Abandoned room
- **WHEN** a room has had no connected players for 10 minutes
- **THEN** the room is deleted and its code can be reused

#### Scenario: Rejoining a deleted room
- **WHEN** a client tries to rejoin a room that no longer exists, for example after a server restart
- **THEN** the system tells the client the room no longer exists
- **AND** the client offers to create a new room
