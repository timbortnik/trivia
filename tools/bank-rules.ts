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
