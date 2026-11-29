# Spec Delta

## MODIFIED Requirements

### Requirement: Join a room by code or link
The system SHALL let a visitor join a room by entering its code, or by opening a link that contains the code. Codes SHALL be matched case-insensitively. When a valid room code matches no existing room, the system SHALL open a new room with that code and make the visitor its host, so that a shared code or link keeps working after its room was deleted or lost. A code that isn't exactly 4 letters A–Z SHALL be refused, and so SHALL opening a room while the room limit is reached. I and O are allowed here, even though codes the system generates never use them.

#### Scenario: Join by code
- **WHEN** a visitor enters code `abcd` and a nickname, and room `ABCD` exists
- **THEN** the visitor becomes a player in room `ABCD`

#### Scenario: Join by link
- **WHEN** a visitor opens the room link for `ABCD`
- **THEN** the join form appears with the code already filled in, asking only for a nickname

#### Scenario: Unused code opens the room
- **WHEN** a visitor joins with code `abcd` and a nickname, and no room `ABCD` exists
- **THEN** the system creates room `ABCD`
- **AND** the visitor becomes a player in that room with the host role
- **AND** the room is in the lobby phase

#### Scenario: Link to a room that was deleted
- **WHEN** room `ABCD` was deleted after being empty for 10 minutes, or lost in a server restart
- **AND** a visitor later opens the room link for `ABCD` and joins with a nickname
- **THEN** the visitor becomes the host of a new room `ABCD`
- **AND** other visitors who open the same link join that room

#### Scenario: Chosen word with I or O
- **WHEN** a visitor opens the room link for `CORE`, no room `CORE` exists, and the visitor joins with a nickname
- **THEN** the system creates room `CORE`
- **AND** the visitor becomes a player in that room with the host role

#### Scenario: Invalid code
- **WHEN** a visitor joins with a code that isn't exactly 4 letters A–Z, such as `ABC`, `AB1D` or `ABCDE`
- **THEN** the system refuses with an error saying the room does not exist and what a room code looks like
- **AND** no room is created

#### Scenario: Room limit reached when opening by code
- **WHEN** a visitor joins with an unused valid code while 100 rooms already exist
- **THEN** the system refuses with an error saying the server is full
- **AND** no room is created

### Requirement: Room cleanup
The system SHALL delete a room once no players have been connected to it for 10 minutes.

#### Scenario: Abandoned room
- **WHEN** a room has had no connected players for 10 minutes
- **THEN** the room is deleted and its code can be reused

#### Scenario: Rejoining a deleted room
- **WHEN** a client tries to rejoin a room that no longer exists, for example after a server restart
- **THEN** the system tells the client the room no longer exists
- **AND** the client keeps the room code, and offers to open the room again by joining with a nickname
