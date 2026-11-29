// Editorial rules for the shipped question bank (expand-question-bank design D4, data/GUIDELINES.md).
// Used by the shipped-file tests and by tools/question-report.ts. The server doesn't use them:
// it checks only structure, so a custom QUESTIONS_FILE isn't held to these rules.

/** Category name -> minimum number of questions in the shipped bank. */
export const CATEGORY_TARGETS: Readonly<Record<string, number>> = Object.freeze({
  'Computer Science': 150,
  Science: 120,
  Geography: 100,
  History: 100,
  'Arts & Literature': 100,
  Nature: 80,
  'Film & TV': 80,
  Music: 80,
  Sports: 70,
  Design: 60,
  'Food & Drink': 60,
});

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** Allowed share of all questions per difficulty, as [min, max] fractions. */
export const DIFFICULTY_SHARES: Readonly<Record<Difficulty, readonly [number, number]>> = Object.freeze({
  easy: [0.2, 0.3],
  medium: [0.45, 0.55],
  hard: [0.2, 0.3],
});

export const MAX_TEXT_LENGTH = 120;
export const MAX_OPTION_LENGTH = 40;

/** A question entry as read from the file, before any checks. */
export interface RawQuestion {
  text?: unknown;
  options?: unknown;
  correct?: unknown;
  category?: unknown;
  difficulty?: unknown;
}

/** The text used to match questions to each other and to fact-check log lines (design D3). */
export function normalizeText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

// Each rule below returns one readable problem per offending entry (1-based), or [] when the
// bank follows the rule. The shipped-file tests run them on data/questions.json.

/** Every question has a category from the fixed list and a difficulty (spec "Starter question set"). */
export function categoryAndDifficultyProblems(bank: readonly RawQuestion[]): string[] {
  return bank.flatMap((entry, index) => {
    const problems: string[] = [];
    if (entry.category === undefined) {
      problems.push('category is missing');
    } else if (typeof entry.category !== 'string' || !Object.hasOwn(CATEGORY_TARGETS, entry.category)) {
      problems.push(`category ${JSON.stringify(entry.category)} is not one of the ${Object.keys(CATEGORY_TARGETS).length}`);
    }
    if (entry.difficulty === undefined) {
      problems.push('difficulty is missing');
    } else if (!DIFFICULTIES.includes(entry.difficulty as Difficulty)) {
      problems.push(`difficulty ${JSON.stringify(entry.difficulty)} is not easy, medium or hard`);
    }
    return problems.length > 0 ? [`entry ${index + 1}: ${problems.join('; ')}`] : [];
  });
}

/** Text at most 120 characters, each option at most 40 (spec "Phone-sized questions"). */
export function lengthProblems(bank: readonly RawQuestion[]): string[] {
  return bank.flatMap((entry, index) => {
    const problems: string[] = [];
    const text = String(entry.text ?? '');
    if (text.length > MAX_TEXT_LENGTH) problems.push(`text is ${text.length} characters (max ${MAX_TEXT_LENGTH})`);
    for (const option of optionsOf(entry)) {
      if (option.length > MAX_OPTION_LENGTH) {
        problems.push(`option ${JSON.stringify(option)} is ${option.length} characters (max ${MAX_OPTION_LENGTH})`);
      }
    }
    return problems.length > 0 ? [`entry ${index + 1}: ${problems.join('; ')}`] : [];
  });
}

const POSITION_PHRASES = /\b(all|none) of (the above|these)\b/i;
const STARTS_WITH_BOTH = /^\s*both\b/i;
// A whole option made of letter references, such as "A and B" or "Options B or D".
const LETTER_REFERENCE = /^\s*(options?\s+)?[A-D]\s*(,|and|or|&)\s*[A-D]\s*$/i;

/** No option refers to other options or to its position (spec "Options that work in any order"). */
export function optionOrderProblems(bank: readonly RawQuestion[]): string[] {
  return bank.flatMap((entry, index) => {
    const bad = optionsOf(entry).filter(
      (option) => POSITION_PHRASES.test(option) || STARTS_WITH_BOTH.test(option) || LETTER_REFERENCE.test(option),
    );
    return bad.length > 0
      ? [`entry ${index + 1}: option ${bad.map((option) => JSON.stringify(option)).join(', ')} depends on the other options`]
      : [];
  });
}

const NEGATIVE_WORDS = /\b(not|except)\b/i;

/** No question text contains "not" or "except" (spec "No negative questions"). */
export function negativeWordingProblems(bank: readonly RawQuestion[]): string[] {
  return bank.flatMap((entry, index) => {
    const match = String(entry.text ?? '').match(NEGATIVE_WORDS);
    return match ? [`entry ${index + 1}: text contains "${match[0]}"`] : [];
  });
}

export const MIN_SHIPPED_QUESTIONS = 1000;

/**
 * At least 1,000 questions, every category at or above its target, and the difficulty mix
 * within bounds (spec "Starter question set"). Problems are about the whole bank, not entries.
 */
export function targetProblems(bank: readonly RawQuestion[]): string[] {
  const problems: string[] = [];
  if (bank.length < MIN_SHIPPED_QUESTIONS) {
    problems.push(`${bank.length} questions (at least ${MIN_SHIPPED_QUESTIONS} required)`);
  }
  for (const [category, target] of Object.entries(CATEGORY_TARGETS)) {
    const count = bank.filter((entry) => entry.category === category).length;
    if (count < target) problems.push(`${category} has ${count} questions (target ${target})`);
  }
  for (const difficulty of DIFFICULTIES) {
    const [min, max] = DIFFICULTY_SHARES[difficulty];
    const share = bank.length === 0 ? 0 : bank.filter((entry) => entry.difficulty === difficulty).length / bank.length;
    if (share < min || share > max) {
      problems.push(
        `${difficulty} is ${(share * 100).toFixed(1)}% of questions (allowed ${Math.round(min * 100)}–${Math.round(max * 100)}%)`,
      );
    }
  }
  return problems;
}

function optionsOf(entry: RawQuestion): string[] {
  return Array.isArray(entry.options) ? entry.options.map(String) : [];
}
