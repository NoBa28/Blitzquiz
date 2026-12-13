import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { LIMITS, quizProblems } from '../../shared/types.ts';
import { IMAGE_MIME, publicQuiz, QuotaError, summarize, type StoredQuiz } from '../store.ts';
import { ValidationError } from '../validate.ts';
import type { Context } from './context.ts';

type IdRequest = FastifyRequest<{ Params: { id: string } }>;

const blankQuiz = {
  title: 'Neues Quiz',
  description: '',
  visibility: 'private',
  questions: [
    {
      type: 'single',
      text: '',
      answers: [
        { text: '', correct: true },
        { text: '', correct: false },
        { text: '', correct: false },
        { text: '', correct: false },
      ],
      timeLimit: 20,
      points: 1,
    },
  ],
};

export async function quizRoutes(app: FastifyInstance, ctx: Context): Promise<void> {
  const { store, accounts, config } = ctx;

  const ownerName = (q: StoredQuiz) => accounts.get(q.ownerId)?.username ?? 'gelöscht';

  /** May the signed-in user edit this quiz? (owner or admin) */
  async function loadOwned(req: IdRequest, reply: FastifyReply): Promise<StoredQuiz | null> {
    const user = ctx.user(req)!;
    const quiz = await store.get(req.params.id);
    // We report foreign quizzes as "not found" so that their existence is not revealed
    if (!quiz || (quiz.ownerId !== user.id && user.role !== 'admin')) {
      await reply.code(404).send({ error: 'Quiz nicht gefunden.' });
      return null;
    }
    return quiz;
  }

  /** Readable: own quiz, admin, or shared via link. */
  async function loadVisible(req: IdRequest): Promise<StoredQuiz | null> {
    const user = ctx.user(req);
    const quiz = await store.get(req.params.id);
    if (!quiz) return null;
    if (quiz.visibility === 'link' || quiz.ownerId === user?.id || user?.role === 'admin') return quiz;
    return null;
  }

  async function allowCreate(req: FastifyRequest, reply: FastifyReply) {
    const user = ctx.user(req)!;
    if (user.role === 'admin' || ctx.limits.create.hit(user.id)) return true;
    await reply.code(429).send({ error: 'Du hast in kurzer Zeit sehr viele Quizze angelegt. Bitte versuche es später wieder.' });
    return false;
  }

  // ------------------------------------------------------------------ Public

  app.get<{ Params: { pin: string } }>('/api/games/:pin', async (req, reply) => {
    if (ctx.limits.pin.isBlocked(ctx.ip(req)))
      return reply.code(429).send({ error: 'Zu viele Versuche. Bitte warte ein paar Minuten.' });
    const game = ctx.games.get(req.params.pin);
    if (!game) {
      ctx.limits.pin.hit(ctx.ip(req));
      return reply.code(404).send({ error: 'Kein Spiel mit dieser PIN gefunden.' });
    }
    return { pin: game.pin, title: game.quiz.title, locked: game.locked, started: game.phase !== 'lobby' };
  });

  app.get<{ Params: { name: string } }>('/media/:name', async (req, reply) => {
    const data = await store.readImage(req.params.name);
    if (!data) return reply.code(404).send({ error: 'Nicht gefunden.' });
    const ext = req.params.name.split('.').pop()!;
    return reply
      .header('Content-Type', IMAGE_MIME[ext] ?? 'application/octet-stream')
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      // Never let images be executed as a document/script
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Disposition', 'inline')
      .send(data);
  });

  /** Summary for share links (without questions and solutions). */
  app.get<{ Params: { id: string } }>('/api/quizzes/:id/public', async (req, reply) => {
    const quiz = await loadVisible(req);
    if (!quiz) return reply.code(404).send({ error: 'Quiz nicht gefunden oder nicht geteilt.' });
    const user = ctx.user(req);
    return { ...summarize(quiz, ownerName(quiz)), mine: quiz.ownerId === user?.id };
  });

  // ----------------------------------------------------------- Signed-in users
  await app.register(async (auth) => {
    auth.addHook('preHandler', ctx.requireUser);

    auth.get('/api/quizzes', async (req) => {
      const user = ctx.user(req)!;
      return (await store.listFor(user.id)).map((q) => summarize(q, user.username));
    });

    auth.post('/api/quizzes', async (req, reply) => {
      if (!(await allowCreate(req, reply))) return;
      const input = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const quiz = await store.create(ctx.user(req)!.id, { ...blankQuiz, ...input });
      return reply.code(201).send(publicQuiz(quiz));
    });

    auth.get<{ Params: { id: string } }>('/api/quizzes/:id', async (req, reply) => {
      const quiz = await loadOwned(req, reply);
      if (!quiz) return;
      return { ...publicQuiz(quiz), problems: quizProblems(quiz) };
    });

    auth.put<{ Params: { id: string } }>('/api/quizzes/:id', async (req, reply) => {
      if (!(await loadOwned(req, reply))) return;
      const quiz = await store.update(req.params.id, req.body);
      if (!quiz) return reply.code(404).send({ error: 'Quiz nicht gefunden.' });
      return { ...publicQuiz(quiz), problems: quizProblems(quiz) };
    });

    auth.delete<{ Params: { id: string } }>('/api/quizzes/:id', async (req, reply) => {
      const quiz = await loadOwned(req, reply);
      if (!quiz) return;
      await store.delete(quiz.id);
      if (quiz.ownerId !== ctx.user(req)!.id) ctx.audit(req, 'admin_quiz_deleted', { quizId: quiz.id, ownerId: quiz.ownerId });
      return { ok: true };
    });

    /** Create your own copy of a (shared) quiz. */
    auth.post<{ Params: { id: string } }>('/api/quizzes/:id/copy', async (req, reply) => {
      const quiz = await loadVisible(req);
      if (!quiz) return reply.code(404).send({ error: 'Quiz nicht gefunden.' });
      if (!(await allowCreate(req, reply))) return;
      const title = quiz.title.endsWith('(Kopie)') ? quiz.title : `${quiz.title} (Kopie)`;
      const copy = await store.create(ctx.user(req)!.id, {
        ...publicQuiz(quiz),
        visibility: 'private',
        title: title.slice(0, LIMITS.quizTitle),
      });
      return reply.code(201).send(publicQuiz(copy));
    });

    // Export including images (base64) so that a quiz is fully portable
    auth.get<{ Params: { id: string } }>('/api/quizzes/:id/export', async (req, reply) => {
      const quiz = await loadOwned(req, reply);
      if (!quiz) return;
      const images: Record<string, string> = {};
      for (const q of quiz.questions) {
        if (q.image && !images[q.image]) {
          const data = await store.readImage(q.image);
          if (data) images[q.image] = data.toString('base64');
        }
      }
      return { format: 'blitzquiz', version: 1, quiz: publicQuiz(quiz), images };
    });

    auth.post('/api/quizzes/import', { bodyLimit: 40 * 1024 * 1024 }, async (req, reply) => {
      const body = req.body as { format?: unknown; quiz?: unknown; images?: unknown } | null;
      if (!body || body.format !== 'blitzquiz' || typeof body.quiz !== 'object' || body.quiz === null)
        throw new ValidationError('Die Datei ist kein gültiger Quiz-Export.');
      if (!(await allowCreate(req, reply))) return;
      const user = ctx.user(req)!;
      const rename = new Map<string, string>();
      if (body.images && typeof body.images === 'object') {
        const entries = Object.entries(body.images as Record<string, unknown>).slice(0, LIMITS.questionsPerQuiz);
        for (const [name, b64] of entries) {
          if (typeof b64 !== 'string' || b64.length > LIMITS.imageBytes * 1.4) continue;
          const saved = await saveImageFor(user.id, Buffer.from(b64, 'base64'));
          rename.set(name, saved);
        }
      }
      const quiz = body.quiz as { questions?: { image?: unknown }[] };
      for (const q of Array.isArray(quiz.questions) ? quiz.questions : []) {
        if (q && typeof q === 'object') q.image = typeof q.image === 'string' ? (rename.get(q.image) ?? null) : null;
      }
      const created = await store.create(user.id, { ...quiz, visibility: 'private' });
      return reply.code(201).send(publicQuiz(created));
    });

    auth.post('/api/media', async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) throw new ValidationError('Bitte ein Bild hochladen.');
      const user = ctx.user(req)!;
      if (user.role !== 'admin' && !ctx.limits.upload.hit(user.id))
        return reply.code(429).send({ error: 'Zu viele Bilder in kurzer Zeit. Bitte versuche es später wieder.' });
      return reply.code(201).send({ name: await saveImageFor(user.id, req.body) });
    });
  });

  /** Stores an image and books it against the user's quota. */
  async function saveImageFor(userId: string, data: Buffer): Promise<string> {
    const user = accounts.get(userId)!;
    if (user.role !== 'admin' && user.mediaBytes + data.length > config.maxMediaBytesPerUser)
      throw new QuotaError(
        `Dein Speicher für Bilder ist voll (${Math.round(config.maxMediaBytesPerUser / 1024 / 1024)} MB). Entferne Bilder aus alten Quizzen.`,
      );
    const { name, addedBytes } = await store.saveImage(data);
    if (addedBytes) await accounts.addMediaBytes(user, addedBytes);
    return name;
  }
}
