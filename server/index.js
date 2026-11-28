// Entry point: load questions, start the game server (design D8, D18).
import { fileURLToPath } from 'node:url';
import { makeConfig } from './config.js';
import { loadQuestions, drawQuestions } from './questions.js';
import { createGameServer } from './net.js';

const config = makeConfig();
const port = Number(process.env.PORT ?? 3000);
const questionsFile =
  process.env.QUESTIONS_FILE ?? fileURLToPath(new URL('../data/questions.json', import.meta.url));

let bank;
try {
  bank = loadQuestions(questionsFile);
} catch (err) {
  console.error(`Cannot start: problem with question file ${questionsFile}\n${err.message}`);
  process.exit(1);
}

const draw = (exclude) => drawQuestions(bank, { count: config.QUESTIONS_PER_GAME, exclude });
const { http, close } = createGameServer({ config, draw });

http.listen(port, () => {
  console.log(`Trivia server listening on port ${port} with ${bank.length} questions`);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down');
  close().then(() => process.exit(0));
});
