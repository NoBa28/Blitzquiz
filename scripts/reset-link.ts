// Emergency: create a password reset link for an account (e.g. if you are the only admin and forgot your password).
// Works while the app is running, too.
//   npm run reset-link -- <username>
import { Accounts } from '../server/accounts.ts';
import { config } from '../server/config.ts';
import { databaseFile, openDatabase } from '../server/db.ts';

const username = process.argv[2];
if (!username) {
  console.error('Usage: npm run reset-link -- <username>');
  process.exit(1);
}
const db = openDatabase(databaseFile(config.dataDir));
const accounts = new Accounts(db, { idleMs: 1, absoluteMs: 1 });
const user = accounts.findByUsername(username);
if (!user) {
  console.error(`No account "${username}" found. Existing: ${accounts.listUsers().map((u) => u.username).join(', ') || '–'}`);
  process.exit(1);
}
if (user.disabled) await accounts.setDisabled(user.id, false);
const token = await accounts.createResetToken(user.id);
db.close();
console.log(`\nOne-time link (valid for 24 h) for ${user.username}:`);
console.log(`  npm run dev / dev:lan:   http://localhost:5173/reset#token=${token}`);
console.log(`  npm start / start:lan:   http://localhost:${config.port}/reset#token=${token}\n`);
