import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { Accounts } from './accounts.ts';
import { hashPassword, hashSecret } from './auth.ts';
import { openDatabase } from './db.ts';
import { importLegacyJson } from './legacy.ts';
import { Store } from './store.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blitzquiz-legacy-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe('legacy JSON import', () => {
  it('moves accounts, sessions, invites and quizzes into SQLite and backs up the old files', async () => {
    const dir = path.join(root, 'a');
    fs.mkdirSync(path.join(dir, 'quizzes'), { recursive: true });
    const pwHash = await hashPassword('old-Secret-42');
    const future = Date.now() + 3_600_000;
    fs.writeFileSync(
      path.join(dir, 'accounts.json'),
      JSON.stringify({
        version: 1,
        users: [{ id: 'u-1', username: 'Noah', passwordHash: pwHash, role: 'admin', createdAt: '2026-12-13T10:00:00Z', lastLoginAt: null, disabled: false, sessionsValidAfter: 0, mediaBytes: 0 }],
        invites: [{ id: 'i-1', codeHash: hashSecret('invite-code'), note: 'Team', createdBy: 'u-1', createdAt: '2026-12-13T10:00:00Z', expiresAt: new Date(future).toISOString(), usesLeft: 2 }],
        resets: [],
      }),
    );
    fs.writeFileSync(
      path.join(dir, 'sessions.json'),
      JSON.stringify({ version: 1, sessions: [{ idHash: hashSecret('cookie-token'), userId: 'u-1', createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: future }] }),
    );
    const quiz = {
      id: 'quizAAAAAAAA', ownerId: 'u-1', title: 'My quiz', description: '', visibility: 'link',
      questions: [{ id: 'q1aaaa', type: 'single', text: 'Question?', image: null, timeLimit: 20, points: 1, answers: [{ text: 'A', correct: true }, { text: 'B', correct: false }] }],
      createdAt: '2026-12-13T10:00:00Z', updatedAt: '2026-12-13T11:00:00Z', lastUsedAt: '2026-12-13T11:00:00Z',
    };
    fs.writeFileSync(path.join(dir, 'quizzes', 'quizAAAAAAAA.json'), JSON.stringify(quiz));
    fs.writeFileSync(path.join(dir, 'quizzes', 'verwaist.json'), JSON.stringify({ ...quiz, id: 'quizBBBBBBBB', ownerId: 'weg' }));

    const db = openDatabase(path.join(dir, 'blitzquiz.db'));
    const result = importLegacyJson(db, dir)!;
    assert.deepEqual([result.users, result.sessions, result.invites, result.quizzes], [1, 1, 1, 1]);
    assert.deepEqual(result.skippedQuizzes, ['verwaist.json']);

    const accounts = new Accounts(db, { idleMs: 3_600_000, absoluteMs: 86_400_000 });
    assert.ok(await accounts.verifyLogin('noah', 'old-Secret-42'), 'old password still works');
    assert.equal(accounts.resolveSession('cookie-token')?.username, 'Noah', 'user stays logged in');
    assert.ok(accounts.findInvite('invite-code'), 'invites keep working');
    const store = new Store(db, dir);
    assert.equal((await store.get('quizAAAAAAAA'))?.title, 'My quiz');

    assert.ok(!fs.existsSync(path.join(dir, 'accounts.json')), 'old files moved away');
    assert.ok(fs.existsSync(path.join(result.backupDir, 'accounts.json')), 'backup kept');
    assert.ok(fs.existsSync(path.join(result.backupDir, 'quizzes', 'quizAAAAAAAA.json')));
    assert.equal(importLegacyJson(db, dir), null, 'runs only once');
  });
});
