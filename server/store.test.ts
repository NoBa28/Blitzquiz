import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, describe, it } from 'node:test';
import { openDatabase, type Database } from './db.ts';
import { publicQuiz, QuotaError, Store } from './store.ts';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blitzquiz-store-'));
after(() => fs.rm(dir, { recursive: true, force: true }));

/** Minimal valid PNG with variable size */
function png(seed: number, extra = 0): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, seed]))),
    chunk('abCd', Buffer.alloc(extra, seed)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Database with test users u1–u3 */
async function setup(name: string, limits = {}): Promise<{ store: Store; db: Database }> {
  const db = openDatabase(path.join(dir, `${name}.db`));
  for (const id of ['u1', 'u2', 'u3'])
    db.prepare("INSERT INTO users (id, username, username_key, password_hash, role, created_at) VALUES (?, ?, ?, 'x', 'user', '2026-01-01')").run(id, id, id);
  const store = new Store(db, path.join(dir, name), limits);
  await store.init();
  return { store, db };
}

describe('store', () => {
  it('stores owner and visibility, but never exposes the owner id', async () => {
    const { store } = await setup('a');
    const quiz = await store.create('u1', { title: 'Test', visibility: 'link' });
    assert.equal(quiz.ownerId, 'u1');
    assert.equal(quiz.visibility, 'link');
    assert.equal('ownerId' in publicQuiz(quiz), false);
    assert.equal(store.countFor('u1'), 1);
    const other = await store.create('u1', { title: 'X', visibility: 'irgendwas' });
    assert.equal(other.visibility, 'private');
    const updated = await store.update(quiz.id, { title: 'New', questions: [] });
    assert.equal(updated?.title, 'New');
    assert.deepEqual((await store.listFor('u1')).map((q) => q.title).sort(), ['New', 'X']);
  });

  it('enforces global and per-user quiz limits', async () => {
    const { store } = await setup('b', { maxQuizzes: 3, maxQuizzesPerUser: 2 });
    await store.create('u1', { title: '1' });
    const q = await store.create('u1', { title: '2' });
    await assert.rejects(store.create('u1', { title: '3' }), QuotaError);
    await store.create('u2', { title: '3' });
    await assert.rejects(store.create('u3', { title: '4' }), QuotaError);
    await store.delete(q.id);
    await store.create('u1', { title: '5' });
  });

  it('rejects quizzes for unknown owners (database integrity)', async () => {
    const { store } = await setup('f');
    await assert.rejects(store.create('does-not-exist', { title: 'x' }), /FOREIGN KEY/);
  });

  it('deletes quizzes automatically with their owner', async () => {
    const { store, db } = await setup('g');
    await store.create('u1', { title: 'a' });
    await store.create('u2', { title: 'b' });
    db.prepare("DELETE FROM users WHERE id = 'u1'").run();
    assert.equal(store.countFor('u1'), 0);
    assert.equal(store.stats.quizzes, 1);
  });

  it('enforces the image storage limit and deduplicates images', async () => {
    const { store } = await setup('c', { maxMediaBytes: 200 });
    const first = await store.saveImage(png(1, 40));
    assert.ok(first.addedBytes > 0);
    assert.equal((await store.saveImage(png(1, 40))).addedBytes, 0, 'identical image is stored once');
    await assert.rejects(store.saveImage(png(2, 100)), QuotaError);
  });

  it('computes media usage per owner', async () => {
    const { store } = await setup('d');
    const { name } = await store.saveImage(png(3));
    const q = { type: 'single', text: 'x', image: name, answers: [{ text: 'a', correct: true }, { text: 'b' }] };
    await store.create('u1', { title: 'a', questions: [q, q] });
    await store.create('u1', { title: 'b', questions: [q] });
    const usage = await store.mediaUsageByOwner();
    assert.equal(usage.get('u1'), png(3).length, 'each image counts once per owner');
    assert.equal(await store.deleteAllOf('u1'), 2);
  });

  it('deletes quizzes unused for longer than the retention period', async () => {
    const { store, db } = await setup('e');
    const old = await store.create('u1', { title: 'old' });
    const fresh = await store.create('u1', { title: 'new' });
    db.prepare('UPDATE quizzes SET last_used_at = ? WHERE id = ?').run(new Date(Date.now() - 400 * 86_400_000).toISOString(), old.id);
    assert.equal((await store.collectGarbage(365)).quizzes, 1);
    assert.equal(await store.get(old.id), null);
    assert.ok(await store.get(fresh.id));
  });
});
