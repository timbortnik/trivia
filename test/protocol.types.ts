// Compile-only checks that the shared protocol types reject wrong shapes.
// `npm run typecheck` fails if any @ts-expect-error line stops being an error.
// Not a runtime test: the `test` script only runs *.test.js files.
import type { ClientMessage, ErrorMessage, StateMessage } from '../shared/protocol.js';

const valid = {
  type: 'state',
  version: 1,
  serverNow: 0,
  code: 'ABCD',
  groupKey: 'abcdefghijklmnopqrstuv',
  phase: 'lobby',
  questionIndex: null,
  questionCount: 10,
  deadline: null,
  question: null,
  reveal: null,
  players: [],
  you: { id: 'p1', isHost: true, choice: null },
} satisfies StateMessage;

const { version: _version, ...withoutVersion } = valid;

// @ts-expect-error a state message must have a version
export const missingVersion: StateMessage = withoutVersion;

// @ts-expect-error phase must be one of lobby, question, reveal, final
export const unknownPhase: StateMessage = { ...valid, phase: 'paused' };

// @ts-expect-error error codes are a closed list
export const unknownErrorCode: ErrorMessage = { type: 'error', code: 'oops', message: 'x' };

// @ts-expect-error an answer needs an option
export const answerWithoutOption: ClientMessage = { type: 'answer', questionIndex: 0 };
