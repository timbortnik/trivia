// Question bank: load and check the question file, and draw questions for a game.
// The API and file format are binding (design D18); behaviour is in the question-bank spec.

import { readFileSync } from 'node:fs';
import { DEFAULTS } from './config.js';

const OPTION_COUNT = 4;
// The bank must hold at least one full game's worth of questions.
const MIN_QUESTIONS = DEFAULTS.QUESTIONS_PER_GAME;

export class QuestionFileError extends Error {
  constructor(problems) {
    super(problems.join('\n'));
    this.name = 'QuestionFileError';
    this.problems = problems;
  }
}

// Returns the bank as a frozen array of {text, options, correct, category?}.
// Throws QuestionFileError listing every problem found.
export function loadQuestions(path) {
  const entries = readEntries(path);
  const problems = [];
  if (entries.length < MIN_QUESTIONS) {
    problems.push(`at least ${MIN_QUESTIONS} questions are required (found ${entries.length})`);
  }
  entries.forEach((entry, index) => {
    const entryProblems = checkEntry(entry);
    if (entryProblems.length > 0) {
      problems.push(`entry ${index + 1}: ${entryProblems.join('; ')}`);
    }
  });
  if (problems.length > 0) throw new QuestionFileError(problems);
  return Object.freeze(entries.map(toQuestion));
}

// Returns `count` distinct questions as {id, text, options, correct, category}, where `id` is the
// index in `bank`. Ids in `exclude` are used only when there are not enough others.
export function drawQuestions(bank, { count, exclude = new Set(), random = Math.random }) {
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
  return shuffle(chosen, random).map((id) => drawQuestion(bank[id], id, random));
}

function readEntries(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    const problem = error.code === 'ENOENT'
      ? `question file not found: ${path}`
      : `cannot read question file ${path}: ${error.message}`;
    throw new QuestionFileError([problem]);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new QuestionFileError([`question file ${path} is not valid JSON: ${error.message}`]);
  }
  if (!Array.isArray(data)) {
    throw new QuestionFileError([
      `question file ${path} must contain a JSON array of questions (got ${describe(data)})`,
    ]);
  }
  return data;
}

function checkEntry(entry) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return [`must be an object with text, options and correct (got ${describe(entry)})`];
  }
  return [
    ...checkText(entry.text),
    ...checkOptions(entry.options),
    ...checkCorrect(entry.correct),
    ...checkCategory(entry),
  ];
}

function checkText(text) {
  if (text === undefined) return ['text is missing'];
  if (typeof text !== 'string') return [`text must be a string (got ${describe(text)})`];
  if (text.trim() === '') return ['text is blank'];
  return [];
}

function checkOptions(options) {
  if (options === undefined) return ['options is missing'];
  if (!Array.isArray(options)) {
    return [`options must be an array of ${OPTION_COUNT} strings (got ${describe(options)})`];
  }
  const problems = [];
  if (options.length !== OPTION_COUNT) {
    problems.push(`needs exactly ${OPTION_COUNT} options (has ${options.length})`);
  }
  const firstIndexByKey = new Map();
  options.forEach((option, index) => {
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

function checkCorrect(correct) {
  if (correct === undefined) return ['correct is missing'];
  if (!Number.isInteger(correct) || correct < 0 || correct >= OPTION_COUNT) {
    return [`correct must be an integer from 0 to ${OPTION_COUNT - 1} (got ${describe(correct)})`];
  }
  return [];
}

function checkCategory(entry) {
  if (!Object.hasOwn(entry, 'category')) return [];
  const { category } = entry;
  if (typeof category !== 'string' || category.trim() === '') {
    return [`category must be a non-empty string when present (got ${describe(category)})`];
  }
  return [];
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

// Keeps only the D18 fields, frozen so that no caller can change the shared bank.
function toQuestion(entry) {
  const question = {
    text: entry.text,
    options: Object.freeze([...entry.options]),
    correct: entry.correct,
  };
  if (Object.hasOwn(entry, 'category')) question.category = entry.category;
  return Object.freeze(question);
}

function drawQuestion(question, id, random) {
  const order = shuffle(question.options.map((_, index) => index), random);
  return {
    id,
    text: question.text,
    options: order.map((index) => question.options[index]),
    correct: order.indexOf(question.correct),
    category: question.category ?? null,
  };
}

// Fisher–Yates; returns a new array and leaves `items` unchanged.
function shuffle(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
