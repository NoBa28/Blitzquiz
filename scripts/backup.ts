// Creates a consistent backup (database + images) – even while the app is running.
//   npm run backup              → data/backups/<date-time>/
//   npm run backup -- <folder>  → custom target folder
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.ts';
import { databaseFile, openDatabase } from '../server/db.ts';

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const target = path.resolve(process.argv[2] ?? path.join(config.dataDir, 'backups', stamp));
fs.mkdirSync(target, { recursive: true, mode: 0o700 });

// VACUUM INTO writes a self-consistent copy, even during concurrent changes
const db = openDatabase(databaseFile(config.dataDir));
const dbCopy = path.join(target, 'blitzquiz.db');
db.prepare('VACUUM INTO ?').run(dbCopy);
db.close();
fs.chmodSync(dbCopy, 0o600);

// Images never change (name = checksum of the content) → a plain copy is enough
const mediaFrom = path.join(config.dataDir, 'media');
let images = 0;
if (fs.existsSync(mediaFrom)) {
  fs.mkdirSync(path.join(target, 'media'), { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(mediaFrom)) {
    if (name.endsWith('.tmp')) continue;
    fs.copyFileSync(path.join(mediaFrom, name), path.join(target, 'media', name));
    images++;
  }
}
console.log(`\nBackup created: ${target}\n  database + ${images} image(s)`);
console.log(`Restore: stop the app, copy the contents of this folder to ${config.dataDir}, start the app.\n`);
