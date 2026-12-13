import crypto from 'node:crypto';
import type { Quiz } from '../shared/types.ts';
import { Game } from './game.ts';

const HOST_ABSENT_MAX_MS = 20 * 60_000;
const FINISHED_MAX_MS = 60 * 60_000;
const GAME_MAX_AGE_MS = 12 * 60 * 60_000;
const MAX_GAMES = 200;

/** Manages running games in memory. */
export class GameRegistry {
  private readonly games = new Map<string, Game>();
  private readonly appUrl: string;

  constructor(appUrl: string) {
    this.appUrl = appUrl;
    setInterval(() => this.sweep(), 15_000).unref();
  }

  get size(): number {
    return this.games.size;
  }

  /** Creates a game or returns the reason why that is not possible. */
  create(quiz: Quiz, ownerId: string, opts: { maxPerUser?: number; playersPerIp?: number } = {}): Game | 'server_full' | 'user_limit' {
    if (this.games.size >= MAX_GAMES) return 'server_full';
    if (this.countFor(ownerId) >= (opts.maxPerUser ?? Infinity)) return 'user_limit';
    let pin: string;
    do pin = String(crypto.randomInt(100_000, 1_000_000));
    while (this.games.has(pin));
    const game = new Game(pin, quiz, `${this.appUrl}/?pin=${pin}`, (g) => this.games.delete(g.pin));
    game.ownerId = ownerId;
    game.playersPerIp = opts.playersPerIp ?? Infinity;
    this.games.set(pin, game);
    return game;
  }

  countFor(ownerId: string): number {
    let n = 0;
    for (const g of this.games.values()) if (!g.isEnded && g.ownerId === ownerId) n++;
    return n;
  }

  /** Ends all games of an account (e.g. when it is disabled or deleted). */
  endAllOf(ownerId: string): void {
    for (const g of [...this.games.values()]) if (g.ownerId === ownerId) g.end();
  }

  get(pin: unknown): Game | null {
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return null;
    const game = this.games.get(pin);
    return game && !game.isEnded ? game : null;
  }

  sweep(now = Date.now()): void {
    for (const game of [...this.games.values()]) {
      const hostGone = !game.hostConnected && now - game.hostLastSeen > HOST_ABSENT_MAX_MS;
      const finishedLongAgo = game.finishedAt !== null && now - game.finishedAt > FINISHED_MAX_MS;
      const tooOld = now - game.createdAt > GAME_MAX_AGE_MS;
      if (hostGone || finishedLongAgo || tooOld) game.end();
      else game.sweep(now);
    }
  }

  endAll(): void {
    for (const game of [...this.games.values()]) game.end();
  }
}
