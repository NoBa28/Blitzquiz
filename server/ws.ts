import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { quizProblems, type ClientMessage, type ErrorCode, type ServerMessage } from '../shared/types.ts';
import type { Accounts, User } from './accounts.ts';
import { parseCookies, SESSION_COOKIE } from './auth.ts';
import type { ClientIpResolver } from './clientip.ts';
import type { Config } from './config.ts';
import type { Client, Game } from './game.ts';
import type { GameRegistry } from './games.ts';
import type { RateLimiter } from './ratelimit.ts';
import { publicQuiz, type Store } from './store.ts';

const MAX_MESSAGE_BYTES = 8 * 1024;
const HEARTBEAT_MS = 25_000;
const MSG_LIMIT = 40;
const MSG_WINDOW_MS = 10_000;

interface Deps {
  config: Config;
  accounts: Accounts;
  games: GameRegistry;
  store: Store;
  /** Counts wrong PIN attempts per IP (shared with the HTTP API). */
  pinLimiter: RateLimiter;
  /** Resolves the client IP (socket address or trusted proxy header) */
  clientIp: ClientIpResolver;
}

/** Browsers always send an Origin header with WebSockets and state-changing requests. */
export function isAllowedOrigin(config: Config, origin: string | undefined): boolean {
  return origin !== undefined && config.allowedOrigins.has(origin);
}

export async function registerWebSocket(app: FastifyInstance, deps: Deps): Promise<void> {
  const { config, accounts, games, store, pinLimiter, clientIp } = deps;
  const perIp = new Map<string, number>();
  let total = 0;

  app.get(
    '/ws',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        // Foreign websites must not open a connection on the visitor's behalf (cross-site WebSocket hijacking)
        if (!isAllowedOrigin(config, req.headers.origin)) {
          return reply.code(403).send({ error: 'forbidden_origin' });
        }
        if (total >= config.socketsTotal || (perIp.get(clientIp(req)) ?? 0) >= config.socketsPerIp) {
          return reply.code(429).send({ error: 'too_many_connections' });
        }
      },
    },
    (socket: WebSocket, req) => {
      const ip = clientIp(req);
      const sessionToken = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      total++;
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);

      let game: Game | null = null;
      let role: 'host' | 'player' | null = null;
      let playerId: string | null = null;
      let alive = true;
      let msgCount = 0;
      let msgWindowStart = Date.now();

      const client: Client = {
        send(msg: ServerMessage) {
          if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
        },
        close() {
          socket.close(4000, 'replaced');
        },
      };

      const error = (code: ErrorCode, message: string) => client.send({ t: 'error', code, message });

      /** Re-check the session on every host action: logging out/disabling takes effect immediately. */
      const currentUser = (): User | null => accounts.resolveSession(sessionToken);

      const leaveCurrent = () => {
        game?.detach(client);
        game = null;
        role = null;
        playerId = null;
      };

      const heartbeat = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, HEARTBEAT_MS);
      socket.on('pong', () => {
        alive = true;
      });

      socket.on('close', () => {
        clearInterval(heartbeat);
        leaveCurrent();
        total--;
        const n = (perIp.get(ip) ?? 1) - 1;
        if (n <= 0) perIp.delete(ip);
        else perIp.set(ip, n);
      });

      socket.on('message', (raw, isBinary) => {
        alive = true;
        const now = Date.now();
        if (now - msgWindowStart > MSG_WINDOW_MS) {
          msgWindowStart = now;
          msgCount = 0;
        }
        if (++msgCount > MSG_LIMIT) {
          error('rate_limited', 'Zu viele Nachrichten.');
          return socket.close(4008, 'rate limited');
        }
        const size = Array.isArray(raw) ? raw.reduce((n, b) => n + b.length, 0) : raw.byteLength;
        if (isBinary || size > MAX_MESSAGE_BYTES) return error('bad_request', 'Ungültige Nachricht.');

        let msg: ClientMessage;
        try {
          msg = JSON.parse(raw.toString()) as ClientMessage;
          if (typeof msg !== 'object' || msg === null || typeof msg.t !== 'string') throw new Error();
        } catch {
          return error('bad_request', 'Ungültige Nachricht.');
        }

        handle(msg).catch((err: unknown) => {
          req.log.error({ err }, 'ws handler failed');
          error('bad_request', 'Interner Fehler.');
        });
      });

      const findGame = (pin: unknown): Game | null => {
        if (pinLimiter.isBlocked(ip)) {
          error('rate_limited', 'Zu viele Versuche. Bitte warte ein paar Minuten.');
          return null;
        }
        const found = games.get(pin);
        if (!found) {
          pinLimiter.hit(ip);
          error('game_not_found', 'Kein Spiel mit dieser PIN gefunden.');
        }
        return found;
      };

      async function handle(msg: ClientMessage): Promise<void> {
        if (msg.t.startsWith('host:')) {
          const user = currentUser();
          if (!user) {
            if (role === 'host') leaveCurrent();
            return error('unauthorized', 'Bitte melde dich an, um ein Spiel zu leiten.');
          }
          const isAdmin = user.role === 'admin';

          if (msg.t === 'host:create') {
            const quiz = typeof msg.quizId === 'string' ? await store.get(msg.quizId).catch(() => null) : null;
            // May host: the owner, an admin, or any signed-in user for quizzes shared via link
            if (!quiz || (quiz.ownerId !== user.id && quiz.visibility !== 'link' && !isAdmin))
              return error('not_found', 'Quiz nicht gefunden.');
            const problems = quizProblems(quiz);
            if (problems.length) return error('quiz_invalid', problems.slice(0, 3).join(' '));
            const created = games.create(publicQuiz(quiz), user.id, {
              maxPerUser: isAdmin ? Infinity : config.gamesPerUser,
              playersPerIp: config.playersPerIp,
            });
            if (created === 'server_full') return error('full', 'Der Server hat gerade zu viele laufende Spiele.');
            if (created === 'user_limit')
              return error('rate_limited', 'Du leitest schon zu viele Spiele gleichzeitig. Beende zuerst ein anderes.');
            leaveCurrent();
            game = created;
            role = 'host';
            client.send({ t: 'host:created', pin: created.pin });
            created.addHost(client);
            void store.touch(quiz.id).catch(() => {});
            req.log.info({ userId: user.id, pin: created.pin }, 'game created');
            return;
          }
          if (msg.t === 'host:attach') {
            const found = games.get(msg.pin);
            if (!found || (found.ownerId !== user.id && !isAdmin))
              return error('game_not_found', 'Dieses Spiel existiert nicht mehr oder gehört nicht zu deinem Konto.');
            leaveCurrent();
            game = found;
            role = 'host';
            found.addHost(client);
            return;
          }
          if (role !== 'host' || !game || (game.ownerId !== user.id && !isAdmin))
            return error('bad_request', 'Kein aktives Spiel.');
          switch (msg.t) {
            case 'host:start': {
              const r = game.start();
              if (!r.ok) error(r.code, r.message);
              return;
            }
            case 'host:next': {
              const r = game.next();
              if (!r.ok) error(r.code, r.message);
              return;
            }
            case 'host:skip':
              return game.skip();
            case 'host:lock':
              return game.setLocked(msg.locked === true);
            case 'host:kick':
              if (typeof msg.playerId === 'string') game.kick(msg.playerId);
              return;
            case 'host:end':
              game.end();
              game = null;
              role = null;
              return;
          }
          return error('bad_request', 'Unbekannte Aktion.');
        }

        switch (msg.t) {
          case 'player:join': {
            const found = findGame(msg.pin);
            if (!found) return;
            leaveCurrent();
            const r = found.join(client, msg.name, ip);
            if (!r.ok) return error(r.code, r.message);
            game = found;
            role = 'player';
            playerId = r.value.playerId;
            return;
          }
          case 'player:resume': {
            const found = findGame(msg.pin);
            if (!found) return;
            leaveCurrent();
            const r = found.resume(client, msg.token);
            if (!r.ok) return error(r.code, r.message);
            game = found;
            role = 'player';
            playerId = r.value.playerId;
            return;
          }
          case 'player:answer': {
            if (role !== 'player' || !game || !playerId) return error('bad_request', 'Du bist in keinem Spiel.');
            const r = game.answer(playerId, msg.question, msg.choices);
            if (!r.ok) error(r.code, r.message);
            return;
          }
          case 'player:leave': {
            if (role === 'player' && game && playerId) game.leave(playerId);
            leaveCurrent();
            return;
          }
        }
        error('bad_request', 'Unbekannte Aktion.');
      }
    },
  );
}
