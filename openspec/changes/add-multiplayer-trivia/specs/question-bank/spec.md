# Spec Delta

## Purpose

Supplies each game with multiple-choice questions from a question file maintained by hand alongside the app. Questions are checked when the server starts and drawn so that games stay varied.

## ADDED Requirements

### Requirement: Question file
Questions SHALL be read from one JSON file in the repository. Each question SHALL have question text, exactly 4 distinct non-empty options and exactly one correct option. It MAY have a category label.

#### Scenario: Valid file
- **WHEN** the server starts with a question file in which every entry has text, 4 distinct options and one correct option
- **THEN** the server loads all of them and starts accepting players

### Requirement: Reject a bad question file at startup
The server SHALL refuse to start if the question file is missing, is not valid JSON, has fewer than 10 questions, or contains any invalid entry. The error SHALL name each invalid entry by position and say what is wrong.

#### Scenario: Entry with 3 options
- **WHEN** the server starts and entry 17 has only 3 options
- **THEN** the server exits with an error naming entry 17 and saying it needs exactly 4 options

#### Scenario: Too few questions
- **WHEN** the server starts with a question file of 8 questions
- **THEN** the server exits with an error saying at least 10 questions are required

### Requirement: Starter question set
The app SHALL ship with at least 50 general-knowledge questions in English.

#### Scenario: Fresh deployment
- **WHEN** the app is deployed without any change to the question file
- **THEN** the server loads at least 50 questions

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
