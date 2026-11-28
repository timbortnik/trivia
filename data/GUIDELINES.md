# Question guidelines

These rules are for anyone, person or agent, who writes or checks questions for `data/questions.json`.

## Audience

The players are an international team of graduates (bachelor's or master's) who work in product, design and engineering.

- **Plain English.** Use short, direct sentences. Avoid idioms, puns, wordplay and questions about spelling or grammar, which favor native speakers.
- **No country-specific knowledge.** Nothing should require having grown up in a particular country. That rules out:
  - national TV and local celebrities;
  - national politics and school curricula;
  - sports followed mainly in one country.

  World geography and world history are shared knowledge, so they're fine.
- **Internationally known works and people only.** Favor classics over recent trends, so no age group has the edge.
- **Metric units.** "Football" means association football. Write "football (soccer)" if it could be misread.

## Difficulty

Aim each question at a well-read graduate who isn't a specialist in the topic.

| Difficulty | Who gets it right | Example |
|---|---|---|
| `easy` | Most players | Who painted *The Starry Night*? (Vincent van Gogh) |
| `medium` | About half | What is the worst-case time complexity of binary search on a sorted array? (O(log n)) |
| `hard` | A few, usually those with an interest in the field | Who published the incompleteness theorems in 1931? (Kurt Gödel) |

A harder question doesn't mean a longer one: every question must still read in a few seconds.

## Categories and targets

Use these category names exactly. Each category aims for 25% easy, 50% medium and 25% hard questions.

| Category | Scope | Target | Easy / medium / hard |
|---|---|---|---|
| Computer Science | Algorithms, data structures, complexity, theory of computation, programming languages, networks and the internet, operating systems, databases, security concepts, history of computing and its pioneers | 150 | 38 / 75 / 37 |
| Science | Physics, chemistry, biology, genetics, astronomy and space exploration, mathematics, famous scientists and discoveries | 120 | 30 / 60 / 30 |
| Geography | Physical geography (rivers, mountains, oceans, deserts, climate), countries and capitals, maps | 100 | 25 / 50 / 25 |
| History | World history up to about 1990, ancient civilizations, exploration, history of science and technology | 100 | 25 / 50 / 25 |
| Arts & Literature | World literature, painting, sculpture, art movements, theatre, mythology, religious art as art history | 100 | 25 / 50 / 25 |
| Nature | Animals, plants, ecosystems, the human body (anatomy and how it works) | 80 | 20 / 40 / 20 |
| Film & TV | Internationally known films and series, directors, animation, film history and techniques | 80 | 20 / 40 / 20 |
| Music | Composers and works, instruments, basic music theory, internationally known artists and albums, music history | 80 | 20 / 40 / 20 |
| Sports | Rules and terms of internationally played sports, Olympic history, famous events and venues, records that can't change | 70 | 18 / 35 / 17 |
| Design | Typography, color, graphic and product design, famous designers, architecture and famous buildings, UX principles such as Fitts's law | 60 | 15 / 30 / 15 |
| Food & Drink | Dishes and cuisines of the world, ingredients, cooking techniques, food science, coffee and tea | 60 | 15 / 30 / 15 |

The targets add up to 1,000 questions: 251 easy, 500 medium and 249 hard.

## Never ask about

- **Facts that change.** This means current office holders, reigning champions, current records, "the latest" or "the newest" anything, populations, prices, company sizes or values, and "the tallest building". A fact fixed in the past is fine: "the first", "in 1969".
- **Facts without a single defensible answer.** This means:
  - contested inventions or "firsts";
  - superlatives that depend on a definition, such as the largest desert or the longest river;
  - popular myths;
  - figures that sources disagree on.
- **Recent politics.** No politics or politicians from after about 1990.
- **Ongoing wars and conflicts.** No disputed territories, borders or capitals either.
- **Religion as belief.** Don't ask what a religion teaches. Mythology, and religious art and architecture as art history, are fine.
- **Death and disaster.** No death tolls, atrocities, genocides, disasters or terrorism.
- **Personal topics.** No sexuality, health conditions or illness, appearance or bodies, or private lives of living people.
- **The players' own workplace.** Nothing about it, its industry, its competitors or its customers. Writers are told which industry that is.
- **Anything crude or shocking.**

## Allowed, with limits

- **Wars and politics before about 1990:** facts only, such as dates, treaties, places and leaders. No death tolls.
- **Mythology, and religious art and architecture:** allowed.
- **Alcohol** (wine, beer, spirits, cocktails): only a few questions, at most 5 in Food & Drink.
- **Technology companies:** history only. Founding, founders and products of the past are fine ("Which company created Java?"). Nothing about how a company is doing now.

## Writing a question

- **Length.** Question text is at most 120 characters, and each option at most 40 characters. Tests enforce both limits.
- **One right answer.** Exactly one option is correct, and an expert wouldn't argue about it.
- **Wrong options of the same kind.** All three wrong options are the same kind of thing as the answer: all cities, all years, or all composers. They should be plausible to a non-expert and clearly wrong to an expert.
- **No giveaway option.** Keep options similar in length and detail, so the right one isn't the longest, most specific or most precise. That cuts both ways: don't keep the right answer short on purpose either. Across many questions, the right answer should be the longest option about a quarter of the time.
- **Options work in any order.** The game shuffles them. Never write "All of the above", "None of these", "Both A and B", or anything that refers to another option or a position. Tests enforce this.
- **No negative questions.** The words "not" and "except" never appear in the question text. Tests enforce this.
- **One thing at a time.** Ask one thing, with no trick wording, and don't put the answer, or a word from it, in the question.
- **Your own words.** Don't copy questions from quiz sites.

### Format

```json
{
  "text": "Who published the incompleteness theorems in 1931?",
  "options": ["Kurt Gödel", "Alan Turing", "David Hilbert", "Bertrand Russell"],
  "correct": 0,
  "category": "Science",
  "difficulty": "hard"
}
```

- `correct` is the position (0–3) of the right option, in the order written. The game shuffles the order for each game.
- These five are the only fields allowed. The server refuses to start if an entry has any other field, or if two entries have the same question text.

## Fact check

Before a question ships, someone other than its writer checks it:

1. **Confirm the right answer** from a reliable source, such as an encyclopedia, an official or publisher site, or a textbook. Any reference that confirms the answer is acceptable.
2. **Confirm each wrong option is wrong**, and that none of them is a second defensible answer.
3. **For hard questions**, confirm the answer with a second, independent source.
4. **Check the question against these guidelines.**
5. **If in doubt, drop it.** The checker doesn't fix questions. A fixed question is a new question and gets checked again from the start.

Every check, kept or dropped, gets one line in `data/fact-checks.jsonl`:

```json
{"text": "Who published the incompleteness theorems in 1931?", "category": "Science", "verdict": "keep", "reason": "Confirmed; the other three are logicians who didn't publish them", "source": "https://en.wikipedia.org/wiki/G%C3%B6del%27s_incompleteness_theorems", "date": "2026-11-28"}
```

`npm run questions:report` summarizes the bank and the log. It shows:
- counts against the targets;
- possible duplicate questions;
- how often the right option is the longest;
- the longest texts;
- any question without a passed check.
