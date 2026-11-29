# scoring Specification

## Purpose

Turns answers into points that reward being right first and being fast second, and ranks players by them.

## Requirements

### Requirement: Points per answer
A correct answer SHALL score 500 base points plus a speed bonus of up to 500 points. The bonus SHALL scale linearly with the share of the 20-second answer window left when the server received the answer, rounded down to a whole number. Wrong or missing answers SHALL score 0.

#### Scenario: Instant correct answer
- **WHEN** a correct answer reaches the server 0 seconds into the question
- **THEN** the player gets 1000 points

#### Scenario: Correct answer halfway
- **WHEN** a correct answer reaches the server 10 seconds into a 20-second question
- **THEN** the player gets 750 points

#### Scenario: Correct answer at the last moment
- **WHEN** a correct answer reaches the server just before the deadline
- **THEN** the player gets at least 500 points

#### Scenario: Wrong answer
- **WHEN** a player chooses a wrong option
- **THEN** the player gets 0 points for that question

### Requirement: Speed is timed by the server
Answer speed SHALL be measured from when the server opened the question to when the server received the answer. Timing information sent by clients SHALL be ignored.

#### Scenario: Client claims a fast time
- **WHEN** a client's answer message includes its own elapsed-time value
- **THEN** the score uses only the server's receive time

### Requirement: Early close does not change points
Closing a question early SHALL NOT change any player's points. Each answer's bonus SHALL depend only on its own receive time.

#### Scenario: Question closes early
- **WHEN** a question closes early because everyone answered
- **THEN** each player's points match what they would have been if the question had run to the deadline

### Requirement: Standings order
Standings SHALL list players by total score, highest first. Equal scores SHALL be ordered by total answer time across correct answers, lowest first, then by nickname alphabetically. Disconnected players SHALL stay in the standings.

#### Scenario: Tie on points
- **WHEN** two players both have 1500 points and one took less total time on their correct answers
- **THEN** the faster player is listed above the other
