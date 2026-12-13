// Determines the client IP address for rate limits, audit logs and WebSockets.
//
// Default (PROXY_IP_HEADER unset): the direct socket address. Every forwarding header is ignored,
// so clients cannot spoof their address.
//
// Behind a reverse proxy (PROXY_IP_HEADER=X-Real-IP): the proxy overwrites that header with the
// visitor's address. It is used only if it contains exactly one valid IP address. X-Forwarded-For is
// never trusted, because a client can prepend fake addresses to it.
//
// With PROXY_SECRET set, the header is trusted only if the request also carries a matching
// X-Proxy-Secret header (compared in constant time). Fastify's trustProxy stays disabled.
import crypto from 'node:crypto';
import net from 'node:net';

export const PROXY_SECRET_HEADER = 'x-proxy-secret';

export interface ClientIpOptions {
  /** Name of the header set by the reverse proxy (e.g. X-Real-IP), or empty to use the socket address */
  proxyIpHeader: string;
  /** Shared secret that the proxy sends in X-Proxy-Secret, or empty */
  proxySecret: string;
}

/** The parts of a request that are needed (works for Fastify requests and raw Node requests). */
export interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string | undefined };
}

/** "::ffff:192.0.2.1" (IPv4-mapped IPv6) → "192.0.2.1", so that one client has one key. */
function normalize(ip: string): string {
  return ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
}

function socketAddress(req: RequestLike): string {
  return normalize(req.socket.remoteAddress ?? 'unknown');
}

/** Returns the header value only if it is exactly one IPv4 or IPv6 address, otherwise null. */
export function parseSingleIp(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null; // missing or sent multiple times
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes(',') || net.isIP(trimmed) === 0) return null;
  return normalize(trimmed);
}

function secretMatches(provided: string | string[] | undefined, expected: string): boolean {
  if (typeof provided !== 'string') return false;
  // Hash both values so that the comparison takes the same time regardless of length
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export type ClientIpResolver = (req: RequestLike) => string;

export function createClientIpResolver(options: ClientIpOptions): ClientIpResolver {
  const header = options.proxyIpHeader.trim().toLowerCase();
  const secret = options.proxySecret;
  if (!header) return socketAddress;

  return (req) => {
    if (secret && !secretMatches(req.headers[PROXY_SECRET_HEADER], secret)) return socketAddress(req);
    return parseSingleIp(req.headers[header]) ?? socketAddress(req);
  };
}

/** Warning for the log when the proxy header is trusted without a shared secret (null = no warning). */
export function proxyTrustWarning(options: ClientIpOptions): string | null {
  if (!options.proxyIpHeader.trim() || options.proxySecret) return null;
  return (
    `${options.proxyIpHeader} is trusted without PROXY_SECRET. This is safe only when no other ` +
    'container or host can reach the app directly (only the reverse proxy).'
  );
}
