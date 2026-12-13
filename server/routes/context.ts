import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Accounts, User } from '../accounts.ts';
import { parseCookies, SESSION_COOKIE } from '../auth.ts';
import { createClientIpResolver, type ClientIpResolver } from '../clientip.ts';
import type { Config } from '../config.ts';
import type { GameRegistry } from '../games.ts';
import { RateLimiter } from '../ratelimit.ts';
import type { Store } from '../store.ts';

/** Shared dependencies of all routes. */
export class Context {
  readonly config: Config;
  readonly accounts: Accounts;
  readonly store: Store;
  readonly games: GameRegistry;
  /** One-time token for first-time setup (only while no admin exists) */
  setupToken: string | null = null;

  readonly limits: Record<'loginIp' | 'loginUser' | 'register' | 'pin' | 'create' | 'upload' | 'reset', RateLimiter>;

  private readonly userCache = new WeakMap<FastifyRequest, User | null>();

  /** Client IP for rate limits, audit logs and WebSockets (see clientip.ts). Never use req.ip directly. */
  readonly clientIp: ClientIpResolver;

  constructor(config: Config, accounts: Accounts, store: Store, games: GameRegistry) {
    this.config = config;
    this.accounts = accounts;
    this.store = store;
    this.games = games;
    this.clientIp = createClientIpResolver({ proxyIpHeader: config.proxyIpHeader, proxySecret: config.proxySecret });
    const hour = 60 * 60_000;
    this.limits = {
      loginIp: new RateLimiter(10, 15 * 60_000),
      loginUser: new RateLimiter(20, hour),
      register: new RateLimiter(config.registrationsPerHour, hour),
      pin: new RateLimiter(60, 5 * 60_000),
      create: new RateLimiter(config.createsPerHour, hour),
      upload: new RateLimiter(config.uploadsPerHour, hour),
      reset: new RateLimiter(10, 15 * 60_000),
    };
  }

  ip(req: FastifyRequest): string {
    return this.clientIp(req);
  }

  sessionToken(req: FastifyRequest): string | undefined {
    return parseCookies(req.headers.cookie)[SESSION_COOKIE];
  }

  /** Signed-in user of this request or null. */
  user(req: FastifyRequest): User | null {
    if (!this.userCache.has(req)) this.userCache.set(req, this.accounts.resolveSession(this.sessionToken(req)));
    return this.userCache.get(req) ?? null;
  }

  /** preHandler: signed-in users only. */
  requireUser = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!this.user(req)) return reply.code(401).send({ error: 'Bitte melde dich an.' });
  };

  /** preHandler: admins only. */
  requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    const user = this.user(req);
    if (!user) return reply.code(401).send({ error: 'Bitte melde dich an.' });
    if (user.role !== 'admin') return reply.code(403).send({ error: 'Keine Berechtigung.' });
  };

  /** Logs security-relevant events consistently. */
  audit(req: FastifyRequest, event: string, details: Record<string, unknown> = {}) {
    req.log.info({ audit: event, ip: this.ip(req), userId: this.user(req)?.id, ...details }, `audit: ${event}`);
  }
}
