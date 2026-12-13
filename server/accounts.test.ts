import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { passwordProblem } from '../shared/types.ts';
import { Accounts } from './accounts.ts';
import { openDatabase, transaction } from './db.ts';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blitzquiz-acc-'));
after(() => fs.rm(dir, { recursive: true, force: true }));

const opts = { idleMs: 60 * 60_000, absoluteMs: 24 * 60 * 60_000 };
const PW = 'very-secure-Pw-42';

async function fresh(name: string, sessionOpts = opts) {
  const db = openDatabase(path.join(dir, `${name}.db`));
  const acc = new Accounts(db, sessionOpts);
  await acc.init();
  return { acc, db };
}

describe('accounts', () => {
  it('validates usernames and passwords', async () => {
    const { acc } = await fresh('v');
    await assert.rejects(acc.createUser('a', PW), /Benutzername/);
    await assert.rejects(acc.createUser('admin', PW), /nicht erlaubt/);
    await assert.rejects(acc.createUser('<script>', PW), /Benutzername/);
    await assert.rejects(acc.createUser('noah', 'kurz'), /mindestens/);
    await assert.rejects(acc.createUser('noah', 'noah-ist-toll-123'), /Benutzernamen/);
    await assert.rejects(acc.createUser('noah', 'mein-password-xyz'), /erraten/);
    await acc.createUser('Noah', PW);
    await assert.rejects(acc.createUser('noah', PW), /vergeben/, 'usernames are case-insensitive');
    assert.equal(passwordProblem('aaaaaaaaaaaa'), 'Das Passwort ist zu einfach.');
  });

  it('logs in, stores only hashes and keeps sessions across restarts', async () => {
    const { acc, db } = await fresh('l');
    const user = await acc.createUser('lea', PW);
    assert.equal(await acc.verifyLogin('lea', 'wrong-wrong-wrong'), null);
    assert.equal(await acc.verifyLogin('unknown', PW), null);
    assert.equal((await acc.verifyLogin('LEA', PW))?.id, user.id);

    const { token } = await acc.createSession(user.id);
    db.close();
    const raw = await fs.readFile(path.join(dir, 'l.db'));
    assert.equal(raw.includes(Buffer.from(PW)), false, 'no plain-text password in the database file');
    assert.equal(raw.includes(Buffer.from(token)), false, 'session tokens are stored hashed');

    const { acc: reopened } = await fresh('l');
    assert.equal(reopened.resolveSession(token)?.id, user.id, 'sessions survive a restart');
    assert.equal(reopened.resolveSession('made-up'), null);
    assert.ok(reopened.get(user.id)?.lastLoginAt, 'login time is recorded');
  });

  it('revokes sessions on password change, role change and when disabled', async () => {
    const { acc } = await fresh('r');
    const user = await acc.createUser('mia', PW);
    const a = (await acc.createSession(user.id)).token;
    const b = (await acc.createSession(user.id)).token;
    await acc.changePassword(user, PW, 'fresh-Secret-99', a);
    assert.ok(acc.resolveSession(a), 'current session stays');
    assert.equal(acc.resolveSession(b), null, 'other sessions end');
    await assert.rejects(acc.changePassword(acc.get(user.id)!, 'wrong', 'x-fresh-Secret-1'), /aktuelle Passwort/);

    await acc.setRole(user.id, 'admin');
    assert.equal(acc.resolveSession(a), null, 'role change ends sessions');
    assert.equal(acc.get(user.id)?.role, 'admin');

    const c = (await acc.createSession(user.id)).token;
    assert.ok(acc.resolveSession(c), 'new session right after revocation works');
    await acc.setDisabled(user.id, true);
    assert.equal(acc.resolveSession(c), null);
    assert.equal(await acc.verifyLogin('mia', 'fresh-Secret-99'), null, 'disabled users cannot log in');
  });

  it('expires idle sessions', async () => {
    const { acc } = await fresh('i', { idleMs: 1, absoluteMs: 60_000 });
    const user = await acc.createUser('tim', PW);
    const { token } = await acc.createSession(user.id);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(acc.resolveSession(token), null);
  });

  it('consumes invites atomically, even with parallel registrations', async () => {
    const { acc } = await fresh('x');
    const code = await acc.createInvite('admin-id', { uses: 1, days: 1, note: 'Class 3b' });
    assert.ok(acc.findInvite(code));
    assert.equal(acc.findInvite('wrong'), undefined);
    const results = await Promise.allSettled([
      acc.createUser('erste', PW, 'user', code),
      acc.createUser('zweite', PW, 'user', code),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'a one-time invite works only once');
    assert.equal(acc.findInvite(code), undefined, 'used up');
    assert.equal(acc.countUsers(), 1);
  });

  it('resets passwords with one-time links and deletes everything of a user', async () => {
    const { acc, db } = await fresh('d');
    const user = await acc.createUser('ben', PW);
    const token = await acc.createResetToken(user.id);
    const session = (await acc.createSession(user.id)).token;
    await acc.resetPassword(token, 'brand-new-Pw-77');
    await assert.rejects(acc.resetPassword(token, 'another-Pw-88'), /ungültig/, 'reset links work only once');
    assert.equal(acc.resolveSession(session), null, 'reset ends old sessions');
    assert.ok(await acc.verifyLogin('ben', 'brand-new-Pw-77'));

    await acc.createSession(user.id);
    await acc.deleteUser(user.id);
    const left = db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number };
    assert.equal(Number(left.n), 0, 'sessions are deleted with the user');
  });

  it('rolls back transactions completely on errors', async () => {
    const { acc, db } = await fresh('t');
    await acc.createUser('eva', PW);
    assert.throws(() =>
      transaction(db, () => {
        db.prepare("UPDATE users SET role = 'admin'").run();
        throw new Error('crash halfway through');
      }),
    );
    assert.equal(acc.findByUsername('eva')?.role, 'user', 'nothing of the failed transaction was saved');
  });
});
