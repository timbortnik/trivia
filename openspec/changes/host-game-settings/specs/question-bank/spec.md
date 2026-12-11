# Spec Delta

## MODIFIED Requirements

### Requirement: Drawing questions for a game
Each game SHALL use as many different questions as the host chose, drawn at random. If the bank holds fewer questions than that, the game SHALL use every question in the bank. If the bank has enough questions, a room's new game SHALL NOT repeat any question from that room's previous game.

#### Scenario: No repeats within a game
- **WHEN** a game draws its questions
- **THEN** no question appears twice in that game

#### Scenario: Play again
- **WHEN** a room with a 50-question bank plays two 10-question games in a row
- **THEN** none of the second game's questions appeared in its first game

#### Scenario: Bank smaller than the chosen number of questions
- **WHEN** the host chooses 30 questions and the bank holds 12
- **THEN** the game has 12 questions
