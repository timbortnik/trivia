# question-bank Specification

## Purpose

Supplies each game with multiple-choice questions from a question file maintained by hand alongside the app. Questions are checked when the server starts and drawn so that games stay varied.

## Requirements

### Requirement: Question file
Questions SHALL be read from one JSON file in the repository. Each question SHALL have question text, exactly 4 distinct non-empty options and exactly one correct option. It MAY have a category label and a difficulty (`easy`, `medium` or `hard`). An entry SHALL NOT have any other field. The difficulty SHALL NOT be shown to players.

#### Scenario: Valid file
- **WHEN** the server starts with a question file in which every entry has text, 4 distinct options and one correct option
- **THEN** the server loads all of them and starts accepting players

#### Scenario: Entries with difficulty
- **WHEN** the server starts with a question file whose entries also have a valid difficulty
- **THEN** the server loads all of them and starts accepting players
- **AND** the question messages sent to players don't contain the difficulty

### Requirement: Reject a bad question file at startup
The server SHALL refuse to start if the question file is missing, is not valid JSON, has fewer than 10 questions, or contains any invalid entry. An entry is also invalid if its difficulty isn't one of the allowed values, if it has a field the format doesn't define, or if its question text repeats an earlier entry's text, compared ignoring letter case, surrounding whitespace and repeated spaces. The error SHALL name each invalid entry by position and say what is wrong.

#### Scenario: Entry with 3 options
- **WHEN** the server starts and entry 17 has only 3 options
- **THEN** the server exits with an error naming entry 17 and saying it needs exactly 4 options

#### Scenario: Too few questions
- **WHEN** the server starts with a question file of 8 questions
- **THEN** the server exits with an error saying at least 10 questions are required

#### Scenario: Unknown difficulty
- **WHEN** the server starts and entry 4 has difficulty `"tricky"`
- **THEN** the server exits with an error naming entry 4 and listing the allowed difficulties

#### Scenario: Misspelled field
- **WHEN** the server starts and entry 9 has a field `dificulty`
- **THEN** the server exits with an error naming entry 9 and the unknown field `dificulty`

#### Scenario: Same question twice
- **WHEN** the server starts and entry 30 has the text "What is the capital of Peru?" and entry 412 has "what is the capital of  Peru? "
- **THEN** the server exits with an error naming entry 412 as a duplicate of entry 30

### Requirement: Starter question set
The app SHALL ship with at least 1,000 questions in English. Every shipped question SHALL have a category from the fixed list of 11 and a difficulty. Each category SHALL hold at least its target number of questions. Between 20% and 30% of the questions SHALL be easy, between 45% and 55% medium, and between 20% and 30% hard.

#### Scenario: Fresh deployment
- **WHEN** the app is deployed without any change to the question file
- **THEN** the server loads at least 1,000 questions
- **AND** every question has a category and a difficulty

#### Scenario: Category targets
- **WHEN** the shipped questions are counted by category
- **THEN** each category has at least its target: Computer Science 150, Science 120, Geography 100, History 100, Arts & Literature 100, Nature 80, Film & TV 80, Music 80, Sports 70, Design 60, Food & Drink 60
- **AND** no question has a category outside this list

#### Scenario: Difficulty mix
- **WHEN** the shipped questions are counted by difficulty
- **THEN** easy is 20–30%, medium 45–55% and hard 20–30% of all questions

### Requirement: Drawing questions for a game
Each game SHALL use 10 different questions drawn at random. If the bank has enough questions, a room's new game SHALL NOT repeat any question from that room's previous game.

#### Scenario: No repeats within a game
- **WHEN** a game draws its 10 questions
- **THEN** no question appears twice in that game

#### Scenario: Play again
- **WHEN** a room with a 50-question bank plays a second game
- **THEN** none of the second game's questions appeared in its first game

### Requirement: Shuffled options
The order of a question's options SHALL be shuffled each time the question is drawn. Every player in the room SHALL see the same order.

#### Scenario: Same question in two games
- **WHEN** the same question is drawn in two different games
- **THEN** the order of its options is shuffled independently each time
- **AND** within one game all players see the options in the same order

### Requirement: Phone-sized questions
Every shipped question's text SHALL be at most 120 characters, and each of its options at most 40 characters, so that a question and its options can be read on a phone within the answer time.

#### Scenario: Length limits
- **WHEN** the shipped questions are checked
- **THEN** no question text is longer than 120 characters and no option is longer than 40 characters

### Requirement: Options that work in any order
The game shuffles options, so no shipped option SHALL refer to other options or to its position, such as "All of the above", "None of these" or "Both A and B".

#### Scenario: Option referring to other options
- **WHEN** the shipped questions are checked
- **THEN** no option contains "all of the above", "none of the above", "all of these", "none of these", or starts with "Both", ignoring letter case
- **AND** no option refers to other options by letter, such as "A and B"

### Requirement: No negative questions
No shipped question SHALL ask for the option that is not or doesn't belong, because negative wording is easy to misread under time pressure.

#### Scenario: Negative wording
- **WHEN** the shipped questions are checked
- **THEN** no question text contains the word "not" or "except", ignoring letter case

### Requirement: Fact-checked questions
Every shipped question SHALL follow the content guidelines in `data/GUIDELINES.md` and SHALL have passed a fact check by a checker other than its writer. The checker SHALL confirm the correct answer from a reliable source and confirm that each other option is wrong. Every check, kept or dropped, SHALL be logged with its verdict, reason and the source used, in a log file separate from the question file. A question the checker has any doubt about SHALL NOT be shipped.

#### Scenario: Question passes the check
- **WHEN** a question is added to the shipped file
- **THEN** a checker who didn't write it has confirmed the correct answer from a reliable source, confirmed the 3 other options are wrong, and found no conflict with the guidelines
- **AND** the fact-check log has a keep entry for the question that names the source used

#### Scenario: Checker in doubt
- **WHEN** the checker can't confirm the answer from a reliable source, finds a second defensible answer among the options, or finds that the fact may change over time
- **THEN** the question is dropped and the log records the drop with its reason, or the question is rewritten and checked again from the start
