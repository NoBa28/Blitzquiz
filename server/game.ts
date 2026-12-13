import crypto from 'node:crypto';
import type {
  ErrorCode,
  HostState,
  Phase,
  PlayerResult,
  PlayerState,
  PublicQuestion,
  Question,
  Quiz,
  RankEntry,
  ServerMessage,
} from '../shared/types.ts';
import { LIMITS } from '../shared/types.ts';
import { cleanNickname } from './validate.ts';

/** Connection to a client (WebSocket or test double). */
export interface Client {
  send(msg: ServerMessage): void;
  close(): void;
}

export const INTRO_MS = 4000;
/** Network tolerance: answers arriving shortly after the deadline still count. */
export const ANSWER_GRACE_MS = 300;
export const BASE_POINTS = 1000;
export const STREAK_BONUS = 100;
export const STREAK_BONUS_MAX = 500;
const LOBBY_DISCONNECT_TIMEOUT_MS = 2 * 60_000;
const HOST_UPDATE_THROTTLE_MS = 120;

interface SubmittedAnswer {
  choices: number[];
  elapsedMs: number;
}

interface Player {
  id: string;
  name: string;
  ip: string;
  token: string;
  client: Client | null;
  lastSeen: number;
  score: number;
  streak: number;
  answers: Map<number, SubmittedAnswer>;
  result: PlayerResult | null;
  gained: number;
  rank: number;
  prevRank: number | null;
}

export type GameResult<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string };

const fail = (code: ErrorCode, message: string) => ({ ok: false, code, message }) as const;

/** Points for a correct answer: full points instantly, at least half at the deadline. */
export function scoreFor(elapsedMs: number, timeLimitSec: number, multiplier: number): number {
  const limitMs = timeLimitSec * 1000;
  const ratio = Math.min(Math.max(elapsedMs / limitMs, 0), 1);
  return Math.round(BASE_POINTS * (1 - ratio / 2)) * multiplier;
}

export function isCorrect(question: Question, choices: number[]): boolean {
  if (question.type === 'multi') {
    const correct = question.answers.flatMap((a, i) => (a.correct ? [i] : []));
    return correct.length === choices.length && correct.every((i) => choices.includes(i));
  }
  return choices.length === 1 && question.answers[choices[0]!]?.correct === true;
}

export class Game {
  readonly pin: string;
  readonly quiz: Quiz;
  readonly joinUrl: string;
  readonly createdAt = Date.now();
  /** Account hosting the game – only this one (or an admin) may control it */
  ownerId = '';
  /** Maximum number of players per IP (protection against bot floods) */
  playersPerIp = Infinity;
  phase: Phase = 'lobby';
  locked = false;
  finishedAt: number | null = null;
  hostLastSeen = Date.now();

  private readonly hosts = new Set<Client>();
  private readonly players = new Map<string, Player>();
  private readonly tokens = new Map<string, Player>();
  private qIndex = -1;
  private questionStartedAt = 0;
  private phaseEndsAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private hostUpdateTimer: NodeJS.Timeout | null = null;
  private counts: number[] | null = null;
  private ended = false;
  private readonly onEnd: (game: Game) => void;

  constructor(pin: string, quiz: Quiz, joinUrl: string, onEnd: (game: Game) => void = () => {}) {
    this.pin = pin;
    // Own copy, so that changes in the editor do not affect a running game
    this.quiz = structuredClone(quiz);
    // Answers left empty (optional ones) do not appear in the game
    for (const q of this.quiz.questions) q.answers = q.answers.filter((a) => a.text.trim());
    this.joinUrl = joinUrl;
    this.onEnd = onEnd;
  }

  get isEnded(): boolean {
    return this.ended;
  }

  get hostConnected(): boolean {
    return this.hosts.size > 0;
  }

  get playerCount(): number {
    return this.players.size;
  }

  private get question(): Question | null {
    return this.quiz.questions[this.qIndex] ?? null;
  }

  // ------------------------------------------------------------- Connections

  addHost(client: Client): void {
    this.hosts.add(client);
    this.hostLastSeen = Date.now();
    this.sendHostState(client);
  }

  /** Detaches a disconnected connection (host or player). */
  detach(client: Client): void {
    if (this.hosts.delete(client)) {
      this.hostLastSeen = Date.now();
      return;
    }
    for (const player of this.players.values()) {
      if (player.client === client) {
        player.client = null;
        player.lastSeen = Date.now();
        this.scheduleHostUpdate();
        this.checkAllAnswered();
      }
    }
  }

  join(client: Client, rawName: unknown, ip = ''): GameResult<{ playerId: string; token: string }> {
    if (this.ended || this.phase === 'podium') return fail('already_started', 'Dieses Spiel ist bereits beendet.');
    if (this.locked) return fail('locked', 'Das Spiel ist gesperrt. Frag den Host, ob er es öffnet.');
    if (this.players.size >= LIMITS.playersPerGame) return fail('full', 'Das Spiel ist voll.');
    let fromIp = 0;
    for (const p of this.players.values()) if (p.ip === ip) fromIp++;
    if (fromIp >= this.playersPerIp) return fail('full', 'Aus deinem Netzwerk sind schon zu viele Spieler beigetreten.');
    const name = cleanNickname(rawName);
    if (!name) return fail('name_invalid', 'Bitte gib einen gültigen Namen ein.');
    const key = name.toLocaleLowerCase('de-CH');
    for (const p of this.players.values()) {
      if (p.name.toLocaleLowerCase('de-CH') === key) return fail('name_taken', 'Dieser Name ist schon vergeben.');
    }
    const player: Player = {
      id: crypto.randomBytes(6).toString('base64url'),
      name,
      ip,
      token: crypto.randomBytes(24).toString('base64url'),
      client,
      lastSeen: Date.now(),
      score: 0,
      streak: 0,
      answers: new Map(),
      result: null,
      gained: 0,
      rank: 1,
      prevRank: null,
    };
    this.players.set(player.id, player);
    this.tokens.set(player.token, player);
    if (this.phase !== 'lobby') this.recomputeRanks(false);
    client.send({ t: 'player:joined', pin: this.pin, token: player.token });
    this.sendPlayerState(player);
    this.scheduleHostUpdate();
    return { ok: true, value: { playerId: player.id, token: player.token } };
  }

  resume(client: Client, token: unknown): GameResult<{ playerId: string }> {
    const player = typeof token === 'string' ? this.tokens.get(token) : undefined;
    if (!player || this.ended) return fail('not_found', 'Deine Sitzung ist abgelaufen. Bitte tritt neu bei.');
    if (player.client && player.client !== client) player.client.close();
    player.client = client;
    player.lastSeen = Date.now();
    this.sendPlayerState(player);
    this.scheduleHostUpdate();
    return { ok: true, value: { playerId: player.id } };
  }

  leave(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player) return;
    this.removePlayer(player);
  }

  kick(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player) return;
    player.client?.send({ t: 'kicked' });
    player.client?.close();
    this.removePlayer(player);
  }

  private removePlayer(player: Player): void {
    this.players.delete(player.id);
    this.tokens.delete(player.token);
    if (this.phase !== 'lobby') this.recomputeRanks(false);
    this.scheduleHostUpdate();
    this.checkAllAnswered();
  }

  // ---------------------------------------------------------------- Game flow

  setLocked(locked: boolean): void {
    this.locked = locked;
    this.broadcastHosts();
  }

  start(): GameResult<null> {
    if (this.phase !== 'lobby') return fail('already_started', 'Das Spiel läuft bereits.');
    if (this.players.size === 0) return fail('bad_request', 'Es ist noch niemand beigetreten.');
    // Everyone starts tied in 1st place, so the first leaderboard shows no fake movements
    for (const p of this.players.values()) p.rank = 1;
    this.startIntro(0);
    return { ok: true, value: null };
  }

  /** The host's "next" button. */
  next(): GameResult<null> {
    switch (this.phase) {
      case 'lobby':
        return this.start();
      case 'intro':
        this.startQuestion();
        break;
      case 'question':
        this.reveal();
        break;
      case 'reveal':
        if (this.qIndex >= this.quiz.questions.length - 1) this.finish();
        else this.enterPhase('leaderboard');
        break;
      case 'leaderboard':
        this.startIntro(this.qIndex + 1);
        break;
      case 'podium':
        break;
    }
    return { ok: true, value: null };
  }

  /** End the question early. */
  skip(): void {
    if (this.phase === 'intro') this.startQuestion();
    else if (this.phase === 'question') this.reveal();
  }

  answer(playerId: string, questionIndex: unknown, rawChoices: unknown): GameResult<null> {
    const player = this.players.get(playerId);
    const question = this.question;
    if (!player || !question) return fail('bad_request', 'Ungültige Antwort.');
    if (this.phase !== 'question' || questionIndex !== this.qIndex)
      return fail('too_late', 'Zu spät – die Zeit ist abgelaufen.');
    if (player.answers.has(this.qIndex)) return fail('bad_request', 'Du hast bereits geantwortet.');
    if (!Array.isArray(rawChoices) || rawChoices.length === 0 || rawChoices.length > question.answers.length)
      return fail('bad_request', 'Ungültige Antwort.');
    const choices = [...new Set(rawChoices)];
    if (
      choices.length !== rawChoices.length ||
      !choices.every((c) => Number.isInteger(c) && c >= 0 && c < question.answers.length) ||
      (question.type !== 'multi' && choices.length !== 1)
    )
      return fail('bad_request', 'Ungültige Antwort.');

    const elapsedMs = Math.max(0, Date.now() - this.questionStartedAt);
    player.answers.set(this.qIndex, { choices: (choices as number[]).sort((a, b) => a - b), elapsedMs });
    this.sendPlayerState(player);
    this.scheduleHostUpdate();
    this.checkAllAnswered();
    return { ok: true, value: null };
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.clearTimer();
    if (this.hostUpdateTimer) clearTimeout(this.hostUpdateTimer);
    for (const client of [...this.hosts, ...[...this.players.values()].map((p) => p.client)]) {
      client?.send({ t: 'ended' });
    }
    this.hosts.clear();
    this.onEnd(this);
  }

  /** Clean up players who have been disconnected in the lobby for a long time. */
  sweep(now = Date.now()): void {
    if (this.phase !== 'lobby') return;
    let changed = false;
    for (const player of [...this.players.values()]) {
      if (!player.client && now - player.lastSeen > LOBBY_DISCONNECT_TIMEOUT_MS) {
        this.players.delete(player.id);
        this.tokens.delete(player.token);
        changed = true;
      }
    }
    if (changed) this.broadcastHosts();
  }

  private startIntro(index: number): void {
    this.qIndex = index;
    this.counts = null;
    for (const p of this.players.values()) p.result = null;
    this.enterPhase('intro', INTRO_MS, () => this.startQuestion());
  }

  private startQuestion(): void {
    const question = this.question;
    if (!question) return this.finish();
    this.questionStartedAt = Date.now();
    this.enterPhase('question', question.timeLimit * 1000, () => this.reveal(), ANSWER_GRACE_MS);
  }

  private checkAllAnswered(): void {
    if (this.phase !== 'question') return;
    const active = [...this.players.values()].filter((p) => p.client);
    if (active.length > 0 && active.every((p) => p.answers.has(this.qIndex))) this.reveal();
  }

  private reveal(): void {
    const question = this.question;
    if (this.phase !== 'question' || !question) return;
    const correctChoices = question.answers.flatMap((a, i) => (a.correct ? [i] : []));
    this.counts = question.answers.map(() => 0);

    for (const player of this.players.values()) {
      const submitted = player.answers.get(this.qIndex);
      submitted?.choices.forEach((c) => this.counts![c]!++);
      const correct = !!submitted && isCorrect(question, submitted.choices);
      let points = 0;
      if (correct) {
        player.streak++;
        if (question.points > 0) {
          points = scoreFor(submitted.elapsedMs, question.timeLimit, question.points);
          points += Math.min((player.streak - 1) * STREAK_BONUS, STREAK_BONUS_MAX);
        }
      } else {
        player.streak = 0;
      }
      player.score += points;
      player.gained = points;
      player.result = { correct, answered: !!submitted, points, streak: player.streak, correctChoices };
    }
    this.recomputeRanks(true);
    this.enterPhase('reveal');
  }

  private finish(): void {
    this.finishedAt = Date.now();
    this.enterPhase('podium');
  }

  private enterPhase(phase: Phase, durationMs = 0, onTimeout?: () => void, graceMs = 0): void {
    this.clearTimer();
    this.phase = phase;
    this.phaseEndsAt = durationMs ? Date.now() + durationMs : 0;
    if (onTimeout && durationMs) this.timer = setTimeout(onTimeout, durationMs + graceMs);
    this.broadcast();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private recomputeRanks(rememberPrevious: boolean): void {
    const sorted = this.sortedPlayers();
    let rank = 0;
    let lastScore = Number.NaN;
    sorted.forEach((p, i) => {
      if (p.score !== lastScore) rank = i + 1;
      lastScore = p.score;
      if (rememberPrevious) p.prevRank = p.rank;
      p.rank = rank;
    });
  }

  private sortedPlayers(): Player[] {
    return [...this.players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de-CH'));
  }

  // ---------------------------------------------------------------------- Views

  private publicQuestion(): PublicQuestion | null {
    const q = this.question;
    if (!q || this.phase === 'lobby' || this.phase === 'podium') return null;
    return {
      index: this.qIndex,
      type: q.type,
      text: q.text,
      image: q.image,
      answers: q.answers.map((a) => a.text),
      timeLimit: q.timeLimit,
      points: q.points,
    };
  }

  private remainingMs(): number | null {
    if (!this.phaseEndsAt) return null;
    return Math.max(0, this.phaseEndsAt - Date.now());
  }

  hostState(): HostState {
    const revealed = this.phase === 'reveal' || this.phase === 'leaderboard';
    const q = this.question;
    let leaderboard: RankEntry[] = [];
    if (this.phase === 'leaderboard' || this.phase === 'podium' || this.phase === 'reveal') {
      const list = this.sortedPlayers();
      leaderboard = (this.phase === 'podium' ? list : list.slice(0, 5)).map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        rank: p.rank,
        gained: p.gained,
        prevRank: p.prevRank,
      }));
    }
    return {
      pin: this.pin,
      joinUrl: this.joinUrl,
      quizTitle: this.quiz.title,
      phase: this.phase,
      locked: this.locked,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        connected: !!p.client,
      })),
      questionCount: this.quiz.questions.length,
      question: this.publicQuestion(),
      correct: revealed && q ? q.answers.flatMap((a, i) => (a.correct ? [i] : [])) : null,
      remainingMs: this.remainingMs(),
      answeredCount: [...this.players.values()].filter((p) => p.answers.has(this.qIndex)).length,
      counts: revealed ? this.counts : null,
      leaderboard,
    };
  }

  playerState(player: Player): PlayerState {
    let ahead: PlayerState['ahead'] = null;
    if (this.phase !== 'lobby') {
      const sorted = this.sortedPlayers();
      const idx = sorted.indexOf(player);
      const better = sorted
        .slice(0, idx)
        .reverse()
        .find((p) => p.score > player.score);
      if (better) ahead = { name: better.name, gap: better.score - player.score };
    }
    const submitted = player.answers.get(this.qIndex);
    return {
      pin: this.pin,
      playerId: player.id,
      name: player.name,
      phase: this.phase,
      questionCount: this.quiz.questions.length,
      question: this.publicQuestion(),
      remainingMs: this.remainingMs(),
      myChoices: this.phase === 'question' || this.phase === 'reveal' ? (submitted?.choices ?? null) : null,
      result: this.phase === 'reveal' ? player.result : null,
      score: player.score,
      rank: player.rank,
      playerCount: this.players.size,
      ahead,
    };
  }

  private sendHostState(client: Client): void {
    client.send({ t: 'host:state', state: this.hostState() });
  }

  private sendPlayerState(player: Player): void {
    player.client?.send({ t: 'player:state', state: this.playerState(player) });
  }

  private broadcastHosts(): void {
    if (this.hostUpdateTimer) {
      clearTimeout(this.hostUpdateTimer);
      this.hostUpdateTimer = null;
    }
    if (this.hosts.size === 0) return;
    const msg: ServerMessage = { t: 'host:state', state: this.hostState() };
    for (const client of this.hosts) client.send(msg);
  }

  /** Batches frequent host updates (e.g. many answers at once). */
  private scheduleHostUpdate(): void {
    if (this.hostUpdateTimer || this.ended) return;
    this.hostUpdateTimer = setTimeout(() => {
      this.hostUpdateTimer = null;
      this.broadcastHosts();
    }, HOST_UPDATE_THROTTLE_MS);
  }

  private broadcast(): void {
    this.broadcastHosts();
    for (const player of this.players.values()) this.sendPlayerState(player);
  }
}
