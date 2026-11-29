# Proposal

## Why

The game ships with 64 easy questions. A group that plays a few times starts seeing repeats in the first sessions: any two games share about 10 × 10 / 64 ≈ 1.6 questions on average, and the server only avoids repeats from a room's previous game. The first players are an international team of graduates in product, design and engineering, so the questions also need to be harder and free of country-specific knowledge. Writing about 1,000 questions by hand isn't realistic, and an LLM writing them is fast but makes factual mistakes, so every question needs an independent fact check before it ships.

## What Changes

- Grow `data/questions.json` to at least 1,000 questions at graduate level in 11 categories, with Computer Science weighted highest. Each question records a difficulty (easy, medium, hard).
- Write the content rules down in `data/GUIDELINES.md`. They cover the audience, difficulty levels, categories and targets, excluded topics and option rules, for the people and agents writing or checking questions now and later.
- Write questions with LLM subagents, and fact-check each one with a separate subagent that searches the web and either keeps or drops it. A question with any doubt is dropped. A fixed question is checked again. Every check, kept or dropped, is logged with its verdict, reason and the source used in `data/fact-checks.jsonl`, separate from the question file. Sources are free text and nothing validates them.
- Run a pilot of about 100 new questions, and re-check the existing 64, before scaling up. You review a sample and decide whether to continue.
- Make the question file check stricter at server startup:
  - Accept an optional `difficulty` field.
  - Reject an unknown difficulty value.
  - Reject any other unknown field, so a typo such as `dificulty` can't pass silently. **BREAKING** for any question file that uses extra fields. The shipped file has none.
  - Reject two entries with the same question text.
- Add tests on the shipped file for the new content requirements: category targets, difficulty mix, length limits, and options that work in any order. Add a report script for what needs judgement: questions that may ask the same fact twice, and the "correct answer is the longest option" giveaway.

Out of scope: choosing a topic or difficulty in the game, which is planned for later. The server keeps ignoring `difficulty` at runtime, players never see it, and the server never reads the fact-check log.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `question-bank`:
  - **Question file:** gains an optional `difficulty` field, and rejects unknown fields.
  - **Rejecting a bad file at startup:** adds bad difficulty values, unknown fields and duplicate question texts.
  - **Starter question set:** becomes at least 1,000 questions, with per-category targets and a difficulty mix.
  - **Content rules:** new requirements covering length limits, options that work in any order, no negative wording, and logged fact checks.

  The capability is currently defined in the unarchived change `add-multiplayer-trivia`, so that change must be archived first.

## Impact

- **Data:** `data/questions.json` grows from 12 KB to roughly 200 KB. `data/GUIDELINES.md` and the fact-check log `data/fact-checks.jsonl` are new.
- **Server:**
  - `server/questions.ts` gets validation for `difficulty`, unknown fields and duplicate texts.
  - The `Question` type and the runtime behavior don't change.
- **Tests:**
  - `test/questions.test.ts` gets new validation cases and checks on the shipped file. The existing test "keeps only the D18 fields" changes, because unknown fields are now rejected.
- **Tooling:** a new `tools/question-report.ts`, compiled by `tsc` like the rest, with an npm script. It also summarizes the fact-check log. No new dependencies.
- **Deployment:**
  - Merging the new question file redeploys the Render server (`data/**` is in the build filter), which ends any game in progress. Merge when nobody is playing.
  - The page doesn't change.
- **Cost:** writing and fact-checking 1,000 questions with web searches will likely be the largest token spend of the project. The pilot measures it before scaling.
- **Docs:** the README's Questions section describes the new fields, the guidelines and how to add questions.
