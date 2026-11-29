# Tasks

## 1. Branch and guidelines

- [x] 1.1 Create the branch `expand-question-bank` from `main`, push it to `origin`, and add `data/staging/` to `.gitignore` (design D6, D9). Verify that `git check-ignore data/staging/x.json` prints the path and that `git status` is clean after committing.
- [x] 1.2 Write `data/GUIDELINES.md` (D1). It covers:
  - **Audience:** international graduates; plain English with no idioms or wordplay.
  - **Difficulty:** definitions with one example each.
  - **Categories:** the 11 categories with their scope, targets and 25/50/25 split.
  - **Exclusions:** stale facts, questions without a single answer, recent politics, ongoing conflicts and disputed territories, religion as belief, death tolls and disasters, sexuality, health, appearance and private lives, and the players' own workplace and industry.
  - **Grey zone:** pre-1990 wars and politics as facts only; mythology and religious art allowed; few alcohol questions; tech companies as history only.
  - **Writing rules:** 120/40 characters, options that work in any order, no "not" or "except", one defensible answer, wrong options of the same kind, similar option lengths.
  - **Sources:** reliable public references preferred; they're logged, not shipped.

  Verify that every rule above appears, and that a search of the file for the industry terms given in the agents' prompts finds nothing. The terms stay out of the repository (D1).

## 2. Stricter question file check

- [x] 2.1 In `server/questions.ts`:
  - Validate the optional `difficulty` field, and reject unknown fields by name (D2). Loading still keeps only the 4 runtime fields.
  - In `test/questions.test.ts`, add tests for the spec scenarios "Unknown difficulty", "Misspelled field" and "Entries with difficulty". The last one checks that a drawn question carries no difficulty.
  - Replace "keeps only the D18 fields" with a test that loads `difficulty` and drops it, plus a test that rejects `note` and `source` fields.

  Verify that `npm test` passes, including the real-file test.
- [x] 2.2 Reject duplicate question texts after normalization (D3), reporting the later entry as a duplicate of the earlier one. Add tests:
  - The spec scenario "Same question twice", entries 30 and 412.
  - Case, surrounding whitespace and repeated spaces are ignored.
  - A duplicate is reported together with other problems in the same file.

  Verify that `npm test` passes.
- [x] 2.3 Update the README's Questions section:
  - The `difficulty` field, with the example entry showing it.
  - The fact-check log `data/fact-checks.jsonl` and its line format (D7).
  - Unknown fields and duplicate texts are rejected.
  - A link to `data/GUIDELINES.md`.

  Verify that the README's example entry, repeated with different texts to make 10 entries, passes `loadQuestions`.

## 3. Report script

- [x] 3.1 Write `tools/question-report.ts` (D5), add `tools` to the root `tsconfig.json` `include`, and add the npm script `questions:report`. Document the script in the README. Verify:
  - On the current file it prints the category × difficulty table, the longest-option rate and the 10 longest texts and options, then exits 0.
  - With no log yet, it lists all 64 questions as having no keep entry.
  - On a scratch copy with an added reworded duplicate and a same-answer pair, it lists both pairs.
  - On a scratch log with one keep line and one drop line, it counts both and lists the drop reason.
  - With `QUESTIONS_FILE=/nonexistent` it exits 1.
  - `npm run typecheck` passes.

## 4. Pilot

- [x] 4.1 Re-check the existing 64 questions with checker agents (D6, D8):
  - Rename "Technology" to "Computer Science", and give each question a difficulty.
  - Drop the ones that break the guidelines.
  - Write the result to `data/questions.json`, and append every verdict to `data/fact-checks.jsonl` (D7).

  Verify that every remaining entry has a category from the 11 and a difficulty, that `npm test` passes, and that the report shows a keep entry for every remaining question and a reason for each dropped one.
- [x] 4.2 Add shipped-file tests that hold from now on (D4, D9). Each rule is a function on a bank, run against the real file and against a fixture that breaks the rule:
  - Required fields (category and difficulty) and a category from the list.
  - Length limits.
  - Options that work in any order.
  - No negative wording.

  Verify that `npm test` passes on the real file, and that each fixture fails its rule.
- [x] 4.3 Write the 100 pilot questions in the D8 split with writer agents, check them with checker agents, and merge the kept ones (D6). Append every verdict to the fact-check log. Verify:
  - The report shows kept and dropped per category with reasons, and no shipped question without a keep entry.
  - `npm test` passes.
  - `npm run questions:report` lists no possible duplicate that hasn't been reviewed.

  Note (2026-11-28): 128 drafts from 11 writers, plus the skeleton question (now Nature) and the Vivaldi question (now Music) checked again as new questions. 126 kept, 4 dropped. The possible duplicates the report lists were reviewed and are all distinct facts: the capitals of Australia, Canada and Morocco; guacamole and hummus; 5 Olympic rings and 5 basketball players; 8 spider legs and 8 bits.
- [x] 4.4 Pilot review with you. Show:
  - The report.
  - The drop list.
  - The drop rate and measured cost.
  - 30 randomly sampled kept questions, with the random seed noted.

  Verify that you've decided to continue, adjust or stop, and that a note under this task records the decision and any changes to the guidelines, prompts or batch size. Update the design's Open Questions with the chosen batch size.

  Decision (2026-11-28): **continue**, with these adjustments:
  - **Longest option.** Writers are told the right answer should be the longest option about a quarter of the time. The report now flags a rate outside 15–35%, measured over questions with a unique longest option. The pilot came out at 3%, because writers overcorrected. The pilot questions stay, since each one is correct.
  - **Difficulty.** Writer counts follow each category's remaining easy/medium/hard targets, so the overall mix lands on 25/50/25.
  - **Batch sizes.** Checkers take batches of about 15. Writers each take one slice of a category's scope.
  - **Audit.** Before scaling, a stricter auditor re-checks 30 kept pilot questions (seed 7). Result: 29 fine, 1 minor (chess filed under Sports, a debatable fit, kept), 0 serious.
  - **Spot check.** No question was flagged in the 30-question sample (seed 20261128).

  Measured cost per run: about 6.3k tokens per draft and about 6.1k per checked question; about 2.0M tokens for the pilot in total.

## 5. Scale to the targets (only if 4.4 says continue)

- [x] 5.1 Wave 1: Computer Science and Science, up to their targets with the 25/50/25 split (D6). Append every verdict to the fact-check log, then commit and push the branch. Verify that the report shows both categories at or above target with no shipped question lacking a keep entry, and that `npm test` passes.
  Note (2026-11-28): 13 writers, each on one slice of a category, drafted 242 questions. One cross-writer duplicate (Königsberg) was removed before checking. 13 checkers kept 236 and dropped 5. Computer Science is at 157 of 150 and Science at 125 of 120. The longest-option rate across the bank went from 9% back to 23%. Cost: about 1.19M tokens for writing and 1.01M for checking, roughly 9.3k per accepted question.
- [x] 5.2 Wave 2: Geography, History, Arts & Literature. Same steps and checks as 5.1.
- [x] 5.3 Wave 3: Nature, Film & TV, Music. Same steps and checks as 5.1.
  Note on 5.2 (2026-11-28): 12 slice writers drafted 253 questions; 7 cross-writer duplicates were removed before checking. The checkers kept 239 and dropped 9. Six of the drops were capital questions dropped under a checker rule I worded badly ('capitals that moved', meaning recent moves). The same unchanged questions were then checked again with the rule as intended, and all 6 were kept; both verdicts are in the log. Arts & Literature ended 1 short, so a 4-question top-up was written and checked (4 kept). Totals: Geography 101, History 103, Arts & Literature 103.
  Note on 5.3 (2026-11-28): 11 slice writers drafted 211 questions, plus one linked duplicate (Venice) removed before checking. 11 checkers kept 210 and dropped 0. Totals: Nature 83, Film & TV 83, Music 83.
- [x] 5.4 Wave 4: Sports, Design, Food & Drink. Same steps and checks as 5.1.
- [x] 5.5 Review the whole bank:
  - Settle every possible duplicate the report lists, keeping one of each real pair, and note the pairs judged distinct under this task.
  - If the longest-option rate is outside 15–35%, send questions from the over-represented side back to writers as new questions, which then get a new check.

  Verify that the report's longest-option rate is within 15–35%, and that every listed pair was either removed or noted as distinct under this task.
  Note on 5.4 (2026-11-29): 8 slice writers drafted 161 questions. 8 checkers kept 158 and dropped 3: a design question, the Melitta Bentz "patent" (it was a utility model), and Nordic combined (removed from the 2030 Olympic programme). Two checkers were cut off by the usage limit. One had already written all its verdicts; the other was resumed and finished. Several checkers used up the web-search budget and confirmed answers by fetching reference pages directly. Totals: Sports 72, Design 62, Food & Drink 62. The bank holds 3 alcohol questions, within the limit of 5.
  Note on 5.5 (2026-11-29): On the 1,034-question bank the report lists 36 same-answer groups and 32 similar-wording pairs. All were reviewed and all are distinct facts. The same-answer groups are different facts that happen to share an answer (for example Jupiter as a planet and as Zeus's Roman name; Mozart for two different works). The similar pairs are the same question pattern applied to different facts: capitals, official languages, Nobel Prize years, the Humboldt and Benguela currents, and historic regions. No question was removed. The longest-option rate is 27%.
- [x] 5.6 Add the target tests: at least 1,000 questions, the category targets and the difficulty mix (spec "Starter question set"). Replace the "at least 50" test. Verify that `npm test` passes, and that a fixture one question short of a category target fails.

## 6. Final checks and ship

- [x] 6.1 Render the 10 longest questions and options from the report in headless Chrome at 400 px width, and save screenshots to the scratchpad. If any text overflows, add `overflow-wrap: anywhere` to `.option .text`. Verify from the screenshots that nothing overflows.
  Note on 6.1 (2026-11-29): 20 questions were rendered with the real index.html and style.css in headless Chrome at 400 px: the 10 longest texts, the questions with the 10 longest options, and those with the longest unbroken words ("Entscheidungsproblem", "Hertzsprung–Russell", "Knuth–Morris–Pratt"). A script on each page reported no sideways scrolling and no element wider than its box, and screenshots confirmed it. No style change was needed.
- [x] 6.2 Your final spot check: 30 randomly sampled questions from the whole bank, with the seed noted under this task. Verify that you approve, or that the questions you flag are dropped and the counts still meet the targets.
- [x] 6.3 Run the full suite locally on the branch: `npm run typecheck && npm test && npm run test:browser`. CI runs only on `main` and on pull requests. Verify that all three pass.
  Note on 6.2 (2026-11-29): 30 questions sampled at random from the whole 1,034-question bank (seed 20261129). You approved them all, so no question was dropped.
  Note on 6.3 (2026-11-29): on the final bank, npm run typecheck passes, npm test passes 138 of 138, and npm run test:browser passes 9 of 9.
- [x] 6.4 Ship when nobody is playing: fast-forward `main` to the branch and push (D9). Verify:
  - CI on `main` passes.
  - A Render deployment for the new commit appears in `gh api repos/timbortnik/trivia/deployments`.
  - `https://trivia-server.bortnik.org/healthz` returns `ok`.
  - A game started over WebSocket draws a question that wasn't in the old 64.

  Note on 6.4 (2026-11-29): `main` was fast-forwarded to 4d5810c and pushed. CI on `main` passed. Render deployment 8142103308 reached success at 07:54:58Z, and `/healthz` returns ok. Three games started over WebSocket each drew a question that wasn't in the old 64, and players received only text, options and category. The Pages workflow, triggered by the `package.json` change, failed at deploy-pages with a transient GitHub artifact-metadata error after a successful build and upload. The client was unchanged, so the live page wasn't affected; re-running the workflow from the Actions tab clears it.

## Workflow follow-up

- Archive `add-multiplayer-trivia` first, after its smoke test with colleagues. This change's `question-bank` delta needs that spec to exist (`openspec validate` reports that archive would refuse the delta otherwise).
- Then archive `expand-question-bank`.
