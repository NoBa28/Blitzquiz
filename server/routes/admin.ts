import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AdminUser } from '../../shared/types.ts';
import { summarize } from '../store.ts';
import type { Context } from './context.ts';

type Body = Record<string, unknown>;
const body = (req: FastifyRequest): Body =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {};

const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : fallback;

export async function adminRoutes(app: FastifyInstance, ctx: Context): Promise<void> {
  const { accounts, store, games, config } = ctx;

  await app.register(async (admin) => {
    admin.addHook('preHandler', ctx.requireAdmin);

    admin.get('/api/admin/overview', async () => ({
      users: accounts.countUsers(),
      ...store.stats,
      games: games.size,
      registration: config.registration,
      limits: { maxUsers: config.maxUsers, maxQuizzes: config.maxQuizzes, maxMediaBytes: config.maxMediaBytes },
    }));

    admin.get('/api/admin/users', async (): Promise<AdminUser[]> => {
      const counts = store.countsByOwner();
      return accounts.listUsers().map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt,
        disabled: u.disabled,
        quizCount: counts.get(u.id) ?? 0,
        mediaBytes: u.mediaBytes,
      }));
    });

    admin.patch<{ Params: { id: string } }>('/api/admin/users/:id', async (req, reply) => {
      const me = ctx.user(req)!;
      const target = accounts.get(req.params.id);
      if (!target) return reply.code(404).send({ error: 'Benutzer nicht gefunden.' });
      if (target.id === me.id) return reply.code(409).send({ error: 'Du kannst dein eigenes Konto hier nicht ändern.' });
      const { disabled, role } = body(req);
      if (typeof disabled === 'boolean') {
        await accounts.setDisabled(target.id, disabled);
        if (disabled) games.endAllOf(target.id);
        ctx.audit(req, disabled ? 'admin_user_disabled' : 'admin_user_enabled', { targetId: target.id });
      }
      if (role === 'admin' || role === 'user') {
        await accounts.setRole(target.id, role); // ends all sessions → the new permissions apply immediately
        ctx.audit(req, 'admin_role_changed', { targetId: target.id, role });
      }
      return { ok: true };
    });

    admin.delete<{ Params: { id: string } }>('/api/admin/users/:id', async (req, reply) => {
      const me = ctx.user(req)!;
      const target = accounts.get(req.params.id);
      if (!target) return reply.code(404).send({ error: 'Benutzer nicht gefunden.' });
      if (target.id === me.id) return reply.code(409).send({ error: 'Lösche dein eigenes Konto unter «Konto».' });
      games.endAllOf(target.id);
      const quizzes = await store.deleteAllOf(target.id);
      await accounts.deleteUser(target.id);
      ctx.audit(req, 'admin_user_deleted', { targetId: target.id, username: target.username, quizzes });
      return { ok: true };
    });

    /** Single-use link for setting a new password (valid for 24 h) – without sending emails. */
    admin.post<{ Params: { id: string } }>('/api/admin/users/:id/reset', async (req, reply) => {
      const target = accounts.get(req.params.id);
      if (!target) return reply.code(404).send({ error: 'Benutzer nicht gefunden.' });
      const token = await accounts.createResetToken(target.id);
      ctx.audit(req, 'admin_reset_link', { targetId: target.id });
      return { url: `${config.appUrl}/reset#token=${token}` };
    });

    admin.get('/api/admin/invites', async () => accounts.listInvites());

    admin.post('/api/admin/invites', async (req) => {
      const { uses, days, note } = body(req);
      const code = await accounts.createInvite(ctx.user(req)!.id, {
        uses: clampInt(uses, 1, 1000, 1),
        days: clampInt(days, 1, 90, 7),
        note: typeof note === 'string' ? note.trim() : '',
      });
      ctx.audit(req, 'admin_invite_created');
      return { url: `${config.appUrl}/register#invite=${code}` };
    });

    admin.delete<{ Params: { id: string } }>('/api/admin/invites/:id', async (req) => {
      await accounts.deleteInvite(req.params.id);
      return { ok: true };
    });

    admin.get('/api/admin/quizzes', async () =>
      (await store.listAll()).map((q) => ({
        ...summarize(q, accounts.get(q.ownerId)?.username ?? 'gelöscht'),
        lastUsedAt: q.lastUsedAt ?? q.updatedAt,
      })),
    );
  });
}
