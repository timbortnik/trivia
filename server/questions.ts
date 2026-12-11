// Question bank: load and check the question file, and draw questions for a game.
// The API and file format are binding (design D18, extended by expand-question-bank D2);
// behaviour is in the question-bank spec.

import { readFileSync } from 'node:fs';
import { DEFAULTS } from './config.js';
import type { Draw } from './game.js';

const OPTION_COUNT = 4;
// The bank must hold at least one full game's worth of questions.
const MIN_QUESTIONS = DEFAULTS.QUESTIONS_PER_GAME;
const DIFFICULTIES: readonly string[] = ['easy', 'medium', 'hard'];
// Every field an entry may have. `difficulty` is checked here but not used at runtime.
const FIELDS: readonly string[] = ['text', 'options', 'correct', 'category', 'difficulty'];

/** A question as stored in the bank (frozen; options in file order). */
export interface Question {
  readonly text: string;
  readonly options: readonly string[];
  readonly correct: number;
  readonly category?: string;
}

/** A question drawn for one game: options shuffled, `correct` remapped. */
export interface DrawnQuestion {
  id: number;
  text: string;
  options: string[];
  correct: number;
  category: string | null;
}

export interface DrawOptions {
  count: number;
  exclude?: ReadonlySet<number>;
  random?: () => number;
}

export class QuestionFileError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(problems.join('\n'));
    this.name = 'QuestionFileError';
    this.problems = problems;
  }
}

// Returns the bank as a frozen array of questions.
// Throws QuestionFileError listing every problem found.
export function loadQuestions(path: string): readonly Question[] {
  const entries = readEntries(path);
  const problems: string[] = [];
  if (entries.length < MIN_QUESTIONS) {
    problems.push(`at least ${MIN_QUESTIONS} questions are required (found ${entries.length})`);
  }
  // Normalized question text -> 1-based position of the first entry with that text.
  const firstByText = new Map<string, number>();
  entries.forEach((entry, index) => {
    const entryProblems = checkEntry(entry);
    const key = textKey(entry);
    if (key !== undefined) {
      const first = firstByText.get(key);
      if (first === undefined) firstByText.set(key, index + 1);
      else entryProblems.push(`duplicate of entry ${first} (same question text)`);
    }
    if (entryProblems.length > 0) {
      problems.push(`entry ${index + 1}: ${entryProblems.join('; ')}`);
    }
  });
  if (problems.length > 0) throw new QuestionFileError(problems);
  return Object.freeze(entries.map((entry) => toQuestion(entry as ValidEntry)));
}

// Returns `count` distinct questions, where `id` is the index in `bank`.
// Ids in `exclude` are used only when there are not enough others.
export function drawQuestions(
  bank: readonly Question[],
  { count, exclude = new Set(), random = Math.random }: DrawOptions,
): DrawnQuestion[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`count must be a non-negative integer (got ${count})`);
  }
  if (count > bank.length) {
    throw new RangeError(`cannot draw ${count} questions from a bank of ${bank.length}`);
  }
  const ids = bank.map((_, id) => id);
  const fresh = ids.filter((id) => !exclude.has(id));
  const repeats = ids.filter((id) => exclude.has(id));
  const freshCount = Math.min(count, fresh.length);
  const chosen = [
    ...shuffle(fresh, random).slice(0, freshCount),
    ...shuffle(repeats, random).slice(0, count - freshCount),
  ];
  // Shuffle again so that any repeated questions are not always at the end of the game.
  return shuffle(chosen, random).map((id) => drawQuestion(bank[id]!, id, random));
}

// The game's draw (host-game-settings D5). A bank smaller than the host's chosen count,
// such as a custom QUESTIONS_FILE, gives a game of the whole bank.
export function makeDraw(bank: readonly Question[]): Draw {
  return (exclude, count) => drawQuestions(bank, { count: Math.min(count, bank.length), exclude });
}

function readEntries(path: string): unknown[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    const problem = isErrnoException(error) && error.code === 'ENOENT'
      ? `question file not found: ${path}`
      : `cannot read question file ${path}: ${errorMessage(error)}`;
    throw new QuestionFileError([problem]);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new QuestionFileError([`question file ${path} is not valid JSON: ${errorMessage(error)}`]);
  }
  if (!Array.isArray(data)) {
    throw new QuestionFileError([
      `question file ${path} must contain a JSON array of questions (got ${describe(data)})`,
    ]);
  }
  return data;
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Entry = Record<string, unknown>;
type ValidEntry = { text: string; options: string[]; correct: number; category?: string };

function checkEntry(entry: unknown): string[] {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return [`must be an object with text, options and correct (got ${describe(entry)})`];
  }
  const fields = entry as Entry;
  return [
    ...checkText(fields.text),
    ...checkOptions(fields.options),
    ...checkCorrect(fields.correct),
    ...checkCategory(fields),
    ...checkDifficulty(fields),
    ...checkUnknownFields(fields),
  ];
}

// Question text compared ignoring case, surrounding whitespace and repeated spaces (design D3).
// Undefined when the entry has no usable text, which checkText reports.
function textKey(entry: unknown): string | undefined {
  if (entry === null || typeof entry !== 'object') return undefined;
  const { text } = entry as Entry;
  if (typeof text !== 'string' || text.trim() === '') return undefined;
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function checkText(text: unknown): string[] {
  if (text === undefined) return ['text is missing'];
  if (typeof text !== 'string') return [`text must be a string (got ${describe(text)})`];
  if (text.trim() === '') return ['text is blank'];
  return [];
}

function checkOptions(options: unknown): string[] {
  if (options === undefined) return ['options is missing'];
  if (!Array.isArray(options)) {
    return [`options must be an array of ${OPTION_COUNT} strings (got ${describe(options)})`];
  }
  const problems: string[] = [];
  if (options.length !== OPTION_COUNT) {
    problems.push(`needs exactly ${OPTION_COUNT} options (has ${options.length})`);
  }
  const firstIndexByKey = new Map<string, number>();
  options.forEach((option: unknown, index) => {
    if (typeof option !== 'string') {
      problems.push(`options[${index}] must be a string (got ${describe(option)})`);
      return;
    }
    const key = option.trim().toLowerCase();
    if (key === '') {
      problems.push(`options[${index}] is blank`);
    } else if (firstIndexByKey.has(key)) {
      problems.push(
        `options[${firstIndexByKey.get(key)}] and options[${index}] are duplicates (${JSON.stringify(option.trim())})`,
      );
    } else {
      firstIndexByKey.set(key, index);
    }
  });
  return problems;
}

function checkCorrect(correct: unknown): string[] {
  if (correct === undefined) return ['correct is missing'];
  if (typeof correct !== 'number' || !Number.isInteger(correct) || correct < 0 || correct >= OPTION_COUNT) {
    return [`correct must be an integer from 0 to ${OPTION_COUNT - 1} (got ${describe(correct)})`];
  }
  return [];
}

function checkCategory(entry: Entry): string[] {
  if (!Object.hasOwn(entry, 'category')) return [];
  const { category } = entry;
  if (typeof category !== 'string' || category.trim() === '') {
    return [`category must be a non-empty string when present (got ${describe(category)})`];
  }
  return [];
}

function checkDifficulty(entry: Entry): string[] {
  if (!Object.hasOwn(entry, 'difficulty')) return [];
  const { difficulty } = entry;
  if (typeof difficulty === 'string' && DIFFICULTIES.includes(difficulty)) return [];
  const allowed = DIFFICULTIES.map((name) => JSON.stringify(name)).join(', ');
  return [`difficulty must be one of ${allowed} when present (got ${describe(difficulty)})`];
}

function checkUnknownFields(entry: Entry): string[] {
  const unknown = Object.keys(entry).filter((field) => !FIELDS.includes(field));
  if (unknown.length === 0) return [];
  const names = unknown.map((field) => JSON.stringify(field)).join(', ');
  return [`unknown field${unknown.length > 1 ? 's' : ''} ${names} (allowed: ${FIELDS.join(', ')})`];
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

// Keeps only the D18 runtime fields (so `difficulty` is dropped), frozen so that no caller
// can change the shared bank.
function toQuestion(entry: ValidEntry): Question {
  const question: { -readonly [K in keyof Question]: Question[K] } = {
    text: entry.text,
    options: Object.freeze([...entry.options]),
    correct: entry.correct,
  };
  if (Object.hasOwn(entry, 'category')) question.category = entry.category;
  return Object.freeze(question);
}

function drawQuestion(question: Question, id: number, random: () => number): DrawnQuestion {
  const order = shuffle(question.options.map((_, index) => index), random);
  return {
    id,
    text: question.text,
    options: order.map((index) => question.options[index]!),
    correct: order.indexOf(question.correct),
    category: question.category ?? null,
  };
}

// Fisher–Yates; returns a new array and leaves `items` unchanged.
function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}
