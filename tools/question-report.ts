// Prints a review report on the question bank and the fact-check log (expand-question-bank design D5).
// Findings are for people to judge; the pass/fail rules are tests. Exits 1 only when the
// question file can't be read, or the log exists but can't be read.
//
//   npm run questions:report
//   QUESTIONS_FILE=... FACT_CHECKS_FILE=... npm run questions:report

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CATEGORY_TARGETS,
  DIFFICULTIES,
  DIFFICULTY_SHARES,
  normalizeText,
  type RawQuestion,
} from './bank-rules.js';

// Compiled to dist/tools/, so data/ is two levels up.
const QUESTIONS_FILE =
  process.env.QUESTIONS_FILE ?? fileURLToPath(new URL('../../data/questions.json', import.meta.url));
const FACT_CHECKS_FILE =
  process.env.FACT_CHECKS_FILE ?? fileURLToPath(new URL('../../data/fact-checks.jsonl', import.meta.url));

// The correct option should be the unique longest one about 25% of the time; flag either side.
const LONGEST_OPTION_RANGE: readonly [number, number] = [0.15, 0.35];
const SIMILARITY_FLAG = 0.5;
const TOP = 10;
const LIST_LIMIT = 30;

// Words that say little about what a question asks, ignored when comparing texts.
const STOPWORDS = new Set(
  ('a an the of in on at to for by with from into about as and or is was are were be been being ' +
    'which what who whom whose when where how why this that these those it its do does did has have had ' +
    'first name named called known famous used use one two three most many much than then there their')
    .split(' '),
);

interface Question {
  number: number; // 1-based position in the file
  text: string;
  options: string[];
  correct: number;
  category: string;
  difficulty: string;
}

interface Check {
  text: string;
  category: string;
  verdict: string;
  reason: string;
  source: string;
}

function main(): void {
  const questions = readQuestions(QUESTIONS_FILE);
  const log = readLog(FACT_CHECKS_FILE);
  console.log(`Question bank: ${QUESTIONS_FILE}`);
  console.log(`${questions.length} questions\n`);
  printCounts(questions);
  printLongestOption(questions);
  printDuplicates(questions);
  printLongest(questions);
  printFactChecks(questions, log);
}

function readQuestions(file: string): Question[] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`cannot read question file ${file}: ${messageOf(error)}`);
  }
  if (!Array.isArray(data)) fail(`question file ${file} must contain a JSON array`);
  return data.map((entry: RawQuestion, index) => ({
    number: index + 1,
    text: typeof entry?.text === 'string' ? entry.text : '',
    options: Array.isArray(entry?.options) ? entry.options.map(String) : [],
    correct: typeof entry?.correct === 'number' ? entry.correct : -1,
    category: typeof entry?.category === 'string' ? entry.category : '(none)',
    difficulty: typeof entry?.difficulty === 'string' ? entry.difficulty : '(none)',
  }));
}

// Missing log: no checks yet. Lines that aren't JSON objects are counted and reported.
function readLog(file: string): { checks: Check[]; badLines: number[]; missing: boolean } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { checks: [], badLines: [], missing: true };
    fail(`cannot read fact-check log ${file}: ${messageOf(error)}`);
  }
  const checks: Check[] = [];
  const badLines: number[] = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    try {
      const entry: unknown = JSON.parse(line);
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('not an object');
      const fields = entry as Record<string, unknown>;
      checks.push({
        text: String(fields.text ?? ''),
        category: String(fields.category ?? '(none)'),
        verdict: String(fields.verdict ?? ''),
        reason: String(fields.reason ?? ''),
        source: String(fields.source ?? ''),
      });
    } catch {
      badLines.push(index + 1);
    }
  });
  return { checks, badLines, missing: false };
}

function printCounts(questions: Question[]): void {
  heading('Counts by category and difficulty');
  const columns = [...DIFFICULTIES, '(none)'];
  const categories = [
    ...Object.keys(CATEGORY_TARGETS),
    ...new Set(questions.map((q) => q.category).filter((c) => !(c in CATEGORY_TARGETS))),
  ];
  const rows = categories.map((category) => {
    const inCategory = questions.filter((q) => q.category === category);
    const target = CATEGORY_TARGETS[category];
    const counts = columns.map((d) => String(inCategory.filter((q) => q.difficulty === d).length));
    const status = target === undefined ? 'not a category' : inCategory.length >= target ? 'ok' : `${target - inCategory.length} short`;
    return [category, ...counts, String(inCategory.length), target === undefined ? '-' : String(target), status];
  });
  const totals = columns.map((d) => String(questions.filter((q) => q.difficulty === d).length));
  rows.push(['Total', ...totals, String(questions.length), '1000', '']);
  printTable(['Category', ...columns, 'total', 'target', ''], rows);

  const shares = DIFFICULTIES.map((d) => {
    const share = questions.length === 0 ? 0 : questions.filter((q) => q.difficulty === d).length / questions.length;
    const [min, max] = DIFFICULTY_SHARES[d];
    const flag = share < min || share > max ? `  <- outside ${percent(min)}-${percent(max)}` : '';
    return `  ${d}: ${percent(share)}${flag}`;
  });
  console.log(`\nDifficulty mix:\n${shares.join('\n')}\n`);
}

function printLongestOption(questions: Question[]): void {
  heading('Correct option is the longest');
  // Only questions with one option strictly longer than the rest say anything about bias.
  const withLongest = questions.filter((q) => {
    const max = Math.max(...q.options.map((option) => option.length));
    return q.options.filter((option) => option.length === max).length === 1;
  });
  const correct = withLongest.filter((q) => {
    const answer = q.options[q.correct];
    return answer !== undefined && answer.length === Math.max(...q.options.map((option) => option.length));
  });
  const rate = withLongest.length === 0 ? 0 : correct.length / withLongest.length;
  const [min, max] = LONGEST_OPTION_RANGE;
  const flag = withLongest.length > 0 && (rate < min || rate > max) ? `  <- outside ${percent(min)}-${percent(max)}` : '';
  console.log(
    `${correct.length} of the ${withLongest.length} questions with a unique longest option (${percent(rate)}); ` +
      `random order gives about 25%${flag}\n`,
  );
}

function printDuplicates(questions: Question[]): void {
  heading('Possible duplicates (review: same fact asked twice?)');
  const byAnswer = new Map<string, Question[]>();
  for (const q of questions) {
    const answer = q.options[q.correct];
    if (answer === undefined) continue;
    const key = normalizeText(answer);
    byAnswer.set(key, [...(byAnswer.get(key) ?? []), q]);
  }
  const sameAnswer = [...byAnswer.entries()].filter(([, group]) => group.length > 1);
  console.log(`Same correct answer: ${sameAnswer.length} group(s)`);
  for (const [answer, group] of sameAnswer) {
    console.log(`  "${answer}"`);
    for (const q of group) console.log(`    #${q.number} ${q.text}`);
  }

  const words = questions.map((q) => meaningfulWords(q.text));
  const similar: string[] = [];
  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      const score = jaccard(words[i]!, words[j]!);
      if (score >= SIMILARITY_FLAG) {
        similar.push(`  ${percent(score)}  #${questions[i]!.number} ${questions[i]!.text}\n        #${questions[j]!.number} ${questions[j]!.text}`);
      }
    }
  }
  console.log(`\nSimilar wording (${percent(SIMILARITY_FLAG)}+ shared meaningful words): ${similar.length} pair(s)`);
  for (const pair of similar) console.log(pair);
  console.log();
}

function printLongest(questions: Question[]): void {
  heading(`Longest texts (check on a phone)`);
  const texts = [...questions].sort((a, b) => b.text.length - a.text.length).slice(0, TOP);
  for (const q of texts) console.log(`  ${String(q.text.length).padStart(3)}  #${q.number} ${q.text}`);
  const options = questions
    .flatMap((q) => q.options.map((option) => ({ option, number: q.number })))
    .sort((a, b) => b.option.length - a.option.length)
    .slice(0, TOP);
  console.log('\nLongest options:');
  for (const { option, number } of options) console.log(`  ${String(option.length).padStart(3)}  #${number} ${option}`);
  console.log();
}

function printFactChecks(
  questions: Question[],
  log: { checks: Check[]; badLines: number[]; missing: boolean },
): void {
  heading('Fact checks');
  if (log.missing) console.log(`No fact-check log yet (${FACT_CHECKS_FILE}).`);
  if (log.badLines.length > 0) console.log(`Unreadable log lines: ${log.badLines.join(', ')}`);

  if (log.checks.length > 0) {
    const categories = [...new Set(log.checks.map((c) => c.category))].sort();
    const rows = categories.map((category) => {
      const inCategory = log.checks.filter((c) => c.category === category);
      const kept = inCategory.filter((c) => c.verdict === 'keep').length;
      const dropped = inCategory.filter((c) => c.verdict === 'drop').length;
      return [category, String(kept), String(dropped), percent(dropped / inCategory.length)];
    });
    const kept = log.checks.filter((c) => c.verdict === 'keep').length;
    const dropped = log.checks.filter((c) => c.verdict === 'drop').length;
    rows.push(['Total', String(kept), String(dropped), percent(dropped / log.checks.length)]);
    printTable(['Category', 'kept', 'dropped', 'drop rate'], rows);
    const other = log.checks.filter((c) => c.verdict !== 'keep' && c.verdict !== 'drop');
    if (other.length > 0) console.log(`Lines with a verdict other than keep or drop: ${other.length}`);

    const drops = log.checks.filter((c) => c.verdict === 'drop');
    console.log(`\nDropped (${drops.length}):`);
    for (const c of drops) console.log(`  [${c.category}] ${c.text}\n      reason: ${c.reason}`);
  }

  // The latest check of each text decides whether a shipped question has passed.
  const latest = new Map<string, Check>();
  for (const c of log.checks) latest.set(normalizeText(c.text), c);
  const unchecked = questions.filter((q) => latest.get(normalizeText(q.text))?.verdict !== 'keep');
  console.log(`\nShipped questions without a passed check: ${unchecked.length}`);
  for (const q of unchecked.slice(0, LIST_LIMIT)) {
    const last = latest.get(normalizeText(q.text));
    console.log(`  #${q.number} ${q.text}${last ? `  (latest verdict: ${last.verdict})` : ''}`);
  }
  if (unchecked.length > LIST_LIMIT) console.log(`  ... and ${unchecked.length - LIST_LIMIT} more`);
}

function meaningfulWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => !STOPWORDS.has(word)));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

function printTable(header: string[], rows: string[][]): void {
  const widths = header.map((_, i) => Math.max(header[i]!.length, ...rows.map((row) => row[i]!.length)));
  const line = (cells: string[]) =>
    cells.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!))).join('  ').trimEnd();
  console.log(line(header));
  for (const row of rows) console.log(line(row));
}

function heading(title: string): void {
  console.log(`== ${title} ==`);
}

function percent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

main();
