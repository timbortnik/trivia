// Wire contract between the browser client and the game server
// (add-multiplayer-trivia design D17). Types only: both sides import this file
// with `import type`, so it is never loaded at runtime (add-ci-and-typescript D3).
//
// Runtime facts the types can't carry: messages are JSON text frames; after a
// `replaced` message the server closes the connection with code 4001; a message
// over 4 KB closes it with 1009.

export type Phase = 'lobby' | 'question' | 'reveal' | 'final';

export type ErrorCode =
  | 'bad_message'
  | 'server_full'
  | 'room_not_found'
  | 'room_full'
  | 'nickname_invalid'
  | 'nickname_taken'
  | 'not_in_room'
  | 'already_in_room'
  | 'not_host'
  | 'wrong_phase'
  | 'answer_rejected';

/** Index of an answer option, 0–3. */
export type OptionIndex = number;

// ---------- client → server ----------

export interface CreateMessage {
  type: 'create';
  nickname: string;
}

export interface JoinMessage {
  type: 'join';
  code: string;
  nickname: string;
}

export interface RejoinMessage {
  type: 'rejoin';
  code: string;
  token: string;
}

export interface StartMessage {
  type: 'start';
  /** Seconds per question, one of QUESTION_SECONDS_CHOICES in server/config.ts. Omitted: the server default. */
  questionSeconds?: number;
  /** Questions in the game, one of QUESTION_COUNT_CHOICES in server/config.ts. Omitted: the server default. */
  questionCount?: number;
}

export interface AnswerMessage {
  type: 'answer';
  questionIndex: number;
  option: OptionIndex;
}

export interface PlayAgainMessage {
  type: 'playAgain';
}

export type ClientMessage =
  | CreateMessage
  | JoinMessage
  | RejoinMessage
  | StartMessage
  | AnswerMessage
  | PlayAgainMessage;

// ---------- server → client ----------

export interface QuestionView {
  text: string;
  options: string[];
  category: string | null;
}

export interface RevealView {
  correct: OptionIndex;
  /** Only players who answered. */
  choices: Record<string, OptionIndex>;
  /** Every player; 0 for a wrong or missing answer. */
  gained: Record<string, number>;
}

export interface PlayerView {
  id: string;
  nickname: string;
  connected: boolean;
  score: number;
  /** True only in `question` and `reveal`, for players who answered the current question. */
  answered: boolean;
  isHost: boolean;
}

export interface YouView {
  id: string;
  isHost: boolean;
  /** Own answer to the current question; null in `lobby` and `final`. */
  choice: OptionIndex | null;
}

export interface StateMessage {
  type: 'state';
  /** Increases on every change to the room. */
  version: number;
  /** Server time in epoch ms when the snapshot was built. */
  serverNow: number;
  code: string;
  phase: Phase;
  /** 0-based; null in `lobby` and `final`. */
  questionIndex: number | null;
  questionCount: number;
  /** Epoch ms when the current phase ends; null in `lobby` and `final`. */
  deadline: number | null;
  /** Present in `question` and `reveal`. */
  question: QuestionView | null;
  /** Present only in `reveal`. */
  reveal: RevealView | null;
  /** In standings order. */
  players: PlayerView[];
  you: YouView;
}

export interface JoinedMessage {
  type: 'joined';
  code: string;
  playerId: string;
  token: string;
}

export interface ErrorMessage {
  type: 'error';
  code: ErrorCode;
  message: string;
}

export interface ReplacedMessage {
  type: 'replaced';
}

export type ServerMessage = JoinedMessage | StateMessage | ErrorMessage | ReplacedMessage;
