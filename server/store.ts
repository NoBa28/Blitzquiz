// Quizzes (SQLite) and images (files in data/media/, content-addressed via SHA-256).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { quizProblems, type Question, type Quiz, type QuizSummary, type Visibility } from '../shared/types.ts';
import { transaction, type Database } from './db.ts';
import { sanitizeImage } from './images.ts';
import { writeFileAtomic } from './jsonfile.ts';
import { ID_PATTERN, MEDIA_PATTERN, newId, sanitizeQuiz } from './validate.ts';

/** Quiz including fields that never leave the server. */
export interface StoredQuiz extends Quiz {
  ownerId: string;
  /** Last edited or played */
  lastUsedAt: string;
}

export class QuotaError extends Error {}

export interface StoreLimits {
  maxQuizzes: number;
  maxQuizzesPerUser: number;
  maxMediaBytes: number;
}

export function publicQuiz(q: StoredQuiz): Quiz {
  const { ownerId: _o, lastUsedAt: _l, ...rest } = q;
  return rest;
}

export function summarize(q: Quiz, ownerName: string): QuizSummary {
  return {
    id: q.id,
    ownerName,
    visibility: q.visibility ?? 'private',
    title: q.title,
    description: q.description,
    questionCount: q.questions.length,
    cover: q.questions.find((x) => x.image)?.image ?? null,
    updatedAt: q.updatedAt,
    problems: quizProblems(q).length,
  };
}

type Row = Record<string, unknown>;

function toQuiz(r: Row | undefined): StoredQuiz | null {
  if (!r) return null;
  return {
    id: r.id as string,
    ownerId: r.owner_id as string,
    title: r.title as string,
    description: r.description as string,
    visibility: r.visibility as Visibility,
    questions: JSON.parse(r.questions as string) as Question[],
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    lastUsedAt: r.last_used_at as string,
  };
}

/** All image names used in quizzes (via SQLite JSON functions, without loading everything). */
const USED_IMAGES_SQL = `
  SELECT DISTINCT q.owner_id AS owner, json_extract(j.value, '$.image') AS image
  FROM quizzes q, json_each(q.questions) j
  WHERE json_extract(j.value, '$.image') IS NOT NULL`;

export class Store {
  readonly mediaDir: string;
  private readonly db: Database;
  private readonly limits: StoreLimits;
  private mediaBytes = 0;

  constructor(db: Database, dataDir: string, limits: Partial<StoreLimits> = {}) {
    this.db = db;
    this.mediaDir = path.join(dataDir, 'media');
    this.limits = { maxQuizzes: Infinity, maxQuizzesPerUser: Infinity, maxMediaBytes: Infinity, ...limits };
  }

  async init(): Promise<void> {
    await fs.mkdir(this.mediaDir, { recursive: true, mode: 0o700 });
    this.mediaBytes = 0;
    for (const name of await fs.readdir(this.mediaDir)) {
      const file = path.join(this.mediaDir, name);
      if (name.endsWith('.tmp')) {
        await fs.unlink(file).catch(() => {});
        continue;
      }
      this.mediaBytes += (await fs.stat(file).catch(() => ({ size: 0 }))).size;
    }
  }

  get stats() {
    const quizzes = Number((this.db.prepare('SELECT COUNT(*) AS n FROM quizzes').get() as Row).n);
    return { quizzes, mediaBytes: this.mediaBytes };
  }

  countFor(ownerId: string): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM quizzes WHERE owner_id = ?').get(ownerId) as Row).n);
  }

  /** Number of quizzes per owner (for the admin area). */
  countsByOwner(): Map<string, number> {
    const rows = this.db.prepare('SELECT owner_id, COUNT(*) AS n FROM quizzes GROUP BY owner_id').all() as Row[];
    return new Map(rows.map((r) => [r.owner_id as string, Number(r.n)]));
  }

  async listAll(): Promise<StoredQuiz[]> {
    return (this.db.prepare('SELECT * FROM quizzes ORDER BY updated_at DESC').all() as Row[]).map((r) => toQuiz(r)!);
  }

  async listFor(ownerId: string): Promise<StoredQuiz[]> {
    return (
      this.db.prepare('SELECT * FROM quizzes WHERE owner_id = ? ORDER BY updated_at DESC').all(ownerId) as Row[]
    ).map((r) => toQuiz(r)!);
  }

  async get(id: string): Promise<StoredQuiz | null> {
    if (!ID_PATTERN.test(id)) return null;
    return toQuiz(this.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id) as Row | undefined);
  }

  async create(ownerId: string, input: unknown): Promise<StoredQuiz> {
    const data = sanitizeQuiz(input);
    const now = new Date().toISOString();
    const id = newId();
    transaction(this.db, () => {
      // Check quotas inside the transaction: concurrent requests cannot outsmart them
      if (this.stats.quizzes >= this.limits.maxQuizzes)
        throw new QuotaError('Das Speicherlimit für Quizze ist erreicht.');
      if (this.countFor(ownerId) >= this.limits.maxQuizzesPerUser)
        throw new QuotaError(
          `Du hast das Maximum von ${this.limits.maxQuizzesPerUser} Quizzen erreicht. Lösche alte Quizze, um neue anzulegen.`,
        );
      this.db
        .prepare(
          `INSERT INTO quizzes (id, owner_id, title, description, visibility, questions, created_at, updated_at, last_used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, ownerId, data.title, data.description, data.visibility, JSON.stringify(data.questions), now, now, now);
    });
    return (await this.get(id))!;
  }

  async update(id: string, input: unknown): Promise<StoredQuiz | null> {
    const data = sanitizeQuiz(input);
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `UPDATE quizzes SET title = ?, description = ?, visibility = ?, questions = ?, updated_at = ?, last_used_at = ?
         WHERE id = ?`,
      )
      .run(data.title, data.description, data.visibility, JSON.stringify(data.questions), now, now, id);
    return result.changes ? this.get(id) : null;
  }

  /** Records that a quiz was played. */
  async touch(id: string): Promise<void> {
    this.db.prepare('UPDATE quizzes SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  async delete(id: string): Promise<boolean> {
    return this.db.prepare('DELETE FROM quizzes WHERE id = ?').run(id).changes > 0;
  }

  async deleteAllOf(ownerId: string): Promise<number> {
    return Number(this.db.prepare('DELETE FROM quizzes WHERE owner_id = ?').run(ownerId).changes);
  }

  // ------------------------------------------------------------------ Media

  /**
   * Checks and sanitizes an image (type, size, metadata) and stores it content-addressed.
   * Returns the file name and the newly used bytes (0 if the image already existed).
   */
  async saveImage(input: Buffer): Promise<{ name: string; addedBytes: number }> {
    const { data, type } = sanitizeImage(input);
    const name = `${crypto.createHash('sha256').update(data).digest('hex')}.${type}`;
    const file = path.join(this.mediaDir, name);
    try {
      await fs.access(file);
      await fs.utimes(file, new Date(), new Date()); // keep it fresh so that the cleanup routine does not delete it
      return { name, addedBytes: 0 };
    } catch {
      if (this.mediaBytes + data.length > this.limits.maxMediaBytes)
        throw new QuotaError('Das Speicherlimit für Bilder ist erreicht.');
      await writeFileAtomic(file, data, 0o640);
      this.mediaBytes += data.length;
      return { name, addedBytes: data.length };
    }
  }

  async readImage(name: string): Promise<Buffer | null> {
    if (!MEDIA_PATTERN.test(name)) return null;
    try {
      return await fs.readFile(path.join(this.mediaDir, name));
    } catch {
      return null;
    }
  }

  /** Actually used image storage per owner (each image counts once per owner). */
  async mediaUsageByOwner(): Promise<Map<string, number>> {
    const usage = new Map<string, number>();
    for (const r of this.db.prepare(USED_IMAGES_SQL).all() as Row[]) {
      const name = r.image as string;
      if (!MEDIA_PATTERN.test(name)) continue;
      const size = (await fs.stat(path.join(this.mediaDir, name)).catch(() => ({ size: 0 }))).size;
      usage.set(r.owner as string, (usage.get(r.owner as string) ?? 0) + size);
    }
    return usage;
  }

  /**
   * Cleanup: optionally deletes long-unused quizzes (retentionDays > 0) and images
   * that no longer appear in any quiz and are older than one day.
   */
  async collectGarbage(retentionDays = 0): Promise<{ quizzes: number; images: number }> {
    let quizzes = 0;
    if (retentionDays > 0) {
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60_000).toISOString();
      quizzes = Number(this.db.prepare('DELETE FROM quizzes WHERE last_used_at < ?').run(cutoff).changes);
    }
    const used = new Set((this.db.prepare(USED_IMAGES_SQL).all() as Row[]).map((r) => r.image as string));
    let images = 0;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const name of await fs.readdir(this.mediaDir)) {
      if (used.has(name)) continue;
      const file = path.join(this.mediaDir, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat && (stat.mtimeMs < cutoff || name.endsWith('.tmp'))) {
        await fs.unlink(file).catch(() => {});
        this.mediaBytes = Math.max(0, this.mediaBytes - stat.size);
        images++;
      }
    }
    return { quizzes, images };
  }
}

export const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};
