# Spec Delta

## ADDED Requirements

### Requirement: Group key
Each room SHALL have a random group key of at least 128 bits, and the system SHALL store the group's results under that key, not under the room code. The share link SHALL carry the key in a part that browsers don't send to the web host. Joining a room that is open SHALL give the joiner its key. Opening a room with a key SHALL load that group's results; opening it without a key SHALL start a new group.

#### Scenario: Guessed code
- **WHEN** a stranger enters `CORE` without the group's link, and no room `CORE` is open
- **THEN** no names are listed, and the room they open shows no stats

#### Scenario: New random code
- **WHEN** "Create a new room" picks a code another group used before
- **THEN** the new room shows none of that group's stats

### Requirement: The group's key replaces a stranger's
If a room was opened by code, or with a key that has no results, a player who joins or rejoins with another group key SHALL give it to the room. This SHALL stay possible until the room's key has results, so an empty key never keeps out the group's. The host SHALL stay the same.

#### Scenario: Stranger opens the code first
- **WHEN** a stranger opens `CORE` without the link, and then Ann joins with the group's link
- **THEN** the room shows the group's stats and the stranger is still its host

#### Scenario: Reopened with a made-up key
- **WHEN** Bob opened `CORE` by code, the server restarts before a game finishes, Bob opens `CORE` again, and then Ann joins with the group's link
- **THEN** the room shows the group's stats

#### Scenario: Opening the link after joining by code
- **WHEN** Cat is in room `CORE` by code alone, no counted game has finished there, and Cat opens the group's link in another tab
- **THEN** Cat is the same player, and the room shows the group's stats

#### Scenario: Another empty key came first
- **WHEN** a stranger opens `CORE` by code, Eve joins with a key that has no results, and then Ann joins with the group's link
- **THEN** the room shows the group's stats

### Requirement: Pick a known name
When a visitor opens a group's link, or enters a code whose group key the device has, the client SHALL list the players who finished a counted game in that group before, most recent first. Without the key the system SHALL NOT list any names. Choosing a name SHALL join the room with that nickname, even if the device holds a token for another player in that room. A name that is in the room and can't be taken over SHALL be shown but not selectable. Typing a new nickname SHALL stay possible.

#### Scenario: Returning player
- **WHEN** Manos played in room `CORE` last week and opens the group's link on a new phone
- **THEN** the form lists `Manos`, and one tap joins the room as `Manos`

#### Scenario: Another name on a device that is in the room
- **WHEN** Ann is in room `ZEDS`, and a second tab in the same browser taps `Cat`
- **THEN** the tab joins as `Cat`, and Ann's first tab stays in the game

#### Scenario: Name already in the room
- **WHEN** `Tym` is connected to room `CORE` and a visitor opens its link
- **THEN** `Tym` is listed as already in and can't be chosen

#### Scenario: New group
- **WHEN** a visitor enters a code nobody has finished a game under
- **THEN** no names are listed and the form works as before

### Requirement: Offer the last room
The client SHALL remember the last room joined on the device, and SHALL offer it on the home form while the code field is empty.

#### Scenario: Plain address
- **WHEN** a visitor who last played in `CORE` opens the page without a room code
- **THEN** the page offers to play in room `CORE` again

### Requirement: Facts about each question
The reveal SHALL name the fastest correct player if at least two players answered, and SHALL show streaks of correct answers and the places each player gained or lost with that question.

#### Scenario: Fastest player
- **WHEN** Ann answers correctly after 2 seconds and Bob after 3
- **THEN** the reveal names Ann as the fastest

### Requirement: Awards
A finished game with at least two participants SHALL give awards based on what happened in it. A participant is a player who answered at least one question. Every participant SHALL get at least one award. Award texts SHALL NOT make fun of a player's ability.

#### Scenario: Everyone gets something
- **WHEN** a game ends in which Bob answered every question wrong
- **THEN** Bob gets at least one award

### Requirement: All-time stats
The system SHALL show the group's all-time stats in the lobby and on the final screen: for each player the games, wins, accuracy, best game in points per question, best streak, strongest category, and closest rival after at least 3 games together. Nicknames SHALL be matched case-insensitively. The finished game SHALL be included at once.

#### Scenario: After a game
- **WHEN** a group that played 2 games before finishes another
- **THEN** every player sees all-time stats covering 3 games

#### Scenario: Playing alone
- **WHEN** only one player answered anything in a game
- **THEN** the game doesn't count in the stats

### Requirement: Results are kept
With a database configured, the system SHALL keep results across server restarts. A problem with the database SHALL NOT stop or delay a game. While results may be lost, the client SHALL say so next to the stats.

#### Scenario: Server restart
- **WHEN** the server restarts between two evenings
- **THEN** the group's names and stats are still there

#### Scenario: Database down
- **WHEN** the database can't be reached during a game
- **THEN** the game runs to the end and shows its awards and stats
- **AND** the page says that the stats may be lost
