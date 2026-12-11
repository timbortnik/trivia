import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawQuestions, loadQuestions, makeDraw, QuestionFileError } from '../server/questions.js';
import type { DrawnQuestion } from '../server/questions.js';
import {
  CATEGORY_TARGETS,
  MIN_SHIPPED_QUESTIONS,
  categoryAndDifficultyProblems,
  lengthProblems,
  negativeWordingProblems,
  optionOrderProblems,
  targetProblems,
  type RawQuestion,
} from '../tools/bank-rules.js';

// Compiled to dist/test/, so the data file is two levels up (add-ci-and-typescript D1).
const REAL_FILE = fileURLToPath(new URL('../../data/questions.json', import.meta.url));

// Fixtures are deliberately loose: many tests write invalid entries.
type QuestionFixture = { text: any; options: any; correct: any; category?: any; [field: string]: any };

// Small seeded PRNG (mulberry32) so that draw tests are deterministic.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeQuestion(n: number): QuestionFixture {
  return {
    text: `Question ${n}?`,
    options: [`A${n}`, `B${n}`, `C${n}`, `D${n}`],
    correct: n % 4,
    category: 'Test',
  };
}

function makeBank(size: number): QuestionFixture[] {
  return Array.from({ length: size }, (_, index) => makeQuestion(index + 1));
}

// A valid 12-question file with the entry at 1-based `position` replaced.
function bankWithEntry(position: number, entry: unknown, size = 12): unknown[] {
  const bank: unknown[] = makeBank(size);
  bank[position - 1] = entry;
  return bank;
}

// A valid question with some fields overridden; a field set to undefined is dropped by JSON.
function questionWith(overrides: Record<string, unknown>): Record<string, unknown> {
  return { ...makeQuestion(5), ...overrides };
}

function ids(drawn: DrawnQuestion[]): number[] {
  return drawn.map((question) => question.id);
}

describe('loadQuestions', () => {
  let dir: string;
  let fileCount = 0;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trivia-questions-'));
  });

  after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function writeFixture(content: unknown): string {
    fileCount += 1;
    const file = path.join(dir, `questions-${fileCount}.json`);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  }

  function problemsOf(content: unknown): string[] {
    const file = writeFixture(content);
    try {
      loadQuestions(file);
    } catch (error) {
      assert.ok(error instanceof QuestionFileError, `expected QuestionFileError, got ${error}`);
      return error.problems;
    }
    assert.fail('expected loadQuestions to throw');
  }

  function problemsOfEntry(entry: unknown): string[] {
    return problemsOf(bankWithEntry(5, entry));
  }

  describe('valid file', () => {
    test('loads every question', () => {
      const bank = makeBank(12);
      delete bank[3]!.category;
      const loaded = loadQuestions(writeFixture(bank));
      assert.equal(loaded.length, 12);
      assert.deepEqual(loaded, bank);
      assert.equal(Object.hasOwn(loaded[3]!, 'category'), false);
    });

    test('accepts exactly 10 questions', () => {
      assert.equal(loadQuestions(writeFixture(makeBank(10))).length, 10);
    });

    test('loads difficulty but keeps only the D18 runtime fields', () => {
      const bank = makeBank(10);
      bank[0]!.difficulty = 'hard';
      const loaded = loadQuestions(writeFixture(bank));
      assert.deepEqual(Object.keys(loaded[0]!), ['text', 'options', 'correct', 'category']);
    });

    test('entries with difficulty load, and drawn questions carry no difficulty (scenario)', () => {
      const bank = makeBank(12).map((question, index) => ({
        ...question,
        difficulty: ['easy', 'medium', 'hard'][index % 3],
      }));
      const loaded = loadQuestions(writeFixture(bank));
      assert.equal(loaded.length, 12);
      for (const drawn of drawQuestions(loaded, { count: 12, random: mulberry32(7) })) {
        assert.deepEqual(Object.keys(drawn).sort(), ['category', 'correct', 'id', 'options', 'text']);
      }
    });

    test('returns a bank that cannot be changed', () => {
      const loaded = loadQuestions(writeFixture(makeBank(10)));
      assert.ok(Object.isFrozen(loaded));
      assert.ok(Object.isFrozen(loaded[0]));
      assert.ok(Object.isFrozen(loaded[0]!.options));
    });
  });

  describe('file-level problems', () => {
    test('missing file', () => {
      const file = path.join(dir, 'does-not-exist.json');
      assert.throws(() => loadQuestions(file), (error) => {
        assert.ok(error instanceof QuestionFileError);
        assert.deepEqual(error.problems, [`question file not found: ${file}`]);
        return true;
      });
    });

    test('invalid JSON', () => {
      const problems = problemsOf('[{"text": "Unclosed?"');
      assert.equal(problems.length, 1);
      assert.match(problems[0]!, /is not valid JSON/);
    });

    test('JSON that is not an array', () => {
      const problems = problemsOf({ questions: makeBank(12) });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!, /must contain a JSON array of questions \(got an object\)$/);
    });

    test('too few questions (scenario: 8 questions)', () => {
      assert.deepEqual(problemsOf(makeBank(8)), ['at least 10 questions are required (found 8)']);
    });

    test('empty array', () => {
      assert.deepEqual(problemsOf([]), ['at least 10 questions are required (found 0)']);
    });

    test('too few questions is reported together with invalid entries', () => {
      const bank = makeBank(8);
      bank[1]!.correct = 9;
      assert.deepEqual(problemsOf(bank), [
        'at least 10 questions are required (found 8)',
        'entry 2: correct must be an integer from 0 to 3 (got 9)',
      ]);
    });
  });

  describe('entry not an object', () => {
    const cases: Array<[string, unknown, string]> = [
      ['null', null, 'null'],
      ['array', ['Question?', 'A', 'B', 'C', 'D'], 'an array'],
      ['string', 'Question?', '"Question?"'],
      ['number', 42, '42'],
    ];
    for (const [label, entry, got] of cases) {
      test(label, () => {
        assert.deepEqual(problemsOfEntry(entry), [
          `entry 5: must be an object with text, options and correct (got ${got})`,
        ]);
      });
    }
  });

  describe('text', () => {
    test('missing', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ text: undefined })), ['entry 5: text is missing']);
    });

    test('empty', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ text: '' })), ['entry 5: text is blank']);
    });

    test('blank after trimming', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ text: ' \t\n ' })), ['entry 5: text is blank']);
    });

    test('not a string', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ text: 7 })), [
        'entry 5: text must be a string (got 7)',
      ]);
    });
  });

  describe('options', () => {
    test('entry 17 has only 3 options (scenario)', () => {
      const bank = makeBank(20);
      bank[16]!.options = ['A', 'B', 'C'];
      bank[16]!.correct = 0;
      assert.deepEqual(problemsOf(bank), ['entry 17: needs exactly 4 options (has 3)']);
    });

    test('too many options', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: ['A', 'B', 'C', 'D', 'E'] })), [
        'entry 5: needs exactly 4 options (has 5)',
      ]);
    });

    test('missing', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: undefined })), ['entry 5: options is missing']);
    });

    test('not an array', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: 'A, B, C, D' })), [
        'entry 5: options must be an array of 4 strings (got "A, B, C, D")',
      ]);
    });

    test('empty option', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: ['A', '', 'C', 'D'] })), [
        'entry 5: options[1] is blank',
      ]);
    });

    test('option blank after trimming', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: ['A', 'B', '   ', 'D'] })), [
        'entry 5: options[2] is blank',
      ]);
    });

    test('option that is not a string', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: ['A', 'B', 'C', 4] })), [
        'entry 5: options[3] must be a string (got 4)',
      ]);
      assert.deepEqual(problemsOfEntry(questionWith({ options: [null, 'B', 'C', 'D'] })), [
        'entry 5: options[0] must be a string (got null)',
      ]);
    });

    test('duplicate options', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: ['Paris', 'Rome', 'Paris', 'Oslo'] })), [
        'entry 5: options[0] and options[2] are duplicates ("Paris")',
      ]);
    });

    test('duplicates are compared trimmed and case-insensitively', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ options: ['Paris', 'Rome', 'Oslo', ' pARIS '] })), [
        'entry 5: options[0] and options[3] are duplicates ("pARIS")',
      ]);
    });
  });

  describe('correct', () => {
    test('missing', () => {
      assert.deepEqual(problemsOfEntry(questionWith({ correct: undefined })), ['entry 5: correct is missing']);
    });

    const cases: Array<[string, unknown, string]> = [
      ['negative', -1, '-1'],
      ['above 3', 4, '4'],
      ['not an integer', 1.5, '1.5'],
      ['a string', '1', '"1"'],
      ['null', null, 'null'],
    ];
    for (const [label, value, got] of cases) {
      test(label, () => {
        assert.deepEqual(problemsOfEntry(questionWith({ correct: value })), [
          `entry 5: correct must be an integer from 0 to 3 (got ${got})`,
        ]);
      });
    }
  });

  describe('category', () => {
    test('absent is allowed', () => {
      const bank = makeBank(10);
      delete bank[0]!.category;
      assert.equal(loadQuestions(writeFixture(bank)).length, 10);
    });

    const cases: Array<[string, unknown, string]> = [
      ['empty', '', '""'],
      ['blank', '  ', '"  "'],
      ['a number', 3, '3'],
      ['null', null, 'null'],
    ];
    for (const [label, value, got] of cases) {
      test(`${label} is rejected`, () => {
        assert.deepEqual(problemsOfEntry(questionWith({ category: value })), [
          `entry 5: category must be a non-empty string when present (got ${got})`,
        ]);
      });
    }
  });

  describe('difficulty', () => {
    test('absent is allowed', () => {
      assert.equal(loadQuestions(writeFixture(makeBank(10))).length, 10);
    });

    test('easy, medium and hard are accepted', () => {
      const bank = makeBank(10);
      bank[0]!.difficulty = 'easy';
      bank[1]!.difficulty = 'medium';
      bank[2]!.difficulty = 'hard';
      assert.equal(loadQuestions(writeFixture(bank)).length, 10);
    });

    test('unknown difficulty (scenario: entry 4 has "tricky")', () => {
      assert.deepEqual(problemsOf(bankWithEntry(4, { ...makeQuestion(4), difficulty: 'tricky' })), [
        'entry 4: difficulty must be one of "easy", "medium", "hard" when present (got "tricky")',
      ]);
    });

    const cases: Array<[string, unknown, string]> = [
      ['capitalized', 'Hard', '"Hard"'],
      ['empty', '', '""'],
      ['a number', 2, '2'],
      ['null', null, 'null'],
    ];
    for (const [label, value, got] of cases) {
      test(`${label} is rejected`, () => {
        assert.deepEqual(problemsOfEntry(questionWith({ difficulty: value })), [
          `entry 5: difficulty must be one of "easy", "medium", "hard" when present (got ${got})`,
        ]);
      });
    }
  });

  describe('unknown fields', () => {
    const allowed = '(allowed: text, options, correct, category, difficulty)';

    test('misspelled field (scenario: entry 9 has "dificulty")', () => {
      assert.deepEqual(problemsOf(bankWithEntry(9, { ...makeQuestion(9), dificulty: 'hard' })), [
        `entry 9: unknown field "dificulty" ${allowed}`,
      ]);
    });

    test('note and source are rejected, named together', () => {
      const entry = questionWith({ note: 'checked', source: 'https://example.org/' });
      assert.deepEqual(problemsOfEntry(entry), [`entry 5: unknown fields "note", "source" ${allowed}`]);
    });
  });

  describe('duplicate question texts', () => {
    test('same question twice (scenario: entries 30 and 412)', () => {
      const bank = makeBank(412);
      bank[29]!.text = 'What is the capital of Peru?';
      bank[411]!.text = 'what is the capital of  Peru? ';
      assert.deepEqual(problemsOf(bank), ['entry 412: duplicate of entry 30 (same question text)']);
    });

    test('case, surrounding whitespace and repeated spaces are ignored', () => {
      const bank = makeBank(12);
      bank[0]!.text = 'Which planet has the  most moons?';
      bank[3]!.text = '  WHICH planet has the most\tmoons?\n';
      assert.deepEqual(problemsOf(bank), ['entry 4: duplicate of entry 1 (same question text)']);
    });

    test('different punctuation or wording is not a duplicate', () => {
      const bank = makeBank(12);
      bank[0]!.text = 'What is the capital of Peru?';
      bank[1]!.text = 'What is the capital of Peru';
      bank[2]!.text = 'Which city is the capital of Peru?';
      assert.equal(loadQuestions(writeFixture(bank)).length, 12);
    });

    test('every repeat names the first entry', () => {
      const bank = makeBank(12);
      for (const index of [2, 5, 9]) bank[index]!.text = 'Same?';
      assert.deepEqual(problemsOf(bank), [
        'entry 6: duplicate of entry 3 (same question text)',
        'entry 10: duplicate of entry 3 (same question text)',
      ]);
    });

    test('a duplicate is reported together with other problems', () => {
      const bank = makeBank(12);
      bank[1]!.options = ['A', 'B', 'C'];
      bank[7]!.text = bank[0]!.text;
      bank[7]!.correct = 9;
      assert.deepEqual(problemsOf(bank), [
        'entry 2: needs exactly 4 options (has 3)',
        'entry 8: correct must be an integer from 0 to 3 (got 9); duplicate of entry 1 (same question text)',
      ]);
    });
  });

  describe('reporting', () => {
    test('reports every invalid entry, not just the first', () => {
      const bank = makeBank(12);
      bank[1]!.text = '';
      bank[6]!.options = ['A', 'B', 'C'];
      bank[11]!.correct = 4;
      assert.deepEqual(problemsOf(bank), [
        'entry 2: text is blank',
        'entry 7: needs exactly 4 options (has 3)',
        'entry 12: correct must be an integer from 0 to 3 (got 4)',
      ]);
    });

    test('an entry with several problems is reported once, listing them all', () => {
      const entry = { text: ' ', options: ['A', 'a', ''], correct: 3, category: '' };
      assert.deepEqual(problemsOfEntry(entry), [
        'entry 5: text is blank; needs exactly 4 options (has 3); ' +
          'options[0] and options[1] are duplicates ("a"); options[2] is blank; ' +
          'category must be a non-empty string when present (got "")',
      ]);
    });

    test('the error is a QuestionFileError whose message joins the problems', () => {
      const bank = makeBank(12);
      bank[0]!.text = '';
      bank[2]!.correct = -1;
      assert.throws(() => loadQuestions(writeFixture(bank)), (error) => {
        assert.ok(error instanceof QuestionFileError);
        assert.equal(error.name, 'QuestionFileError');
        assert.equal(error.problems.length, 2);
        assert.equal(error.message, error.problems.join('\n'));
        return true;
      });
    });
  });
});

describe('drawQuestions', () => {
  test('returns count questions as {id, text, options, correct, category}', () => {
    const bank = makeBank(12);
    const drawn = drawQuestions(bank, { count: 10, exclude: new Set(), random: mulberry32(1) });
    assert.equal(drawn.length, 10);
    for (const question of drawn) {
      assert.deepEqual(Object.keys(question), ['id', 'text', 'options', 'correct', 'category']);
      assert.equal(question.text, bank[question.id]!.text);
      assert.equal(question.category, 'Test');
    }
  });

  test('no repeats within a game (scenario)', () => {
    const bank = makeBank(50);
    for (let seed = 1; seed <= 200; seed++) {
      const drawn = ids(drawQuestions(bank, { count: 10, exclude: new Set(), random: mulberry32(seed) }));
      assert.equal(new Set(drawn).size, 10, `seed ${seed}: ${drawn}`);
    }
  });

  test('play again with a 50-question bank repeats nothing from the first game (scenario)', () => {
    const bank = makeBank(50);
    for (let seed = 1; seed <= 200; seed++) {
      const random = mulberry32(seed);
      const first = ids(drawQuestions(bank, { count: 10, exclude: new Set(), random }));
      const second = ids(drawQuestions(bank, { count: 10, exclude: new Set(first), random }));
      assert.equal(new Set(second).size, 10);
      assert.deepEqual(second.filter((id) => first.includes(id)), [], `seed ${seed}`);
    }
  });

  test('takes excluded questions only when there are not enough others', () => {
    const bank = makeBank(12);
    const exclude = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (let seed = 1; seed <= 50; seed++) {
      const drawn = ids(drawQuestions(bank, { count: 10, exclude, random: mulberry32(seed) }));
      assert.equal(new Set(drawn).size, 10);
      assert.ok(drawn.includes(10) && drawn.includes(11), `seed ${seed}: ${drawn}`);
      assert.equal(drawn.filter((id) => exclude.has(id)).length, 8);
    }
  });

  test('can draw the whole bank when every question is excluded', () => {
    const bank = makeBank(10);
    const exclude = new Set(bank.map((_, id) => id));
    const drawn = ids(drawQuestions(bank, { count: 10, exclude, random: mulberry32(3) }));
    assert.deepEqual([...drawn].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  test('repeated questions are not always placed at the end of the game', () => {
    const bank = makeBank(12);
    const exclude = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const freshPositions = new Set<number>();
    for (let seed = 1; seed <= 50; seed++) {
      const drawn = ids(drawQuestions(bank, { count: 10, exclude, random: mulberry32(seed) }));
      freshPositions.add(drawn.indexOf(10));
      freshPositions.add(drawn.indexOf(11));
    }
    assert.ok([...freshPositions].some((position) => position >= 2), [...freshPositions].join());
  });

  test('throws if count is larger than the bank', () => {
    assert.throws(() => drawQuestions(makeBank(10), { count: 11, exclude: new Set() }), RangeError);
  });

  test('throws if count is not a non-negative integer', () => {
    assert.throws(() => drawQuestions(makeBank(10), { count: -1, exclude: new Set() }), RangeError);
    assert.throws(() => drawQuestions(makeBank(10), { count: 2.5, exclude: new Set() }), RangeError);
    // @ts-expect-error a missing count is checked at runtime too
    assert.throws(() => drawQuestions(makeBank(10), { exclude: new Set() }), RangeError);
  });

  test('shuffles options and remaps correct to the same answer', () => {
    const bank = makeBank(12);
    for (let seed = 1; seed <= 50; seed++) {
      for (const question of drawQuestions(bank, { count: 12, exclude: new Set(), random: mulberry32(seed) })) {
        const original = bank[question.id]!;
        assert.deepEqual([...question.options].sort(), [...original.options].sort());
        assert.equal(question.options[question.correct], original.options[original.correct]);
      }
    }
  });

  test('the same question drawn in different games is shuffled independently each time (scenario)', () => {
    const bank = makeBank(10);
    const random = mulberry32(7);
    const orders = new Set();
    const correctPositions = new Set();
    for (let game = 0; game < 500; game++) {
      const question = drawQuestions(bank, { count: 10, exclude: new Set(), random }).find((q) => q.id === 0)!;
      orders.add(question.options.join('|'));
      correctPositions.add(question.correct);
    }
    assert.equal(orders.size, 24, 'every order of 4 options should appear in 500 games');
    assert.equal(correctPositions.size, 4);
  });

  test('every option is about equally likely in every position', () => {
    const bank = makeBank(10);
    const random = mulberry32(11);
    const games = 4000;
    const counts = [0, 0, 0, 0];
    for (let game = 0; game < games; game++) {
      const position = drawQuestions(bank, { count: 1, exclude: new Set(), random })[0]!.correct;
      counts[position] = (counts[position] ?? 0) + 1;
    }
    for (const count of counts) {
      assert.ok(count > games * 0.2 && count < games * 0.3, `positions of correct answer: ${counts}`);
    }
  });

  // Within one game every player sees the same order because the order is chosen once, at draw
  // time, and returned as plain data; the game core sends that one drawn question to everyone.
  test('the option order is fixed by the draw: the same random sequence gives the same game', () => {
    const bank = makeBank(30);
    const first = drawQuestions(bank, { count: 10, exclude: new Set([1, 2]), random: mulberry32(5) });
    const second = drawQuestions(bank, { count: 10, exclude: new Set([1, 2]), random: mulberry32(5) });
    assert.deepEqual(second, first);
  });

  test('category is null when the question has none', () => {
    const bank = makeBank(10).map(({ category, ...rest }) => rest);
    for (const question of drawQuestions(bank, { count: 10, exclude: new Set(), random: mulberry32(2) })) {
      assert.equal(question.category, null);
    }
  });

  test('never changes the bank', () => {
    const bank = makeBank(12);
    const copy = structuredClone(bank);
    const frozen = Object.freeze(bank.map((q) => Object.freeze({ ...q, options: Object.freeze([...q.options]) })));
    for (let seed = 1; seed <= 20; seed++) {
      drawQuestions(bank, { count: 10, exclude: new Set([0, 1]), random: mulberry32(seed) });
      drawQuestions(frozen, { count: 12, exclude: new Set([0, 1]), random: mulberry32(seed) });
    }
    assert.deepEqual(bank, copy);
  });

  test('drawn options are new arrays, not the bank\'s', () => {
    const bank = makeBank(10);
    for (const question of drawQuestions(bank, { count: 10, exclude: new Set(), random: mulberry32(4) })) {
      assert.notEqual(question.options, bank[question.id]!.options);
    }
  });

  test('defaults to Math.random and an empty exclude set', () => {
    const drawn = ids(drawQuestions(makeBank(50), { count: 10 }));
    assert.equal(new Set(drawn).size, 10);
  });
});

describe('makeDraw', () => {
  test('draws the chosen number of questions, avoiding the previous game', () => {
    const draw = makeDraw(makeBank(50));
    const first = ids(draw(new Set(), 20));
    const second = ids(draw(new Set(first), 30));
    assert.equal(new Set(first).size, 20);
    assert.equal(new Set(second).size, 30);
    assert.deepEqual(second.filter((id) => first.includes(id)), []);
  });

  test('bank smaller than the chosen number of questions: the game has the whole bank (scenario)', () => {
    const drawn = ids(makeDraw(makeBank(12))(new Set(), 30));
    assert.deepEqual([...drawn].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe('starter question file', () => {
  test('data/questions.json is valid and has at least 1,000 questions (scenario: fresh deployment)', () => {
    const bank = loadQuestions(REAL_FILE);
    assert.ok(bank.length >= MIN_SHIPPED_QUESTIONS, `found ${bank.length}`);
  });

  test('category targets and difficulty mix are met (scenarios: category targets, difficulty mix)', () => {
    const shipped = JSON.parse(fs.readFileSync(REAL_FILE, 'utf8')) as RawQuestion[];
    assert.deepEqual(targetProblems(shipped), []);
  });

  test('a bank one question short of a category target fails', () => {
    // Build a bank that meets every target exactly, at a 25/50/25 mix, then remove one Design question.
    const bank: RawQuestion[] = [];
    for (const [category, target] of Object.entries(CATEGORY_TARGETS)) {
      for (let i = 0; i < target; i++) {
        const difficulty = i % 4 === 0 ? 'easy' : i % 4 === 3 ? 'hard' : 'medium';
        bank.push({ text: `${category} ${i}?`, options: ['A', 'B', 'C', 'D'], correct: 0, category, difficulty });
      }
    }
    assert.deepEqual(targetProblems(bank), []);
    const short = bank.filter((entry, index) => !(entry.category === 'Design' && index === bank.findIndex((e) => e.category === 'Design')));
    assert.deepEqual(targetProblems(short), [
      `${short.length} questions (at least 1000 required)`,
      'Design has 59 questions (target 60)',
    ]);
  });

  test('a difficulty mix outside the bounds fails', () => {
    const bank: RawQuestion[] = Array.from({ length: 1000 }, (_, i) => ({
      text: `Q${i}?`,
      options: ['A', 'B', 'C', 'D'],
      correct: 0,
      category: 'Science',
      difficulty: i < 400 ? 'easy' : 'medium',
    }));
    const problems = targetProblems(bank).filter((problem) => !problem.includes(' has '));
    assert.deepEqual(problems, [
      'easy is 40.0% of questions (allowed 20–30%)',
      'medium is 60.0% of questions (allowed 45–55%)',
      'hard is 0.0% of questions (allowed 20–30%)',
    ]);
  });

  test('no starter question appears twice', () => {
    const texts = loadQuestions(REAL_FILE).map((question) => question.text.trim().toLowerCase());
    assert.equal(new Set(texts).size, texts.length);
  });
});

// Editorial rules on the shipped file (expand-question-bank design D4). Each rule runs on the real
// file, read raw because loading drops `difficulty`, and on a fixture that breaks it.
describe('shipped question bank rules', () => {
  const shipped = JSON.parse(fs.readFileSync(REAL_FILE, 'utf8')) as RawQuestion[];
  const good: RawQuestion = {
    text: 'Which planet is known as the Red Planet?',
    options: ['Venus', 'Mars', 'Jupiter', 'Mercury'],
    correct: 1,
    category: 'Science',
    difficulty: 'easy',
  };

  const rules: Array<[string, (bank: readonly RawQuestion[]) => string[], RawQuestion[], string[]]> = [
    [
      'category from the list and a difficulty (spec: starter question set)',
      categoryAndDifficultyProblems,
      [
        good,
        { ...good, category: 'Technology' },
        { text: 'No category or difficulty?', options: ['A', 'B', 'C', 'D'], correct: 0 },
        { ...good, difficulty: 'Hard' },
      ],
      [
        'entry 2: category "Technology" is not one of the 11',
        'entry 3: category is missing; difficulty is missing',
        'entry 4: difficulty "Hard" is not easy, medium or hard',
      ],
    ],
    [
      'length limits (spec: phone-sized questions)',
      lengthProblems,
      [
        { ...good, text: `${'x'.repeat(120)}` },
        { ...good, text: `${'x'.repeat(121)}` },
        { ...good, options: ['Venus', 'y'.repeat(41), 'Jupiter', 'z'.repeat(40)] },
      ],
      [
        'entry 2: text is 121 characters (max 120)',
        `entry 3: option "${'y'.repeat(41)}" is 41 characters (max 40)`,
      ],
    ],
    [
      'options that work in any order (spec scenario: option referring to other options)',
      optionOrderProblems,
      [
        { ...good, options: ['All of the above', 'Mars', 'None of these', 'Venus'] },
        { ...good, options: ['Both Mars and Venus', 'Mars', 'Venus', 'Earth'] },
        { ...good, options: ['A and B', 'Options C or D', 'Mars', 'Venus'] },
        { ...good, options: ['Vitamins C and D', 'Mars', 'Venus', 'All-rounder'] },
      ],
      [
        'entry 1: option "All of the above", "None of these" depends on the other options',
        'entry 2: option "Both Mars and Venus" depends on the other options',
        'entry 3: option "A and B", "Options C or D" depends on the other options',
      ],
    ],
    [
      'no negative wording (spec scenario: negative wording)',
      negativeWordingProblems,
      [
        { ...good, text: 'Which of these is NOT a planet?' },
        { ...good, text: 'All of these are mammals except which one?' },
        { ...good, text: 'Which knot is used to join two ropes of unequal thickness?' },
      ],
      ['entry 1: text contains "NOT"', 'entry 2: text contains "except"'],
    ],
  ];

  for (const [name, rule, fixture, expected] of rules) {
    test(`${name}: the shipped file follows it`, () => {
      assert.deepEqual(rule(shipped), []);
    });

    test(`${name}: a fixture that breaks it fails`, () => {
      assert.deepEqual(rule(fixture), expected);
    });
  }
});
