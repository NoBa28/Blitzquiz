// Uses documentation addresses only (RFC 5737: 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24; RFC 3849: 2001:db8::/32).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sessionCookie } from './auth.ts';
import { createClientIpResolver, parseSingleIp, proxyTrustWarning, type RequestLike } from './clientip.ts';

const SOCKET = '192.0.2.10';

function req(headers: Record<string, string | string[]> = {}, remoteAddress = SOCKET): RequestLike {
  return { headers, socket: { remoteAddress } };
}

describe('client IP', () => {
  it('uses the socket address and ignores all forwarding headers when PROXY_IP_HEADER is unset', () => {
    const ip = createClientIpResolver({ proxyIpHeader: '', proxySecret: '' });
    assert.equal(ip(req()), SOCKET);
    assert.equal(ip(req({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' })), SOCKET);
    assert.equal(ip(req({}, '::ffff:192.0.2.11')), '192.0.2.11', 'IPv4-mapped IPv6 is normalized');
  });

  it('uses the proxy header when it contains exactly one valid IP', () => {
    const ip = createClientIpResolver({ proxyIpHeader: 'X-Real-IP', proxySecret: '' });
    assert.equal(ip(req({ 'x-real-ip': '203.0.113.7' })), '203.0.113.7');
    assert.equal(ip(req({ 'x-real-ip': ' 2001:db8::1 ' })), '2001:db8::1');
    assert.equal(ip(req({ 'x-forwarded-for': '198.51.100.1' })), SOCKET, 'X-Forwarded-For is never used');
  });

  it('rejects a comma-separated list and falls back to the socket address', () => {
    const ip = createClientIpResolver({ proxyIpHeader: 'X-Real-IP', proxySecret: '' });
    assert.equal(ip(req({ 'x-real-ip': '198.51.100.1, 203.0.113.7' })), SOCKET);
    assert.equal(ip(req({ 'x-real-ip': ['203.0.113.7', '198.51.100.1'] })), SOCKET, 'header sent twice');
  });

  it('rejects empty and invalid header values', () => {
    const ip = createClientIpResolver({ proxyIpHeader: 'X-Real-IP', proxySecret: '' });
    assert.equal(ip(req({ 'x-real-ip': '' })), SOCKET);
    assert.equal(ip(req({ 'x-real-ip': '   ' })), SOCKET);
    for (const bad of ['unknown', '203.0.113.7:8080', '203.0.113.256', '203.0.113.7 198.51.100.1', 'example.com'])
      assert.equal(ip(req({ 'x-real-ip': bad })), SOCKET, bad);
    assert.equal(parseSingleIp(undefined), null);
  });

  it('trusts the header only with a matching X-Proxy-Secret when PROXY_SECRET is set', () => {
    const ip = createClientIpResolver({ proxyIpHeader: 'X-Real-IP', proxySecret: 'example-shared-secret' });
    assert.equal(ip(req({ 'x-real-ip': '203.0.113.7', 'x-proxy-secret': 'example-shared-secret' })), '203.0.113.7');
  });

  it('ignores the header with a wrong or missing X-Proxy-Secret', () => {
    const ip = createClientIpResolver({ proxyIpHeader: 'X-Real-IP', proxySecret: 'example-shared-secret' });
    assert.equal(ip(req({ 'x-real-ip': '203.0.113.7', 'x-proxy-secret': 'wrong-secret' })), SOCKET);
    assert.equal(ip(req({ 'x-real-ip': '203.0.113.7', 'x-proxy-secret': 'example-shared-secre' })), SOCKET);
    assert.equal(ip(req({ 'x-real-ip': '203.0.113.7' })), SOCKET);
  });

  it('warns only when the header is trusted without a secret', () => {
    assert.equal(proxyTrustWarning({ proxyIpHeader: '', proxySecret: '' }), null);
    assert.equal(proxyTrustWarning({ proxyIpHeader: 'X-Real-IP', proxySecret: 'example-shared-secret' }), null);
    assert.match(proxyTrustWarning({ proxyIpHeader: 'X-Real-IP', proxySecret: '' }) ?? '', /without PROXY_SECRET/);
  });
});

describe('session cookie', () => {
  it('adds the Secure flag only for HTTPS', () => {
    assert.doesNotMatch(sessionCookie('t', 60), /Secure/);
    assert.match(sessionCookie('t', 60, true), /; Secure$/);
    assert.match(sessionCookie('t', 60, true), /HttpOnly; SameSite=Strict/);
  });
});
