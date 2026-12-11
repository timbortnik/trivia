# Spec Delta

## MODIFIED Requirements

### Requirement: Game phases
Each room SHALL always be in exactly one phase: `lobby`, `question`, `reveal` or `final`. A game SHALL go lobby → (question → reveal) once per question → final, for the number of questions the host chose. Only the server SHALL change a room's phase.

#### Scenario: Full game sequence
- **WHEN** the host starts a 10-question game and it runs to the end
- **THEN** the room goes through lobby, then question and reveal 10 times, then final, in that order

### Requirement: Host starts the game
Only the host SHALL be able to start a game, and only from the lobby. A game SHALL be allowed to start with any number of players, including just the host. When starting, the host SHALL choose the number of questions (5, 10, 15, 20 or 30) and the time per question (10, 15, 20, 30, 45 or 60 seconds). The defaults SHALL be 10 questions and 20 seconds. Only the host SHALL see these choices. A start request with a value outside these lists SHALL be refused, and the room SHALL stay in the lobby.

#### Scenario: Host starts
- **WHEN** the host chooses to start the game in the lobby
- **THEN** the room moves to the first question

#### Scenario: Host chooses a short game
- **WHEN** the host chooses 5 questions and 10 seconds per question, then starts the game
- **THEN** every player sees "Question 1 of 5"
- **AND** each question lasts at most 10 seconds

#### Scenario: Host keeps the defaults
- **WHEN** the host starts the game without changing the choices
- **THEN** the game has 10 questions of at most 20 seconds each

#### Scenario: Value outside the choices
- **WHEN** a start request asks for 7 questions, or for 25 seconds per question
- **THEN** the system refuses it with an error naming the allowed values
- **AND** the room stays in the lobby

#### Scenario: Only the host sees the choices
- **WHEN** a player who is not the host is in the lobby
- **THEN** they don't see the choices, only that they are waiting for the host

#### Scenario: Non-host tries to start
- **WHEN** a player who is not the host sends a start request
- **THEN** the system rejects it and the room stays in the lobby

### Requirement: Timed questions
Each question phase SHALL last at most the time per question the host chose, measured by the server. The deadline SHALL be fixed when the phase begins and sent to clients as an absolute time.

#### Scenario: Time runs out
- **WHEN** the host chose 20 seconds, 20 seconds pass after a question begins, and some connected players have not answered
- **THEN** the room moves to the reveal phase
- **AND** players who did not answer get no points for that question
