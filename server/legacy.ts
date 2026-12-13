// One-time import of the earlier JSON files (accounts.json, sessions.json, quizzes/*.json) into SQLite.
// Runs only if the database contains no accounts yet. The old files are then moved into a
// backup folder (not deleted).
import fs from 'node:fs';
import path from 'node:path';
import { transaction, type Database } from './db.ts';
import { sanitizeQuiz } from './validate.ts';

interface LegacyUser {
  id: string;
  username: string;
  passwordHash: string;
  role: string;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  sessionsValidAfter?: number;
  mediaBytes?: number;
}

export interface LegacyResult {
  users: number;
  sessions: number;
  invites: number;
  quizzes: number;
  skippedQuizzes: string[];
  backupDir: string;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`Cannot read ${file}: ${(err as Error).message}`);
  }
}

export function importLegacyJson(db: Database, dataDir: string): LegacyResult | null {
  const accountsFile = path.join(dataDir, 'accounts.json');
  const sessionsFile = path.join(dataDir, 'sessions.json');
  const quizDir = path.join(dataDir, 'quizzes');
  if (!fs.existsSync(accountsFile)) return null;
  const userCount = Number((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n);
  if (userCount > 0) return null;

  const accounts = readJson<{
    users?: LegacyUser[];
    invites?: { id: string; codeHash: string; note: string; createdBy: string; createdAt: string; expiresAt: string; usesLeft: number }[];
    resets?: { tokenHash: string; userId: string; expiresAt: number }[];
  }>(accountsFile) ?? {};
  const sessions =
    readJson<{ sessions?: { idHash: string; userId: string; createdAt: number; lastSeenAt: number; expiresAt: number }[] }>(sessionsFile)
      ?.sessions ?? [];
  const quizFiles = fs.existsSync(quizDir) ? fs.readdirSync(quizDir).filter((f) => f.endsWith('.json')) : [];

  const result: LegacyResult = { users: 0, sessions: 0, invites: 0, quizzes: 0, skippedQuizzes: [], backupDir: '' };
  const userIds = new Set<string>();
  const now = Date.now();

  transaction(db, () => {
    const insertUser = db.prepare(
      `INSERT INTO users (id, username, username_key, password_hash, role, created_at, last_login_at, disabled, sessions_valid_after, media_bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const u of accounts.users ?? []) {
      insertUser.run(
        u.id,
        u.username,
        u.username.trim().toLowerCase(),
        u.passwordHash,
        u.role === 'admin' ? 'admin' : 'user',
        u.createdAt,
        u.lastLoginAt ?? null,
        u.disabled ? 1 : 0,
        u.sessionsValidAfter ?? 0,
        u.mediaBytes ?? 0,
      );
      userIds.add(u.id);
      result.users++;
    }

    const insertSession = db.prepare(
      'INSERT INTO sessions (id_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const s of sessions) {
      if (!userIds.has(s.userId) || s.expiresAt <= now) continue;
      insertSession.run(s.idHash, s.userId, s.createdAt, s.lastSeenAt, s.expiresAt);
      result.sessions++;
    }

    const insertInvite = db.prepare(
      'INSERT INTO invites (id, code_hash, note, created_by, created_at, expires_at, uses_left) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const i of accounts.invites ?? []) {
      if (i.usesLeft <= 0 || Date.parse(i.expiresAt) <= now) continue;
      insertInvite.run(i.id, i.codeHash, i.note ?? '', i.createdBy ?? null, i.createdAt, i.expiresAt, i.usesLeft);
      result.invites++;
    }

    const insertReset = db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)');
    for (const r of accounts.resets ?? []) {
      if (userIds.has(r.userId) && r.expiresAt > now) insertReset.run(r.tokenHash, r.userId, r.expiresAt);
    }

    const insertQuiz = db.prepare(
      `INSERT INTO quizzes (id, owner_id, title, description, visibility, questions, created_at, updated_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const file of quizFiles) {
      const raw = readJson<Record<string, unknown>>(path.join(quizDir, file));
      const ownerId = raw?.ownerId as string | undefined;
      if (!raw || !ownerId || !userIds.has(ownerId)) {
        result.skippedQuizzes.push(file);
        continue;
      }
      // Check and sanitize the contents again while importing
      const data = sanitizeQuiz(raw);
      const updatedAt = (raw.updatedAt as string) ?? new Date().toISOString();
      insertQuiz.run(
        raw.id as string,
        ownerId,
        data.title,
        data.description,
        data.visibility,
        JSON.stringify(data.questions),
        (raw.createdAt as string) ?? updatedAt,
        updatedAt,
        (raw.lastUsedAt as string) ?? updatedAt,
      );
      result.quizzes++;
    }
  });

  // Only after a successful commit: move the old files into a backup folder
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  result.backupDir = path.join(dataDir, `json-backup-${stamp}`);
  fs.mkdirSync(result.backupDir, { mode: 0o700 });
  for (const name of ['accounts.json', 'sessions.json', 'quizzes']) {
    const from = path.join(dataDir, name);
    if (fs.existsSync(from)) fs.renameSync(from, path.join(result.backupDir, name));
  }
  return result;
}
