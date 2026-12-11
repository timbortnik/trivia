// Entry point: load questions, start the game server (design D8, D18).
import { fileURLToPath } from 'node:url';
import { makeConfig } from './config.js';
import { loadQuestions, drawQuestions } from './questions.js';
import type { Question } from './questions.js';
import { createGameServer } from './net.js';

const config = makeConfig();
const port = Number(process.env.PORT ?? 3000);
// Runs as dist/server/index.js, so the data file is two levels up (add-ci-and-typescript D1).
const questionsFile =
  process.env.QUESTIONS_FILE ?? fileURLToPath(new URL('../../data/questions.json', import.meta.url));

let bank: readonly Question[];
try {
  bank = loadQuestions(questionsFile);
} catch (err) {
  console.error(`Cannot start: problem with question file ${questionsFile}\n${err instanceof Error ? err.message : err}`);
  process.exit(1);
}

// A custom QUESTIONS_FILE may hold fewer questions than the host asked for: play them all.
const draw = (exclude: ReadonlySet<number>, count: number) =>
  drawQuestions(bank, { count: Math.min(count, bank.length), exclude });
const { http, close } = createGameServer({ config, draw });

http.listen(port, () => {
  console.log(`Trivia server listening on port ${port} with ${bank.length} questions`);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down');
  void close().then(() => process.exit(0));
});
