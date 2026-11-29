# Spec Delta

## MODIFIED Requirements

### Requirement: Nicknames
The system SHALL require a nickname of 1–20 characters after trimming whitespace. A nickname SHALL be unique within its room, compared case-insensitively. The one exception: joining with the nickname of a player who has been disconnected for 60 seconds or more takes over that player, as described under Taking over an away player.

#### Scenario: Duplicate nickname
- **WHEN** a visitor tries to join room `ABCD` as `Alice` while a connected player named `alice` is in it
- **THEN** the system refuses with an error saying the nickname is taken

#### Scenario: Nickname of a player who only just dropped
- **WHEN** a visitor tries to join room `ABCD` as `Alice` while the player `alice` has been disconnected for 30 seconds
- **THEN** the system refuses with an error saying the nickname is taken
- **AND** the player `alice` is unchanged

#### Scenario: Blank nickname
- **WHEN** a visitor submits a nickname made only of whitespace
- **THEN** the system refuses with an error saying a nickname is required

### Requirement: Player identity survives reconnects
The system SHALL give each player a secret token when they join. The client SHALL store it on the device. A player who comes back with a valid token SHALL rejoin as the same player, keeping nickname, score and host role. The token SHALL never be shown to other players. A token SHALL stop being valid once its player is removed from the room or taken over. When a visitor joins a room the device holds a token for, the client SHALL rejoin with the token first, and join with the entered nickname only if the token is no longer valid. When an automatic rejoin fails, the client SHALL keep the room code and say that the player is no longer in the room and can join it again.

#### Scenario: Page refresh
- **WHEN** a player refreshes the page during a game
- **THEN** they rejoin as the same player with the same score, without entering their nickname again

#### Scenario: Token stays private
- **WHEN** any client receives room state
- **THEN** that state contains no player's secret token

#### Scenario: Joining a room the device is already in
- **WHEN** a player of room `ABCD` whose device holds a valid token for it opens the home page, enters code `ABCD` and their nickname, and presses Join
- **THEN** they rejoin as the same player, with the same score
- **AND** they are not refused because their own nickname is taken

#### Scenario: Joining with a token that is no longer valid
- **WHEN** a visitor presses Join for room `ABCD` with nickname `Bob`, and the device's token for `ABCD` is no longer valid
- **THEN** the client forgets that token and joins room `ABCD` as `Bob`

#### Scenario: Automatic rejoin fails
- **WHEN** a player's device tries to rejoin room `ABCD` automatically, for example on page load or after reconnecting, and its token is no longer valid
- **THEN** the client shows the home form with code `ABCD` kept
- **AND** it says the player is no longer in room `ABCD` and can press Join to go back in, asking for a nickname first if the field is empty

### Requirement: Connected status
The system SHALL show every player in a room whether each other player is currently connected. A disconnected player SHALL keep their place and score, except in the lobby: there, a player who has been disconnected for 60 seconds SHALL be removed from the room, unless they are the host.

#### Scenario: Player drops
- **WHEN** a player's connection is lost
- **THEN** the other players see that player marked as disconnected
- **AND** the player keeps their score

#### Scenario: Away player leaves the lobby
- **WHEN** room `ABCD` is in the lobby and player `Bob`, who isn't the host, has been disconnected for 60 seconds
- **THEN** `Bob` is removed from the room, and the other players no longer see him in the player list

#### Scenario: Short drop in the lobby
- **WHEN** player `Bob` reconnects to a room in the lobby 30 seconds after his connection was lost
- **THEN** he is still in the room as the same player

#### Scenario: Away during a game
- **WHEN** a game is in progress and player `Bob` has been disconnected for 5 minutes
- **THEN** `Bob` is still in the room, marked as disconnected, with his score

#### Scenario: Back to the lobby
- **WHEN** the host chooses Play again, which returns the room to the lobby, while player `Bob` has been disconnected for 60 seconds or more
- **THEN** `Bob` is removed from the room

#### Scenario: Host with nobody to take over
- **WHEN** room `ABCD` is in the lobby, its host has been disconnected for 60 seconds, and no other player is connected
- **THEN** the host stays in the room with the host role

## ADDED Requirements

### Requirement: Taking over an away player
When a visitor joins a room with the nickname of a player who has been disconnected for 60 seconds or more, compared case-insensitively, the system SHALL make the visitor that player: the same player, with the same nickname, score and host role, now connected and with a new token. The player's previous token SHALL stop working. Taking over SHALL work even when the room is full, because no player is added.

#### Scenario: Back on another device
- **WHEN** player `Alice` with 1,500 points has been disconnected for 2 minutes during a game, and a visitor joins that room as `alice`
- **THEN** the visitor is player `Alice` with 1,500 points, connected
- **AND** the other players see `Alice` connected again, not a second `Alice`

#### Scenario: The old device comes back
- **WHEN** player `Alice` has been taken over, and her previous device tries to rejoin with its stored token
- **THEN** the system refuses, saying the room no longer has that player

#### Scenario: Full room
- **WHEN** room `ABCD` has 20 players, one of them `Alice`, disconnected for 60 seconds or more, and a visitor joins as `Alice`
- **THEN** the visitor takes over `Alice`, and the room still has 20 players

### Requirement: Remembered nickname
The client SHALL remember on the device the last nickname the server accepted, and SHALL fill it into the nickname field when the page loads, if the field is empty. A nickname the server refused SHALL NOT be remembered. If the device doesn't allow the client to store data, the game SHALL work without this.

#### Scenario: Coming back later
- **WHEN** a visitor who last joined a room as `Alice` opens the game again on the same device
- **THEN** the nickname field shows `Alice`

#### Scenario: Refused nickname
- **WHEN** a visitor's join as `Bob` is refused because the nickname is taken
- **THEN** the remembered nickname stays what it was
