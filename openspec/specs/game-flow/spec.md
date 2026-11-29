# game-flow Specification

## Purpose

Moves every player in a room through the same game at the same pace: a fixed sequence of timed questions, each followed by a reveal, ending with final results.

## Requirements

### Requirement: Game phases
Each room SHALL always be in exactly one phase: `lobby`, `question`, `reveal` or `final`. A game SHALL go lobby → (question → reveal) once per question → final. Only the server SHALL change a room's phase.

#### Scenario: Full game sequence
- **WHEN** the host starts a 10-question game and it runs to the end
- **THEN** the room goes through lobby, then question and reveal 10 times, then final, in that order

### Requirement: Host starts the game
Only the host SHALL be able to start a game, and only from the lobby. A game SHALL be allowed to start with any number of players, including just the host.

#### Scenario: Host starts
- **WHEN** the host chooses to start the game in the lobby
- **THEN** the room moves to the first question

#### Scenario: Non-host tries to start
- **WHEN** a player who is not the host sends a start request
- **THEN** the system rejects it and the room stays in the lobby

### Requirement: Timed questions
Each question phase SHALL last at most 20 seconds, measured by the server. The deadline SHALL be fixed when the phase begins and sent to clients as an absolute time.

#### Scenario: Time runs out
- **WHEN** 20 seconds pass after a question begins and some connected players have not answered
- **THEN** the room moves to the reveal phase
- **AND** players who did not answer get no points for that question

### Requirement: Early close
A question SHALL end as soon as every connected player has answered. Disconnected players SHALL NOT hold up a question.

#### Scenario: Everyone answers quickly
- **WHEN** all 3 connected players answer within 6 seconds
- **THEN** the room moves to the reveal phase immediately, without waiting for the deadline

#### Scenario: Disconnected player
- **WHEN** 2 of 3 players are connected and both have answered
- **THEN** the room moves to the reveal phase without waiting for the disconnected player

### Requirement: One answer per question
Each player SHALL be able to answer each question once. Their first valid answer SHALL be final. The server SHALL reject answers that arrive after the deadline, outside the question phase, or that name an option that does not exist.

#### Scenario: Changing an answer
- **WHEN** a player who has already answered sends a different answer
- **THEN** the system ignores the second answer

#### Scenario: Late answer
- **WHEN** an answer reaches the server after the question's deadline
- **THEN** the system rejects it and the player gets no points for that question

### Requirement: Reveal
After each question, the room SHALL stay in the reveal phase for 8 seconds. During it, every player SHALL see the correct option, which option each player chose, the points each player gained, and the current standings. Then the room SHALL move to the next question, or to final after the last one.

#### Scenario: Reveal then next question
- **WHEN** the reveal phase of question 3 of 10 has lasted 8 seconds
- **THEN** the room moves to question 4

#### Scenario: Last reveal
- **WHEN** the reveal phase of the last question has lasted 8 seconds
- **THEN** the room moves to final

### Requirement: Late joiners
A player who joins after the game has started SHALL start with 0 points and play from the current point. If they join during a question that has time left, they SHALL be able to answer it.

#### Scenario: Join mid-question
- **WHEN** a visitor joins during question 4 with 12 seconds left
- **THEN** they see question 4 and can answer it before the deadline
- **AND** they start with 0 points

### Requirement: Final results and replay
The final phase SHALL show the final standings until the host starts a new game. Starting a new game SHALL return the room to the lobby with the same players, reset all scores to 0, and draw a new set of questions.

#### Scenario: Play again
- **WHEN** the host chooses to play again in the final phase
- **THEN** the room returns to the lobby with all current players and every score at 0
