// Starts the built app in LAN test mode (reachable for phones on the same network).
//   npm run build && npm run start:lan
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { lanUrl, printBanner } from './lan.ts';

if (!fs.existsSync(new URL('../dist/index.html', import.meta.url))) {
  console.error('\nNo build found. Run "npm run build" first.\n');
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3000);
const appUrl = lanUrl(port);
const child = spawn(
  process.execPath,
  ['--disable-proto=delete', '--env-file-if-exists=.env', 'server/index.ts'],
  { stdio: 'inherit', env: { ...process.env, LAN: '1', HOST: '0.0.0.0', APP_URL: appUrl } },
);
setTimeout(() => printBanner(appUrl), 1500);
process.on('SIGINT', () => child.kill('SIGTERM'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
child.on('exit', (code) => (process.exitCode = code ?? 0));
