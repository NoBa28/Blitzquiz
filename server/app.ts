import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { LIMITS } from '../shared/types.ts';
import { AccountError, Accounts } from './accounts.ts';
import { databaseFile, openDatabase } from './db.ts';
import { importLegacyJson } from './legacy.ts';
import { BusyError, newSecret } from './auth.ts';
import { proxyTrustWarning } from './clientip.ts';
import type { Config } from './config.ts';
import { GameRegistry } from './games.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { Context } from './routes/context.ts';
import { quizRoutes } from './routes/quizzes.ts';
import { QuotaError, Store } from './store.ts';
import { ValidationError } from './validate.ts';
import { isAllowedOrigin, registerWebSocket } from './ws.ts';

export async function buildApp(config: Config) {
  const app = Fastify({
    bodyLimit: 1024 * 1024,
    maxParamLength: 200,
    // Cut off slow clients (Slowloris)
    requestTimeout: 30_000,
    // No logging of every request (data minimization); errors and audit events are logged
    disableRequestLogging: true,
    logger: {
      level: config.logLevel,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'password', 'token'],
    },
  });

  await fs.promises.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  const db = openDatabase(databaseFile(config.dataDir));
  // One-time: take over data from the earlier JSON storage
  const legacy = importLegacyJson(db, config.dataDir);
  if (legacy)
    app.log.info(
      legacy,
      `Imported earlier JSON data into the database (${legacy.users} accounts, ${legacy.quizzes} quizzes). Backup: ${legacy.backupDir}`,
    );
  const store = new Store(db, config.dataDir, {
    maxQuizzes: config.maxQuizzes,
    maxQuizzesPerUser: config.maxQuizzesPerUser,
    maxMediaBytes: config.maxMediaBytes,
  });
  await store.init();
  const accounts = new Accounts(db, {
    idleMs: config.sessionIdleDays * 24 * 60 * 60_000,
    absoluteMs: config.sessionMaxDays * 24 * 60 * 60_000,
  });
  await accounts.init();
  const games = new GameRegistry(config.appUrl);
  const ctx = new Context(config, accounts, store, games);
  const trustWarning = proxyTrustWarning({ proxyIpHeader: config.proxyIpHeader, proxySecret: config.proxySecret });
  if (trustWarning) app.log.warn(trustWarning);

  // First-time setup: as long as there is no admin, a one-time link is written to the log.
  if (!accounts.hasAdmin()) {
    ctx.setupToken = newSecret();
    app.log.warn(
      `\n\n  No admin account yet. Set one up via this one-time link:\n  ${config.appUrl}/setup#token=${ctx.setupToken}\n`,
    );
  }

  // ------------------------------------------------------- Security headers
  const wsOrigin = config.appUrl.replace(/^http/, 'ws');
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${wsOrigin}`,
    "manifest-src 'self'",
    "worker-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  app.addHook('onSend', async (req, reply) => {
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', csp);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()',
    );
    // Never cache responses containing account data
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  // CSRF protection: state-changing requests only from our own origin (in addition to SameSite=Strict cookies).
  app.addHook('onRequest', async (req, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    if (!isAllowedOrigin(config, req.headers.origin)) {
      ctx.audit(req, 'csrf_blocked', { origin: req.headers.origin ?? null, url: req.url.split('?')[0] });
      return reply.code(403).send({ error: 'Ungültige Herkunft der Anfrage.' });
    }
  });

  // Only accept JSON and images (no text/plain → no "simple" cross-site forms)
  app.removeContentTypeParser('text/plain');
  app.addContentTypeParser(
    ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
    { parseAs: 'buffer', bodyLimit: LIMITS.imageBytes },
    (_req, body, done) => done(null, body),
  );

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AccountError || err instanceof ValidationError) return reply.code(400).send({ error: err.message });
    if (err instanceof QuotaError) return reply.code(507).send({ error: err.message });
    if (err instanceof BusyError) return reply.code(503).send({ error: err.message });
    const e = err as { statusCode?: number };
    const status = e.statusCode ?? 500;
    if (status >= 500) req.log.error({ err, url: req.url.split('?')[0] }, 'request failed');
    const message =
      status === 413
        ? 'Die Anfrage ist zu gross.'
        : status === 415
          ? 'Nicht unterstütztes Format.'
          : status >= 500
            ? 'Interner Fehler.'
            : 'Ungültige Anfrage.';
    return reply.code(status).send({ error: message });
  });

  // Log rejected requests briefly (without query strings and bodies)
  app.addHook('onResponse', async (req, reply) => {
    if (reply.statusCode >= 400 && reply.statusCode !== 404)
      req.log.info({ method: req.method, path: req.url.split('?')[0], status: reply.statusCode }, 'request rejected');
  });

  // -------------------------------------------------------------- Routes
  app.get('/healthz', async () => ({ ok: true }));

  await authRoutes(app, ctx);
  await quizRoutes(app, ctx);
  await adminRoutes(app, ctx);

  // ------------------------------------------------------------ WebSocket
  await app.register(fastifyWebsocket, { options: { maxPayload: 16 * 1024, perMessageDeflate: false } });
  await app.register(async (scope) =>
    registerWebSocket(scope, { config, accounts, games, store, pinLimiter: ctx.limits.pin, clientIp: ctx.clientIp }),
  );

  // ---------------------------------------------------- Frontend (SPA)
  const indexFile = path.join(config.staticDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    await app.register(fastifyStatic, {
      root: config.staticDir,
      wildcard: false,
      index: false,
      dotfiles: 'deny',
      setHeaders(reply, filePath) {
        reply.header(
          'Cache-Control',
          filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
    const indexHtml = fs.readFileSync(indexFile);
    app.setNotFoundHandler((req, reply) => {
      if (!['GET', 'HEAD'].includes(req.method) || req.url.startsWith('/api/') || req.url.startsWith('/media/'))
        return reply.code(404).send({ error: 'Nicht gefunden.' });
      return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(indexHtml);
    });
  } else {
    app.log.warn('No frontend build found (dist/). Run "npm run build" first, or use "npm run dev".');
  }

  app.addHook('onClose', async () => {
    games.endAll();
    await accounts.close();
    db.close();
  });

  // Daily cleanup: orphaned images, optionally old quizzes, recalculate storage quotas
  const maintenance = async () => {
    try {
      const r = await store.collectGarbage(config.retentionDays);
      if (r.quizzes || r.images) app.log.info(r, 'cleanup done');
      await accounts.syncMediaUsage(await store.mediaUsageByOwner());
    } catch (err) {
      app.log.error({ err }, 'maintenance failed');
    }
  };
  setTimeout(maintenance, 60_000).unref();
  setInterval(maintenance, 24 * 60 * 60_000).unref();

  return { app, store, games, accounts, ctx, db };
}
