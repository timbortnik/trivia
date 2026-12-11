# Spec Delta

## MODIFIED Requirements

### Requirement: Points per answer
A correct answer SHALL score 500 base points plus a speed bonus of up to 500 points. The bonus SHALL scale linearly with the share of the answer window left when the server received the answer, rounded down to a whole number. The answer window is the time per question the host chose for the game. Wrong or missing answers SHALL score 0.

#### Scenario: Instant correct answer
- **WHEN** a correct answer reaches the server 0 seconds into the question
- **THEN** the player gets 1000 points

#### Scenario: Correct answer halfway
- **WHEN** a correct answer reaches the server 10 seconds into a 20-second question
- **THEN** the player gets 750 points

#### Scenario: Correct answer halfway through a longer question
- **WHEN** a correct answer reaches the server 30 seconds into a 60-second question
- **THEN** the player gets 750 points

#### Scenario: Correct answer at the last moment
- **WHEN** a correct answer reaches the server just before the deadline
- **THEN** the player gets at least 500 points

#### Scenario: Wrong answer
- **WHEN** a player chooses a wrong option
- **THEN** the player gets 0 points for that question
