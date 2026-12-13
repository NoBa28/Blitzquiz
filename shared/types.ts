// Shared types and constants for the server and the web client.
// Use only "erasable" TypeScript (no enums/namespaces) so that Node can run this file directly.

export const APP_NAME = 'Blitzquiz';

export const LIMITS = {
  quizTitle: 120,
  quizDescription: 500,
  questionsPerQuiz: 100,
  questionText: 300,
  answersMin: 2,
  answersMax: 4,
  answerText: 120,
  nickname: 20,
  playersPerGame: 300,
  imageBytes: 5 * 1024 * 1024,
  imageMaxSide: 8192,
  imageMaxPixels: 40_000_000,
  usernameMin: 3,
  usernameMax: 32,
  passwordMin: 10,
  passwordMax: 256,
} as const;

// ------------------------------------------------------------------ Accounts

export type Role = 'user' | 'admin';
export type RegistrationMode = 'open' | 'invite' | 'closed';
export type Visibility = 'private' | 'link';

export interface PublicUser {
  id: string;
  username: string;
  role: Role;
}

export interface MeResponse {
  user: PublicUser | null;
  registration: RegistrationMode;
  setupNeeded: boolean;
  /** App address for links and QR codes (the network address in LAN test mode) */
  appUrl: string;
}

export interface AdminUser extends PublicUser {
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  quizCount: number;
  mediaBytes: number;
}

export interface InviteInfo {
  id: string;
  note: string;
  createdAt: string;
  expiresAt: string;
  usesLeft: number;
}

export const USERNAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,30}[A-Za-z0-9]$/;

/** Shared password rules (the client shows them instantly, the server enforces them). */
export function passwordProblem(password: string, username = ''): string | null {
  if (password.length < LIMITS.passwordMin) return `Das Passwort braucht mindestens ${LIMITS.passwordMin} Zeichen.`;
  if (password.length > LIMITS.passwordMax) return `Das Passwort darf höchstens ${LIMITS.passwordMax} Zeichen haben.`;
  if (new Set(password).size < 4) return 'Das Passwort ist zu einfach.';
  const lower = password.toLowerCase();
  if (username.length >= 3 && lower.includes(username.toLowerCase())) return 'Das Passwort darf den Benutzernamen nicht enthalten.';
  if (COMMON_PASSWORDS.some((c) => lower.includes(c))) return 'Das Passwort ist zu leicht zu erraten.';
  return null;
}

const COMMON_PASSWORDS = [
  '123456789', '1234567890', 'qwertzuiop', 'qwertyuiop', 'password', 'passwort', 'asdfghjkl',
  'blitzquiz', 'letmein', 'iloveyou', 'abcdefgh', 'aaaaaaaa', '11111111', '00000000', 'welcome',
  'football', 'sunshine', 'princess', 'admin123', 'trustno1', 'starwars', 'dragon123',
  'schweiz', 'hallo123', 'geheim123', 'master123', 'changeme',
];

export const TIME_LIMITS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240] as const;
export const POINT_MULTIPLIERS = [0, 1, 2] as const;

export type QuestionType = 'single' | 'multi' | 'truefalse';
export type PointMultiplier = (typeof POINT_MULTIPLIERS)[number];

export interface Answer {
  text: string;
  correct: boolean;
}

export interface Question {
  id: string;
  type: QuestionType;
  text: string;
  /** File name in /media or null */
  image: string | null;
  answers: Answer[];
  /** Seconds */
  timeLimit: number;
  points: PointMultiplier;
}

export interface Quiz {
  id: string;
  title: string;
  description: string;
  visibility: Visibility;
  questions: Question[];
  createdAt: string;
  updatedAt: string;
}

export interface QuizSummary {
  id: string;
  ownerName: string;
  visibility: Visibility;
  title: string;
  description: string;
  questionCount: number;
  cover: string | null;
  updatedAt: string;
  problems: number;
}

// ---------------------------------------------------------------- Live game

export type Phase = 'lobby' | 'intro' | 'question' | 'reveal' | 'leaderboard' | 'podium';

/** Question without the solution, as players see it. */
export interface PublicQuestion {
  index: number;
  type: QuestionType;
  text: string;
  image: string | null;
  answers: string[];
  timeLimit: number;
  points: PointMultiplier;
}

export interface PlayerInfo {
  id: string;
  name: string;
  score: number;
  connected: boolean;
}

export interface RankEntry {
  id: string;
  name: string;
  score: number;
  rank: number;
  /** Points from the last question */
  gained: number;
  /** Rank before the last question (for animations), null = new */
  prevRank: number | null;
}

export interface HostState {
  pin: string;
  joinUrl: string;
  quizTitle: string;
  phase: Phase;
  locked: boolean;
  players: PlayerInfo[];
  questionCount: number;
  question: PublicQuestion | null;
  /** Indices of the correct answers, only from phase "reveal" on */
  correct: number[] | null;
  /** Remaining time of the current phase in ms (intro/question) */
  remainingMs: number | null;
  answeredCount: number;
  /** Number of votes per answer, only from phase "reveal" on */
  counts: number[] | null;
  leaderboard: RankEntry[];
}

export interface PlayerResult {
  correct: boolean;
  answered: boolean;
  points: number;
  streak: number;
  correctChoices: number[];
}

export interface PlayerState {
  pin: string;
  playerId: string;
  name: string;
  phase: Phase;
  questionCount: number;
  question: PublicQuestion | null;
  remainingMs: number | null;
  /** The player's own submitted answer for the current question */
  myChoices: number[] | null;
  result: PlayerResult | null;
  score: number;
  rank: number;
  playerCount: number;
  /** Who is directly ahead of the player */
  ahead: { name: string; gap: number } | null;
}

export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'not_found'
  | 'game_not_found'
  | 'locked'
  | 'full'
  | 'name_taken'
  | 'name_invalid'
  | 'already_started'
  | 'quiz_invalid'
  | 'rate_limited'
  | 'too_late';

export type ClientMessage =
  | { t: 'host:create'; quizId: string }
  | { t: 'host:attach'; pin: string }
  | { t: 'host:start' }
  | { t: 'host:next' }
  | { t: 'host:skip' }
  | { t: 'host:lock'; locked: boolean }
  | { t: 'host:kick'; playerId: string }
  | { t: 'host:end' }
  | { t: 'player:join'; pin: string; name: string }
  | { t: 'player:resume'; pin: string; token: string }
  | { t: 'player:answer'; question: number; choices: number[] }
  | { t: 'player:leave' };

export type ServerMessage =
  | { t: 'error'; code: ErrorCode; message: string }
  | { t: 'host:created'; pin: string }
  | { t: 'host:state'; state: HostState }
  | { t: 'player:joined'; pin: string; token: string }
  | { t: 'player:state'; state: PlayerState }
  | { t: 'kicked' }
  | { t: 'ended' };

/** Checks whether a quiz is playable and returns a list of problems. */
export function quizProblems(quiz: Pick<Quiz, 'title' | 'questions'>): string[] {
  const problems: string[] = [];
  if (!quiz.title.trim()) problems.push('Das Quiz hat keinen Titel.');
  if (quiz.questions.length === 0) problems.push('Das Quiz hat keine Fragen.');
  quiz.questions.forEach((q, i) => {
    for (const p of questionProblems(q)) problems.push(`Frage ${i + 1}: ${p}`);
  });
  return problems;
}

export function questionProblems(q: Question): string[] {
  const problems: string[] = [];
  if (!q.text.trim()) problems.push('Fragetext fehlt.');
  // Empty answers are left out when playing – but at least two must be filled in.
  const filled = q.answers.filter((a) => a.text.trim());
  if (filled.length < LIMITS.answersMin) problems.push('Mindestens zwei Antworten ausfüllen.');
  if (q.answers.some((a) => a.correct && !a.text.trim())) problems.push('Eine als richtig markierte Antwort ist leer.');
  else if (!filled.some((a) => a.correct)) problems.push('Keine richtige Antwort markiert.');
  if (q.type === 'truefalse' && q.answers.filter((a) => a.correct).length !== 1)
    problems.push('Bei Wahr/Falsch muss genau eine Antwort richtig sein.');
  return problems;
}
