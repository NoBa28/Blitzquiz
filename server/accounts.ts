// User accounts, sessions, invites and password reset links – stored in SQLite.
import crypto from 'node:crypto';
import {
  LIMITS,
  passwordProblem,
  USERNAME_PATTERN,
  type InviteInfo,
  type PublicUser,
  type Role,
} from '../shared/types.ts';
import { hashPassword, hashSecret, needsRehash, newSecret, verifyPassword } from './auth.ts';
import { transaction, type Database } from './db.ts';
import { ValidationError } from './validate.ts';

export interface User {
  id: string;
  username: string;
  passwordHash: string;
  role: Role;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  /** Sessions created before this point in time are invalid (password change, disabling). */
  sessionsValidAfter: number;
  /** Used image storage (for the quota) */
  mediaBytes: number;
}

interface Invite {
  id: string;
  note: string;
  createdAt: string;
  expiresAt: string;
  usesLeft: number;
}

export interface SessionOptions {
  /** A session expires when it has not been used for this long */
  idleMs: number;
  /** Maximum lifetime regardless of usage */
  absoluteMs: number;
}

const RESERVED = new Set(['admin', 'administrator', 'root', 'system', 'support', 'blitzquiz', 'moderator', 'host']);
const RESET_TTL_MS = 24 * 60 * 60_000;
const TOUCH_INTERVAL_MS = 5 * 60_000;

/** Fixed dummy hash: unknown users cost as much time as known ones (no probing via timing). */
let dummyHash: Promise<string> | null = null;

export class AccountError extends ValidationError {}

export function toPublicUser(u: User): PublicUser {
  return { id: u.id, username: u.username, role: u.role };
}

type Row = Record<string, unknown>;

function toUser(r: Row | undefined): User | undefined {
  if (!r) return undefined;
  return {
    id: r.id as string,
    username: r.username as string,
    passwordHash: r.password_hash as string,
    role: r.role as Role,
    createdAt: r.created_at as string,
    lastLoginAt: (r.last_login_at as string | null) ?? null,
    disabled: r.disabled === 1,
    sessionsValidAfter: Number(r.sessions_valid_after),
    mediaBytes: Number(r.media_bytes),
  };
}

const usernameKey = (name: string) => name.trim().toLowerCase();

export class Accounts {
  private readonly db: Database;
  private readonly sessionOpts: SessionOptions;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(db: Database, sessionOpts: SessionOptions) {
    this.db = db;
    this.sessionOpts = sessionOpts;
  }

  async init(): Promise<void> {
    dummyHash ??= hashPassword(newSecret());
    this.sweep();
    this.sweepTimer = setInterval(() => this.sweep(), 60 * 60_000);
    this.sweepTimer.unref();
  }

  async close(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  // --------------------------------------------------------------------- Users

  get(id: string): User | undefined {
    return toUser(this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined);
  }

  findByUsername(username: string): User | undefined {
    return toUser(this.db.prepare('SELECT * FROM users WHERE username_key = ?').get(usernameKey(username)) as Row | undefined);
  }

  listUsers(): User[] {
    return (this.db.prepare('SELECT * FROM users ORDER BY created_at').all() as Row[]).map((r) => toUser(r)!);
  }

  countUsers(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as Row).n);
  }

  countActiveAdmins(): number {
    return Number(
      (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as Row).n,
    );
  }

  hasAdmin(): boolean {
    return this.countActiveAdmins() > 0;
  }

  validateUsername(raw: unknown): string {
    const username = typeof raw === 'string' ? raw.trim() : '';
    if (username.length < LIMITS.usernameMin || username.length > LIMITS.usernameMax || !USERNAME_PATTERN.test(username))
      throw new AccountError(
        `Benutzername: ${LIMITS.usernameMin}–${LIMITS.usernameMax} Zeichen, nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich.`,
      );
    if (RESERVED.has(username.toLowerCase()) || /^\d+$/.test(username))
      throw new AccountError('Dieser Benutzername ist nicht erlaubt.');
    if (this.findByUsername(username)) throw new AccountError('Dieser Benutzername ist bereits vergeben.');
    return username;
  }

  private validatePassword(raw: unknown, username: string): string {
    if (typeof raw !== 'string') throw new AccountError('Bitte ein Passwort eingeben.');
    const problem = passwordProblem(raw, username);
    if (problem) throw new AccountError(problem);
    return raw;
  }

  /**
   * Creates an account. With inviteCode, the invite is consumed in the same step
   * (atomic: two simultaneous registrations cannot use a single-use invite twice).
   */
  async createUser(rawUsername: unknown, rawPassword: unknown, role: Role = 'user', inviteCode?: unknown): Promise<User> {
    const username = this.validateUsername(rawUsername);
    const password = this.validatePassword(rawPassword, username);
    const passwordHash = await hashPassword(password);
    const id = crypto.randomUUID();
    transaction(this.db, () => {
      if (inviteCode !== undefined) {
        const hash = typeof inviteCode === 'string' && inviteCode.length <= 100 ? hashSecret(inviteCode) : '';
        const used = this.db
          .prepare('UPDATE invites SET uses_left = uses_left - 1 WHERE code_hash = ? AND uses_left > 0 AND expires_at > ?')
          .run(hash, new Date().toISOString());
        if (used.changes !== 1) throw new AccountError('Für die Registrierung brauchst du einen gültigen Einladungslink.');
      }
      try {
        this.db
          .prepare(
            `INSERT INTO users (id, username, username_key, password_hash, role, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(id, username, usernameKey(username), passwordHash, role, new Date().toISOString());
      } catch (err) {
        // The database guarantees uniqueness – even with two simultaneous registrations
        if (String((err as Error).message).includes('UNIQUE')) throw new AccountError('Dieser Benutzername ist bereits vergeben.');
        throw err;
      }
    });
    return this.get(id)!;
  }

  /** Checks username + password. Returns null on any failure (no distinction towards the outside). */
  async verifyLogin(rawUsername: unknown, rawPassword: unknown): Promise<User | null> {
    if (typeof rawUsername !== 'string' || typeof rawPassword !== 'string' || rawPassword.length > LIMITS.passwordMax)
      return null;
    const user = this.findByUsername(rawUsername);
    const ok = await verifyPassword(rawPassword, user?.passwordHash ?? (await dummyHash!));
    if (!user || !ok || user.disabled) return null;
    if (needsRehash(user.passwordHash)) {
      const hash = await hashPassword(rawPassword);
      this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
    }
    return this.get(user.id)!;
  }

  async changePassword(user: User, current: unknown, next: unknown, keepSessionToken?: string): Promise<void> {
    if (typeof current !== 'string' || !(await verifyPassword(current, user.passwordHash)))
      throw new AccountError('Das aktuelle Passwort ist falsch.');
    const hash = await hashPassword(this.validatePassword(next, user.username));
    transaction(this.db, () => {
      this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
      this.revokeAllSessionsSync(user.id, keepSessionToken);
    });
  }

  async setDisabled(userId: string, disabled: boolean): Promise<void> {
    transaction(this.db, () => {
      this.db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, userId);
      if (disabled) this.revokeAllSessionsSync(userId);
    });
  }

  /** Change the role; all sessions end so that the new permissions apply immediately. */
  async setRole(userId: string, role: Role): Promise<void> {
    transaction(this.db, () => {
      this.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, userId);
      this.revokeAllSessionsSync(userId);
    });
  }

  /** Deletes the account – sessions, reset links and quizzes are deleted by the database as well. */
  async deleteUser(userId: string): Promise<void> {
    this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  }

  async addMediaBytes(user: User, bytes: number): Promise<void> {
    this.db.prepare('UPDATE users SET media_bytes = media_bytes + ? WHERE id = ?').run(bytes, user.id);
  }

  /** Sets the image storage usage of all users to the actually used values. */
  async syncMediaUsage(usage: Map<string, number>): Promise<void> {
    transaction(this.db, () => {
      this.db.exec('UPDATE users SET media_bytes = 0');
      const stmt = this.db.prepare('UPDATE users SET media_bytes = ? WHERE id = ?');
      for (const [id, bytes] of usage) stmt.run(bytes, id);
    });
  }

  // ----------------------------------------------------------- Password reset

  /** Creates a single-use reset link (valid for 24 h). Older links of the same account become invalid. */
  async createResetToken(userId: string): Promise<string> {
    const token = newSecret();
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(userId);
      this.db
        .prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .run(hashSecret(token), userId, Date.now() + RESET_TTL_MS);
    });
    return token;
  }

  async resetPassword(rawToken: unknown, rawPassword: unknown): Promise<User> {
    const hash = typeof rawToken === 'string' && rawToken.length <= 100 ? hashSecret(rawToken) : '';
    const reset = this.db
      .prepare('SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?')
      .get(hash, Date.now()) as Row | undefined;
    const user = reset && this.get(reset.user_id as string);
    if (!user) throw new AccountError('Dieser Link ist ungültig oder abgelaufen.');
    const passwordHash = await hashPassword(this.validatePassword(rawPassword, user.username));
    transaction(this.db, () => {
      // Single use: the link is consumed in the same step
      const used = this.db.prepare('DELETE FROM password_resets WHERE token_hash = ?').run(hash);
      if (used.changes !== 1) throw new AccountError('Dieser Link ist ungültig oder abgelaufen.');
      this.db.prepare('UPDATE users SET password_hash = ?, disabled = 0 WHERE id = ?').run(passwordHash, user.id);
      this.revokeAllSessionsSync(user.id);
    });
    return this.get(user.id)!;
  }

  // ----------------------------------------------------------------- Invites

  async createInvite(createdBy: string, opts: { uses: number; days: number; note: string }): Promise<string> {
    const code = newSecret(18);
    this.db
      .prepare(
        `INSERT INTO invites (id, code_hash, note, created_by, created_at, expires_at, uses_left)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        hashSecret(code),
        opts.note.slice(0, 100),
        createdBy,
        new Date().toISOString(),
        new Date(Date.now() + opts.days * 24 * 60 * 60_000).toISOString(),
        opts.uses,
      );
    return code;
  }

  listInvites(): InviteInfo[] {
    return (
      this.db
        .prepare('SELECT * FROM invites WHERE uses_left > 0 AND expires_at > ? ORDER BY created_at DESC')
        .all(new Date().toISOString()) as Row[]
    ).map((r) => ({
      id: r.id as string,
      note: r.note as string,
      createdAt: r.created_at as string,
      expiresAt: r.expires_at as string,
      usesLeft: Number(r.uses_left),
    }));
  }

  async deleteInvite(id: string): Promise<void> {
    this.db.prepare('DELETE FROM invites WHERE id = ?').run(id);
  }

  /** Checks an invite without consuming it. */
  findInvite(code: unknown): Invite | undefined {
    if (typeof code !== 'string' || code.length > 100) return undefined;
    const r = this.db
      .prepare('SELECT * FROM invites WHERE code_hash = ? AND uses_left > 0 AND expires_at > ?')
      .get(hashSecret(code), new Date().toISOString()) as Row | undefined;
    return r
      ? {
          id: r.id as string,
          note: r.note as string,
          createdAt: r.created_at as string,
          expiresAt: r.expires_at as string,
          usesLeft: Number(r.uses_left),
        }
      : undefined;
  }

  // ---------------------------------------------------------------- Sessions

  async createSession(userId: string): Promise<{ token: string; maxAgeSec: number }> {
    const token = newSecret();
    const now = Date.now();
    transaction(this.db, () => {
      this.db
        .prepare('INSERT INTO sessions (id_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(hashSecret(token), userId, now, now, now + this.sessionOpts.absoluteMs);
      this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date(now).toISOString(), userId);
    });
    return { token, maxAgeSec: Math.floor(this.sessionOpts.absoluteMs / 1000) };
  }

  /** Returns the user for the session or null (expired, revoked, disabled). */
  resolveSession(token: string | undefined): User | null {
    if (!token || token.length > 100) return null;
    const hash = hashSecret(token);
    const r = this.db
      .prepare(
        `SELECT s.created_at AS s_created, s.last_seen_at AS s_seen, s.expires_at AS s_expires, u.*
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`,
      )
      .get(hash) as Row | undefined;
    if (!r) return null;
    const user = toUser(r)!;
    const now = Date.now();
    const created = Number(r.s_created);
    const seen = Number(r.s_seen);
    if (
      user.disabled ||
      Number(r.s_expires) <= now ||
      now - seen > this.sessionOpts.idleMs ||
      created < user.sessionsValidAfter
    ) {
      this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hash);
      return null;
    }
    if (now - seen > TOUCH_INTERVAL_MS) this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?').run(now, hash);
    return user;
  }

  async revokeSession(token: string | undefined): Promise<void> {
    if (token && token.length <= 100) this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hashSecret(token));
  }

  /** Signs a user out everywhere (optionally except the current session). */
  async revokeAllSessions(userId: string, exceptToken?: string): Promise<void> {
    transaction(this.db, () => this.revokeAllSessionsSync(userId, exceptToken));
  }

  private revokeAllSessionsSync(userId: string, exceptToken?: string): void {
    if (exceptToken) {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?').run(userId, hashSecret(exceptToken));
    } else {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      // Extra safeguard besides deleting: older sessions never become valid again
      this.db.prepare('UPDATE users SET sessions_valid_after = ? WHERE id = ?').run(Date.now(), userId);
    }
  }

  /** Remove expired sessions, reset links and invites. */
  private sweep(): void {
    const now = Date.now();
    this.db
      .prepare('DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at < ?')
      .run(now, now - this.sessionOpts.idleMs);
    this.db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(now);
    this.db.prepare('DELETE FROM invites WHERE uses_left <= 0 OR expires_at <= ?').run(new Date(now).toISOString());
  }
}
