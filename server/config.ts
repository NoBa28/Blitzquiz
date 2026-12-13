import path from 'node:path';
import type { RegistrationMode } from '../shared/types.ts';
import { lanAddresses } from './network.ts';

const env = process.env;

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function registration(value: string | undefined): RegistrationMode {
  return value === 'open' || value === 'closed' ? value : 'invite';
}

const port = int(env.PORT, 3000);
/** LAN test mode: phones on the same network may connect (npm run dev:lan / npm run start:lan). */
const lan = ['1', 'true', 'yes'].includes((env.LAN ?? '').toLowerCase());
const lanIps = lan ? lanAddresses() : [];
/** Address at which the app is opened in the browser (for QR codes and links). */
const appUrl = (env.APP_URL || `http://${lanIps[0] ?? 'localhost'}:${port}`).replace(/\/+$/, '');

export const config = {
  port,
  lan,
  /** Default: only reachable from this computer. In LAN test mode also from the local network. */
  host: env.HOST || '127.0.0.1',
  appUrl,
  /** Allowed origins for state-changing requests and WebSockets (Vite dev server and local server) */
  allowedOrigins: new Set([
    appUrl,
    ...['localhost', '127.0.0.1', ...lanIps].flatMap((h) => [`http://${h}:5173`, `http://${h}:${port}`]),
  ]),
  logLevel: env.LOG_LEVEL || 'info',
  /** Session cookie gets the Secure flag when the app is served via HTTPS */
  secureCookies: appUrl.startsWith('https://'),
  /** Header set by the reverse proxy with the visitor's IP (e.g. X-Real-IP). Empty = use the socket address. */
  proxyIpHeader: env.PROXY_IP_HEADER?.trim() || '',
  /** Optional shared secret the proxy sends in X-Proxy-Secret; the IP header is trusted only if it matches. */
  proxySecret: env.PROXY_SECRET || '',
  dataDir: path.resolve(env.DATA_DIR || './data'),
  staticDir: path.resolve(import.meta.dirname, '../dist'),

  // ------------------------------------------------------------ Accounts
  /** open = anyone, invite = only with an invite link, closed = nobody (only the admin creates accounts) */
  registration: registration(env.REGISTRATION),
  /** A session ends after this many days without use */
  sessionIdleDays: int(env.SESSION_IDLE_DAYS, 14),
  /** A session ends after this many days at the latest */
  sessionMaxDays: int(env.SESSION_MAX_DAYS, 60),

  // ------------------------------------------------------- Quotas
  maxQuizzes: int(env.MAX_QUIZZES, 10_000),
  maxQuizzesPerUser: int(env.MAX_QUIZZES_PER_USER, 200),
  maxMediaBytes: int(env.MAX_MEDIA_MB, 2048) * 1024 * 1024,
  maxMediaBytesPerUser: int(env.MAX_MEDIA_MB_PER_USER, 200) * 1024 * 1024,
  /** Delete quizzes that have been neither edited nor played for this many days (0 = never) */
  retentionDays: int(env.RETENTION_DAYS, 0),
  maxUsers: int(env.MAX_USERS, 5000),

  // ------------------------------------------------------- Rate limits
  createsPerHour: int(env.CREATES_PER_HOUR, 60),
  uploadsPerHour: int(env.UPLOADS_PER_HOUR, 60),
  registrationsPerHour: int(env.REGISTRATIONS_PER_HOUR, 5),
  gamesPerUser: int(env.GAMES_PER_USER, 5),
  /** Players per IP and game (school classes often share one IP) */
  playersPerIp: int(env.PLAYERS_PER_IP, 100),
  /** Concurrent WebSocket connections per IP and in total */
  socketsPerIp: int(env.SOCKETS_PER_IP, 150),
  socketsTotal: int(env.SOCKETS_TOTAL, 5000),
} as const;

export type Config = typeof config;
