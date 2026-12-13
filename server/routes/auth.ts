import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MeResponse } from '../../shared/types.ts';
import { toPublicUser, type User } from '../accounts.ts';
import { safeEqual, sessionCookie } from '../auth.ts';
import type { Context } from './context.ts';

type Body = Record<string, unknown>;
const body = (req: FastifyRequest): Body =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {};

export async function authRoutes(app: FastifyInstance, ctx: Context): Promise<void> {
  const { accounts, config } = ctx;

  async function startSession(reply: FastifyReply, user: User) {
    const { token, maxAgeSec } = await accounts.createSession(user.id);
    reply.header('Set-Cookie', sessionCookie(token, maxAgeSec, config.secureCookies));
  }

  const clearSession = (reply: FastifyReply) =>
    reply.header('Set-Cookie', sessionCookie('', 0, config.secureCookies));

  app.get('/api/auth/me', async (req): Promise<MeResponse> => {
    const user = ctx.user(req);
    return {
      user: user ? toPublicUser(user) : null,
      registration: config.registration,
      setupNeeded: ctx.setupToken !== null,
      appUrl: config.appUrl,
    };
  });

  // ------------------------------------------------------------- Registration
  app.post('/api/auth/register', async (req, reply) => {
    const { username, password, invite: code } = body(req);
    if (config.registration === 'closed')
      return reply.code(403).send({ error: 'Die Registrierung ist geschlossen.' });
    const invite = config.registration === 'invite' ? accounts.findInvite(code) : undefined;
    if (config.registration === 'invite' && !invite)
      return reply.code(403).send({ error: 'Für die Registrierung brauchst du einen gültigen Einladungslink.' });
    if (accounts.countUsers() >= config.maxUsers)
      return reply.code(503).send({ error: 'Es können zurzeit keine neuen Konten erstellt werden.' });
    if (!ctx.limits.register.hit(ctx.ip(req)))
      return reply.code(429).send({ error: 'Zu viele Registrierungen. Bitte versuche es später wieder.' });

    // The invite is consumed atomically when the account is created
    const user = await accounts.createUser(username, password, 'user', invite ? code : undefined);
    ctx.audit(req, 'register', { userId: user.id, username: user.username, invite: invite?.id });
    await startSession(reply, user);
    return reply.code(201).send({ user: toPublicUser(user) });
  });

  app.post('/api/auth/invite-check', async (req) => {
    if (config.registration !== 'invite') return { valid: config.registration === 'open' };
    return { valid: !!accounts.findInvite(body(req).code) };
  });

  // -------------------------------------------------------------------- Login
  app.post('/api/auth/login', async (req, reply) => {
    const { username, password } = body(req);
    const userKey = typeof username === 'string' ? username.trim().toLowerCase().slice(0, 64) : '';
    if (ctx.limits.loginIp.isBlocked(ctx.ip(req)) || ctx.limits.loginUser.isBlocked(userKey)) {
      ctx.audit(req, 'login_blocked', { username: userKey });
      return reply.code(429).send({ error: 'Zu viele Fehlversuche. Bitte warte 15 Minuten.' });
    }
    const user = await accounts.verifyLogin(username, password);
    if (!user) {
      ctx.limits.loginIp.hit(ctx.ip(req));
      ctx.limits.loginUser.hit(userKey);
      ctx.audit(req, 'login_failed', { username: userKey });
      // Deliberately the same message for "unknown", "wrong" and "disabled": no probing of accounts
      return reply.code(401).send({ error: 'Benutzername oder Passwort ist falsch.' });
    }
    ctx.limits.loginIp.reset(ctx.ip(req));
    ctx.limits.loginUser.reset(userKey);
    // New session on every login (protection against session fixation); a possible old one is discarded
    await accounts.revokeSession(ctx.sessionToken(req));
    await startSession(reply, user);
    ctx.audit(req, 'login', { userId: user.id });
    return { user: toPublicUser(user) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await accounts.revokeSession(ctx.sessionToken(req));
    clearSession(reply);
    return { ok: true };
  });

  // ------------------------------------------------------------- Account
  app.post('/api/auth/logout-all', { preHandler: ctx.requireUser }, async (req, reply) => {
    const user = ctx.user(req)!;
    await accounts.revokeAllSessions(user.id);
    clearSession(reply);
    ctx.audit(req, 'logout_all');
    return { ok: true };
  });

  app.post('/api/auth/password', { preHandler: ctx.requireUser }, async (req, reply) => {
    const user = ctx.user(req)!;
    if (!ctx.limits.loginIp.hit(`pw:${user.id}`))
      return reply.code(429).send({ error: 'Zu viele Versuche. Bitte warte 15 Minuten.' });
    const { current, next } = body(req);
    await accounts.changePassword(user, current, next, ctx.sessionToken(req));
    ctx.audit(req, 'password_changed');
    return { ok: true };
  });

  app.delete('/api/auth/account', { preHandler: ctx.requireUser }, async (req, reply) => {
    const user = ctx.user(req)!;
    const verified = await accounts.verifyLogin(user.username, body(req).password);
    if (!verified) return reply.code(403).send({ error: 'Das Passwort ist falsch.' });
    if (user.role === 'admin' && accounts.countActiveAdmins() <= 1)
      return reply.code(409).send({ error: 'Du bist der einzige Admin. Ernenne zuerst einen weiteren Admin.' });
    ctx.games.endAllOf(user.id);
    const quizzes = await ctx.store.deleteAllOf(user.id);
    await accounts.deleteUser(user.id);
    clearSession(reply);
    ctx.audit(req, 'account_deleted', { userId: user.id, quizzes });
    return { ok: true };
  });

  // ------------------------------------------------------ Password reset
  app.post('/api/auth/reset', async (req, reply) => {
    if (!ctx.limits.reset.hit(ctx.ip(req)))
      return reply.code(429).send({ error: 'Zu viele Versuche. Bitte warte 15 Minuten.' });
    const { token, password } = body(req);
    const user = await accounts.resetPassword(token, password);
    ctx.audit(req, 'password_reset', { userId: user.id });
    await startSession(reply, user);
    return { user: toPublicUser(user) };
  });

  // ---------------------------------------------------- First-time setup
  app.post('/api/setup', async (req, reply) => {
    const { token, username, password } = body(req);
    if (!ctx.setupToken) return reply.code(404).send({ error: 'Die Einrichtung ist bereits abgeschlossen.' });
    if (!ctx.limits.reset.hit(ctx.ip(req)))
      return reply.code(429).send({ error: 'Zu viele Versuche. Bitte warte 15 Minuten.' });
    if (typeof token !== 'string' || !safeEqual(token, ctx.setupToken)) {
      ctx.audit(req, 'setup_failed');
      return reply.code(403).send({ error: 'Der Einrichtungslink ist ungültig. Den richtigen Link findest du im Terminal.' });
    }
    const user = await accounts.createUser(username, password, 'admin');
    ctx.setupToken = null;
    ctx.audit(req, 'setup_admin_created', { userId: user.id, username: user.username });
    await startSession(reply, user);
    return reply.code(201).send({ user: toPublicUser(user) });
  });
}
