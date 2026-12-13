// Starts the backend (with auto-reload) and the Vite dev server together.
//   npm run dev       → only on this computer: http://localhost:5173
//   npm run dev:lan   → additionally reachable for phones in the same Wi-Fi
import { spawn } from 'node:child_process';
import { lanUrl, printBanner } from './lan.ts';

const lan = process.argv.includes('--lan');
const appUrl = lan ? lanUrl(5173) : 'http://localhost:5173';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
// In LAN mode only the Vite server is reachable on the network; the backend stays behind it on 127.0.0.1.
const env = { ...process.env, FORCE_COLOR: '1', APP_URL: appUrl, ...(lan ? { LAN: '1' } : {}) };
const commands = [
  ['run', 'dev:server'],
  ['run', 'dev:web', ...(lan ? ['--', '--host', '0.0.0.0'] : [])],
];
const children = commands.map((args) => spawn(npm, args, { stdio: 'inherit', env, shell: process.platform === 'win32' }));
if (lan) setTimeout(() => printBanner(appUrl), 2500);

const stop = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((c) =>
  c.on('exit', (code) => {
    stop();
    process.exitCode = code ?? 0;
  }),
);
