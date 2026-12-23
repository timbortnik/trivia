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
  | 'answer_rejected'
  | 'delete_failed';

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
  /** The group key this device knows for the code (group-stats D5). Used when the join opens the room. */
  key?: string;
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

/** Asks who has played in this group before, to offer their names. Allowed before joining. */
export interface LookupMessage {
  type: 'lookup';
  code: string;
  /** The group key from the group's link (group-stats D5). Without the right key the answer is empty. */
  key: string;
}

/** Deletes the group's stored results. Host only, in `lobby` and `final` (group-stats D8). */
export interface DeleteHistoryMessage {
  type: 'deleteHistory';
}

export type ClientMessage =
  | CreateMessage
  | JoinMessage
  | RejoinMessage
  | StartMessage
  | AnswerMessage
  | PlayAgainMessage
  | LookupMessage
  | DeleteHistoryMessage;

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
  round?: RoundView;
}

/** Extra facts about the question that just closed (group-stats D2). */
export interface RoundView {
  /** The fastest correct player; null if nobody was right or only one player answered. */
  fastest: string | null;
  /** Correct answers in a row, up to and including this question, for every player. */
  streaks: Record<string, number>;
  /** Places gained (positive) or lost (negative) with this question; empty after the first one. */
  moves: Record<string, number>;
}

export type AwardKind =
  | 'lightning' // value: average ms of correct answers
  | 'onFire' // value: correct answers in a row
  | 'buzzer' // value: ms left
  | 'loneGenius' // value: questions only they got right
  | 'comeback' // value: places climbed
  | 'deepThinker' // value: average ms of correct answers
  | 'boldGuesser' // value: ms until the wrong answer
  | 'greatMinds' // value: identical answers
  | 'goodSport'; // value: 0

export interface Award {
  kind: AwardKind;
  /** Several players share an award on a tie; `greatMinds` always goes to two. */
  playerIds: string[];
  value: number;
}

/** One player's all-time numbers in a group (group-stats D4). */
export interface PlayerStats {
  nickname: string;
  games: number;
  wins: number;
  /** Percentage of their answers that were correct, 0–100. */
  accuracy: number;
  /** Points per question in their best game, so that long and short games compare. */
  bestAverage: number;
  bestStreak: number;
  /** The category with the most correct answers. */
  favourite: string | null;
  /** The player with the closest scores, after at least 3 games together. */
  rival: { nickname: string; ahead: number; behind: number } | null;
}

export interface StatsView {
  /** False if these numbers may be lost when the room closes. */
  saved: boolean;
  games: number;
  /** Most wins first. */
  players: PlayerStats[];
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
  /** The group's key: the share link carries it, and history is stored under it (group-stats D5). */
  groupKey: string;
  phase: Phase;
  /** 0-based; null in `lobby` and `final`. */
  questionIndex: number | null;
  questionCount: number;
  /** Epoch ms when the current phase ends; null in `lobby` and `final`. */
  deadline: number | null;
  /** Present in `question` and `reveal`. */
  question: QuestionView | null;
  /** Length of the current question in ms. Present only in `question`. */
  questionMs?: number;
  /** Present only in `reveal`. */
  reveal: RevealView | null;
  /** In standings order. */
  players: PlayerView[];
  you: YouView;
  /** Present only in `final`, if there are any. */
  awards?: Award[];
  /** The group's all-time stats. Present only in `lobby` and `final`, once the group has any. */
  stats?: StatsView;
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

export interface GroupMember {
  nickname: string;
  games: number;
  /** In the room right now, so this name can't be picked. */
  inRoom: boolean;
}

/** The answer to `lookup`. `players` is empty for a new group, or if the stats can't be read. */
export interface GroupMessage {
  type: 'group';
  code: string;
  players: GroupMember[];
}

export type ServerMessage = JoinedMessage | StateMessage | ErrorMessage | ReplacedMessage | GroupMessage;
