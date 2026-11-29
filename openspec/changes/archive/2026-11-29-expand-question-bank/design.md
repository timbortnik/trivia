# Design

## Context

- **Current file:** `data/questions.json` holds 64 easy questions in 8 categories (Science, Geography, History, Arts & Literature, Sports, Nature, Food & Drink, Technology). None has a difficulty.
- **Validation:** `server/questions.ts` checks each entry's structure at startup. It ignores unknown fields and drops them when loading (`toQuestion` keeps only the D18 fields).
- **Tests:** they run on the real file (`test/questions.test.ts`, `test/e2e.test.ts`, `test/browser/game.browser.ts`) and in CI on every push and pull request.
- **Render:** any change under `data/**` or to `tsconfig.json` redeploys the server, which ends games in progress.
- **Spec base:** the `question-bank` spec this change modifies exists only in the unarchived change `add-multiplayer-trivia`.

See proposal.md for the motivation and the specs for the requirements.

## Goals / Non-Goals

**Goals:**
- A repeatable process that turns LLM-written drafts into questions a different agent has fact-checked. The same process works for later additions.
- Content rules that live in the repository, not in one conversation.
- Mechanical rules enforced by CI, and the judgement calls made easier by a report.
- One server restart when the new bank ships, not one per batch.

**Non-Goals:**
- Using `difficulty` at runtime. Topic and difficulty choice in the game is a later change.
- A strict source format. Sources only need to be checked and logged (D7).
- Fully automated quality control. The fact check is done by agents, with your spot check on top.
- Reporting bad questions in the game. For now, colleagues tell you and the file is edited by hand.

## Decisions

### D1. The content rules live in `data/GUIDELINES.md`
One Markdown file holds the rules everyone works from:
- **Audience:** international graduates; plain English.
- **Difficulty:** definitions with examples.
- **Categories:** the 11 categories, their scope and targets.
- **Exclusions:** the full list, including the grey-zone decisions.
- **Writing rules:** for questions and options.
- **Sources:** reliable public references are preferred, such as encyclopedias and official or publisher sites. Any reference the checker could confirm the answer from is acceptable.

Writer and checker agents get this file word for word in their prompts. People adding questions later read the same file.

The repository is public, so the file names no employer or industry. It says "nothing about the players' own workplace, its industry, competitors or customers". The coordinating session tells the agents which industry that is, in their prompts only.

*Alternatives:* keeping the rules only in agent prompts would lose them after this change. Putting them in the spec would bloat it with editorial detail. The spec references the file instead.

### D2. `difficulty` goes in `questions.json`; unknown fields are rejected
- `difficulty` is one of `easy`, `medium` or `hard`.
- Any other field fails validation, naming the field. That includes `source`, because sources live in the fact-check log (D7).
- Loading still keeps only `text`, `options`, `correct` and `category`. `Question`, `drawQuestions` and the snapshot don't change, so players never receive the difficulty.

*Alternatives:*
- A `source` field in `questions.json`: sources are a record of the check, not game data, and a strict URL rule adds friction for little value.
- Keeping unknown fields allowed: then a typo such as `dificulty` would pass silently across 1,000 generated entries.

### D3. The server rejects exact duplicates only
- Before comparing, question texts are trimmed, lowercased and have repeated whitespace collapsed.
- The later entry is reported as a duplicate of the first.

Questions that ask the same fact in different words are left to the report (D5) and the checker. A fuzzy match at startup could refuse to start over a false positive.

### D4. Editorial rules are tests on the shipped file, not server checks
The rules below are tests on `data/questions.json` in `test/questions.test.ts`, so CI blocks a bad merge:
- Category targets and the difficulty mix.
- Length limits.
- Options that work in any order.
- No negative wording.
- Every question has a category and a difficulty.

The server keeps checking only structure, so a custom `QUESTIONS_FILE` isn't held to this bank's editorial rules.

The negative-wording test matches the whole words `not` and `except`, ignoring case. The option tests match the phrases listed in the spec, and letter references such as `A and B`.

### D5. A report script for the judgement calls
`tools/question-report.ts` builds to `dist/tools/` and runs with `npm run questions:report`. It adds `tools` to the root `tsconfig.json` `include`. It prints:
- **Counts:** a category × difficulty table, against the targets.
- **Longest-option giveaway:** among questions with one option strictly longer than the rest, how often that option is the correct one. Random order gives about 25%. The report flags anything below 15% or above 35%, because either side teaches players a rule (changed after the pilot, which came out at 3%: writers had overcorrected).
- **Possible duplicates:**
  - Pairs with the same correct answer text.
  - Pairs whose question texts overlap by 50% or more of their meaningful words (Jaccard similarity, after common words are removed).
- **Longest texts:** the 10 longest question texts and options, to check on a phone.
- **Fact-check coverage:** kept and dropped counts per category from the log (D7), the most common drop reasons, and any shipped question with no keep entry in the log.

It always exits 0, except when the file can't be read. Its findings are for review, and the pass/fail rules are in D4.

*Alternative:* tests for these. Tests can't judge whether two questions about Alan Turing really ask the same thing.

### D6. Writer, checker, merge
The coordinating session launches subagents with the Agent tool, in parallel waves. A Workflow script is used only if you ask for one.

1. **Writer**, one per category per wave.
   - **Input:** the guidelines, the category and how many questions of each difficulty it needs, the questions already accepted in that category (to avoid repeats), and the industry to avoid.
   - **Output:** a JSON array in `data/staging/` (git-ignored), with text, options, correct, category and difficulty, plus a suggested source for the checker. The suggested source isn't shipped.
   - **Over-production:** it writes about 25% more than needed, because the check drops some.
2. **Checker**, in batches of about 10 questions, by an agent that didn't write them. It sees only the guidelines and the questions, not the writer's reasoning. For each question it:
   - Confirms the correct answer from a reliable source, starting from the writer's suggestion or finding its own.
   - Searches the web to confirm each of the 3 other options is wrong and is not a second defensible answer.
   - For hard questions, finds a second independent source that agrees. This source doesn't need logging.
   - Checks the guidelines: whether the fact could go stale, needs country-specific knowledge, falls in an excluded topic, or is ambiguously worded.

   It returns keep or drop with a one-line reason and the source it relied on. It may change the difficulty with a reason. Any doubt means drop. A checker never fixes text, options or the correct answer. A fixed question goes to a new checker as a new question.
3. **Merge.** The coordinating session:
   - Appends kept questions to `data/questions.json`, and every verdict, keep or drop, to the fact-check log (D7).
   - Runs the tests and the report.
   - Settles possible duplicates by keeping one question of each pair.
   - Commits each wave.

*Alternatives:*
- **One checker per question:** about 1,100 agents, mostly repeating the same setup.
- **One checker per category:** a 150-question context, where attention drops by the end.
- **Writer checks itself:** it shares its own blind spots. An independent checker is the core of the fact check.

### D7. A fact-check log next to the question file
`data/fact-checks.jsonl` has one JSON object per line for each check, kept or dropped:
- `text`: the question as checked.
- `category`.
- `verdict`: `keep` or `drop`.
- `reason`: one line, which includes any difficulty change.
- `source`: free text, either a URL or any reference the checker relied on.
- `date`.

How it's used:
- **Appending:** lines are added with each wave. A question that's edited and checked again gets a new line, and the old one stays.
- **Readers:** the server never reads the log. Only the report (D5) does, and nothing validates it beyond each line being JSON.
- **Purpose:** this log is the record that validates the "Fact-checked questions" requirement.
- **Location:** it lives in `data/` because later additions append to it too.

Decisions that aren't about one question get a note under the relevant task in `tasks.md`. That covers the pilot outcome, sample seeds, and duplicate pairs judged distinct.

*Alternatives:*
- A Markdown log: harder for the report to read.
- A log in the change folder: it would be archived away, while later additions need the same log.

### D8. Pilot first: 100 new questions plus the existing 64
- **New questions:** the 100 are split roughly in proportion to the targets: Computer Science 15, Science 12, Geography 10, History 10, Arts & Literature 10, Nature 8, Film & TV 8, Music 8, Sports 7, Design 6, Food & Drink 6.
- **Existing questions:** the 64 go through the checker as well:
  - Their category "Technology" becomes "Computer Science".
  - Each gets a difficulty and a logged check.
  - Any that break the new rules are dropped. The American-football touchdown question is a likely example.
- **Your review:** a random sample of 30 kept questions, plus the full list of dropped ones from the log.
- **What the pilot measures:**
  - Drop rate.
  - Time and tokens per checked question, as far as the agent results report them.
  - How well the difficulty labels match.
- **Decision:** after the pilot, you decide whether to continue. Batch size, prompts and guidelines may change at that point.

### D9. A branch, one merge to main
The work happens on the branch `expand-question-bank`, pushed to `origin` as a backup.
- **Before the targets are met:** tests for structure, wording, lengths and required fields hold from the pilot on.
- **When the targets are met:** the target and mix tests are added once the file meets them, so CI on the branch stays green the whole time.
- **Shipping:** `main` is updated once, when the bank is complete and reviewed. That gives one Render redeploy, and the `tsconfig.json` change rides along with it.

## Risks / Trade-offs

- **[The checker shares the writer's blind spots: same model, same training data]**
  - The checker has a fresh context and never sees the writer's reasoning.
  - It must confirm the answer from a source and search for each wrong option, and hard questions need a second confirmation.
  - Doubt means drop.
  - You spot-check 30 questions, and colleagues will notice bad ones in play.
- **[Wikipedia or another single source is wrong]** → Hard questions need a second source. Facts with "disputed" or "according to some" in the source are dropped.
- **[Logged sources go dead over time]** → Accepted. The log records what the check relied on at the time, and an archived copy usually settles a later dispute.
- **[The checker is too strict and drops too many]** → Writers over-produce by 25%. If the pilot drop rate is above 40%, revise the guidelines or the writer prompt before scaling.
- **[Pop culture leans Anglo-American; questions favor one age group]** → The guidelines require internationally known works and favor classics over trends. The checker drops anything known mainly in one country.
- **[LLM giveaways, such as the correct option being longest or most specific]** → The writer prompt asks for similar-length options, and the report measures the rate.
- **[Token cost]** → The pilot measures it, and you decide whether to scale. Waves can be paused at any time.
- **[Answers are public in the repository]** → Already accepted in `add-multiplayer-trivia` (it's a game among friends). A larger bank makes looking up answers within 20 seconds harder, not easier.
- **[The `difficulty` labels are subjective]** → They're only used for the mix today. The checker can relabel, and a later difficulty feature can re-calibrate with real answer data.
- **[A long word overflows an option button on a phone]** → Check the 10 longest options in headless Chrome at 400 px width (D5 lists them). Add `overflow-wrap: anywhere` to `.option .text` if any overflow.

## Migration Plan

1. Archive `add-multiplayer-trivia` first, after its smoke test. This change's `question-bank` delta needs that spec to exist.
2. Do all the work on the branch `expand-question-bank` (D9).
3. Ship by fast-forwarding `main` and pushing when nobody is playing. Render redeploys with the new file, and Pages is unaffected.
4. To roll back, revert the merge on `main` and push. Render redeploys the previous file.

## Open Questions

- Batch size and wave parallelism: set after the pilot (D8). Checkers take batches of about 15 questions, which cost about 5.1k tokens per question against about 6.6k in batches of 8. Writers take one slice of a category's scope each, so parallel writers in the same category don't overlap.
