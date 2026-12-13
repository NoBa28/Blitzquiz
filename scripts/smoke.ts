// End-to-end and security test against the locally running app (freshly started, empty data folder).
// Usage (two terminals, empty data folder):
//   1) DATA_DIR=/tmp/bq npm start
//   2) SETUP_TOKEN=<token from the setup link in terminal 1> npm run smoke
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import type { HostState, PlayerState, ServerMessage } from '../shared/types.ts';

const BASE = process.env.BASE ?? 'http://localhost:3000';
const SETUP_TOKEN = process.env.SETUP_TOKEN ?? '';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
const PW = 'Bike-Table-Rain-7';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  checks++;
};
const eq = <T>(a: T, b: T, msg: string) => {
  assert.equal(a, b, msg);
  checks++;
};

// ---------------------------------------------------------------- HTTP helpers
class Session {
  cookie = '';
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Origin: BASE,
        ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0]!.endsWith('=') ? '' : setCookie.split(';')[0]!;
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    return { status: res.status, data, headers: res.headers, setCookie };
  }
}

function png(): Buffer {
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
    chunk('tEXt', Buffer.from('Location\0Bern 46.94N')),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ----------------------------------------------------------- WebSocket helpers
type Conn = { ws: WebSocket; wait: (pred: (m: ServerMessage) => boolean) => Promise<ServerMessage>; send: (m: object) => void };
function connect(headers: Record<string, string> = {}): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL, { headers: { Origin: BASE, ...headers } });
    const msgs: ServerMessage[] = [];
    const waiters: [(m: ServerMessage) => boolean, (m: ServerMessage) => void][] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      const w = waiters.find((x) => x[0](m));
      if (w) {
        waiters.splice(waiters.indexOf(w), 1);
        w[1](m);
      } else msgs.push(m);
    });
    ws.on('open', () =>
      resolve({
        ws,
        send: (m) => ws.send(JSON.stringify(m)),
        wait: (pred) => {
          const hit = msgs.find(pred);
          if (hit) {
            msgs.splice(msgs.indexOf(hit), 1);
            return Promise.resolve(hit);
          }
          return new Promise((res, rej) => {
            waiters.push([pred, res]);
            setTimeout(() => rej(new Error('timeout')), 15000);
          });
        },
      }),
    );
    ws.on('error', reject);
  });
}
const errCode = async (c: Conn) => ((await c.wait((m) => m.t === 'error')) as { code: string }).code;
const hostState = (pred: (s: HostState) => boolean) => (m: ServerMessage) => m.t === 'host:state' && pred(m.state);
const playerState = (pred: (s: PlayerState) => boolean) => (m: ServerMessage) => m.t === 'player:state' && pred(m.state);

// ======================================================================= Tests
const anon = new Session();
const admin = new Session();
const alice = new Session();
const bob = new Session();

// --- Headers & baseline protection
{
  const res = await fetch(BASE + '/');
  const csp = res.headers.get('content-security-policy') ?? '';
  ok(csp.includes("script-src 'self'") && !csp.includes('unsafe-inline'), 'strict CSP without unsafe-inline');
  ok(csp.includes("frame-ancestors 'none'"), 'clickjacking protection');
  eq(res.headers.get('x-content-type-options'), 'nosniff', 'nosniff');
  eq((await anon.req('GET', '/api/auth/me')).headers.get('cache-control'), 'no-store', 'API responses are not cached');
}

// --- First-time setup
{
  const me = await anon.req('GET', '/api/auth/me');
  eq(me.data.setupNeeded, true, 'setup needed on fresh server');
  eq((await anon.req('POST', '/api/setup', { token: 'wrong', username: 'chef', password: PW })).status, 403, 'wrong setup token rejected');
  const setup = await admin.req('POST', '/api/setup', { token: SETUP_TOKEN, username: 'chef', password: PW });
  eq(setup.status, 201, 'admin created via setup link');
  ok(/HttpOnly/.test(setup.setCookie!) && /SameSite=Strict/.test(setup.setCookie!), 'session cookie is HttpOnly + SameSite=Strict');
  eq((await anon.req('POST', '/api/setup', { token: SETUP_TOKEN, username: 'chef2', password: PW })).status, 404, 'setup link works only once');
}

// --- Registration only with an invite
{
  eq((await anon.req('POST', '/api/auth/register', { username: 'alice', password: PW })).status, 403, 'no registration without invite');
  eq((await anon.req('POST', '/api/admin/invites', { uses: 1 })).status, 401, 'anonymous cannot create invites');
  const inv = await admin.req('POST', '/api/admin/invites', { uses: 1, days: 1, note: 'Test' });
  const code = new URL(inv.data.url).hash.split('=')[1]!;
  eq((await alice.req('POST', '/api/auth/register', { username: 'alice', password: 'kurz', invite: code })).status, 400, 'weak password rejected');
  eq((await alice.req('POST', '/api/auth/register', { username: 'alice', password: PW, invite: code })).status, 201, 'register with invite');
  eq((await bob.req('POST', '/api/auth/register', { username: 'bob', password: PW, invite: code })).status, 403, 'invite used up');
  const inv2 = await admin.req('POST', '/api/admin/invites', { uses: 1 });
  eq((await bob.req('POST', '/api/auth/register', { username: 'bob', password: PW, invite: new URL(inv2.data.url).hash.split('=')[1] })).status, 201, 'second user');
  eq((await alice.req('POST', '/api/admin/invites', { uses: 5 })).status, 403, 'normal user cannot create invites');
  eq((await alice.req('GET', '/api/admin/users')).status, 403, 'normal user cannot list users');
}

// --- Login
{
  const s = new Session();
  const bad = await s.req('POST', '/api/auth/login', { username: 'alice', password: 'wrong-wrong-1' });
  const unknown = await s.req('POST', '/api/auth/login', { username: 'nobody', password: 'wrong-wrong-1' });
  eq(bad.status, 401, 'wrong password');
  eq(bad.data.error, unknown.data.error, 'same error for unknown user (no account enumeration)');
  eq((await s.req('POST', '/api/auth/login', { username: 'ALICE', password: PW })).status, 200, 'login (case-insensitive)');
  eq((await s.req('POST', '/api/auth/logout', {})).status, 200, 'logout');
}

// --- CSRF / foreign origin
{
  eq((await alice.req('POST', '/api/quizzes', {}, { Origin: 'https://evil.example' })).status, 403, 'foreign origin blocked');
  const noOrigin = await fetch(BASE + '/api/quizzes', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: alice.cookie }, body: '{}' });
  eq(noOrigin.status, 403, 'missing origin blocked for writes');
  const textPlain = await fetch(BASE + '/api/quizzes', { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: BASE, Cookie: alice.cookie }, body: '{}' });
  eq(textPlain.status, 415, 'text/plain bodies rejected');
}

// --- Quizzes: ownership & visibility
const quizBody = {
  title: 'Smoke',
  questions: [
    { type: 'single', text: '1+1?', timeLimit: 5, answers: [{ text: '2', correct: true }, { text: '3' }] },
    { type: 'truefalse', text: 'Is the sky blue?', timeLimit: 5, answers: [{ correct: true }] },
  ],
};
eq((await anon.req('POST', '/api/quizzes', quizBody)).status, 401, 'anonymous cannot create quizzes');
const created = await alice.req('POST', '/api/quizzes', quizBody);
eq(created.status, 201, 'alice creates quiz');
const quizId = created.data.id as string;
ok(!('ownerId' in created.data), 'owner id is not exposed');
eq(created.data.visibility, 'private', 'quizzes are private by default');
for (const [m, p] of [['GET', ''], ['PUT', ''], ['DELETE', ''], ['GET', '/export']] as const) {
  eq((await bob.req(m, `/api/quizzes/${quizId}${p}`, m === 'PUT' ? quizBody : undefined)).status, 404, `bob cannot ${m} ${p || 'quiz'} of alice`);
}
eq((await bob.req('GET', `/api/quizzes/${quizId}/public`)).status, 404, 'private quiz is not visible via link');
eq((await bob.req('POST', `/api/quizzes/${quizId}/copy`, {})).status, 404, 'private quiz cannot be copied');
eq((await alice.req('PUT', `/api/quizzes/${quizId}`, { ...quizBody, visibility: 'link' })).status, 200, 'alice shares quiz');
const pub = await anon.req('GET', `/api/quizzes/${quizId}/public`);
eq(pub.status, 200, 'shared quiz summary is public');
ok(!('questions' in pub.data), 'summary contains no questions/answers');
eq(pub.data.ownerName, 'alice', 'summary shows owner name');
const copy = await bob.req('POST', `/api/quizzes/${quizId}/copy`, {});
eq(copy.status, 201, 'bob copies shared quiz');
eq(copy.data.visibility, 'private', 'copies start private');
eq((await alice.req('GET', `/api/quizzes/${copy.data.id}`)).status, 404, 'alice cannot edit bob’s copy');
eq((await admin.req('GET', `/api/quizzes/${quizId}`)).status, 200, 'admin can moderate any quiz');

// --- Images
{
  eq((await anon.req('POST', '/api/media', png(), { 'Content-Type': 'image/png' })).status, 401, 'anonymous cannot upload');
  const up = await alice.req('POST', '/api/media', png(), { 'Content-Type': 'image/png' });
  eq(up.status, 201, 'png upload');
  const img = await fetch(`${BASE}/media/${up.data.name}`);
  const bytes = Buffer.from(await img.arrayBuffer());
  ok(!bytes.includes(Buffer.from('Bern')), 'metadata stripped from stored image');
  ok((img.headers.get('content-security-policy') ?? '').includes('sandbox'), 'images served with sandbox CSP');
  eq((await alice.req('POST', '/api/media', Buffer.from('<svg onload=alert(1)>'), { 'Content-Type': 'image/png' })).status, 400, 'fake image rejected');
  eq((await fetch(`${BASE}/media/..%2f..%2faccounts.json`)).status, 404, 'no path traversal');
}

// --- WebSocket: origin, login, foreign games
await assert.rejects(connect({ Origin: 'https://evil.example' }), 'foreign origin websocket rejected');
checks++;
{
  const c = await connect();
  c.send({ t: 'host:create', quizId });
  eq(await errCode(c), 'unauthorized', 'anonymous cannot host');
  c.ws.close();
}
const host = await connect({ Cookie: alice.cookie });
host.send({ t: 'host:create', quizId });
const { pin } = (await host.wait((m) => m.t === 'host:created')) as { pin: string };
{
  const intruder = await connect({ Cookie: bob.cookie });
  intruder.send({ t: 'host:attach', pin });
  eq(await errCode(intruder), 'game_not_found', 'bob cannot take over alice’s game');
  intruder.send({ t: 'host:start' });
  eq(await errCode(intruder), 'bad_request', 'bob cannot control the game');
  intruder.ws.close();
  const mod = await connect({ Cookie: admin.cookie });
  mod.send({ t: 'host:attach', pin });
  await mod.wait((m) => m.t === 'host:state');
  checks++;
  mod.ws.close();
}

// --- Game flow with 3 players (without accounts)
const names = ['Anna', 'Ben', 'Céline'];
const players = await Promise.all(names.map(() => connect()));
const tokens: string[] = [];
for (const [i, p] of players.entries()) {
  p.send({ t: 'player:join', pin, name: names[i] });
  tokens.push(((await p.wait((m) => m.t === 'player:joined')) as { token: string }).token);
}
await host.wait(hostState((s) => s.players.length === 3));
host.send({ t: 'host:start' });
await host.wait(hostState((s) => s.phase === 'intro'));
host.send({ t: 'host:skip' });
for (const p of players) await p.wait(playerState((s) => s.phase === 'question'));
players[0]!.send({ t: 'player:answer', question: 0, choices: [0] });
players[1]!.send({ t: 'player:answer', question: 0, choices: [1] });
players[2]!.send({ t: 'player:answer', question: 0, choices: [0] });
const reveal = (await host.wait(hostState((s) => s.phase === 'reveal'))) as { state: HostState };
assert.deepEqual(reveal.state.counts, [2, 1]);
checks++;
players[1]!.ws.terminate();
await host.wait(hostState((s) => s.players.some((p) => p.name === 'Ben' && !p.connected)));
const ben2 = await connect();
ben2.send({ t: 'player:resume', pin, token: tokens[1] });
eq(((await ben2.wait(playerState(() => true))) as { state: PlayerState }).state.name, 'Ben', 'player resumes with token');
ben2.ws.terminate();
host.send({ t: 'host:next' });
await host.wait(hostState((s) => s.phase === 'leaderboard'));
host.send({ t: 'host:next' });
host.send({ t: 'host:skip' });
await players[0]!.wait(playerState((s) => s.phase === 'question' && s.question?.index === 1));
players[0]!.send({ t: 'player:answer', question: 1, choices: [0] });
players[2]!.send({ t: 'player:answer', question: 1, choices: [1] });
await host.wait(hostState((s) => s.phase === 'reveal'));
host.send({ t: 'host:next' });
const podium = (await host.wait(hostState((s) => s.phase === 'podium'))) as { state: HostState };
eq(podium.state.leaderboard[0]!.name, 'Anna', 'podium winner');

// --- Disabling takes effect immediately (HTTP and running WebSocket control)
{
  const users = (await admin.req('GET', '/api/admin/users')).data as unknown as { id: string; username: string }[];
  const aliceId = users.find((u) => u.username === 'alice')!.id;
  eq((await admin.req('PATCH', `/api/admin/users/${aliceId}`, { disabled: true })).status, 200, 'admin disables alice');
  await players[0]!.wait((m) => m.t === 'ended');
  checks++; // games of the disabled account are ended
  eq((await alice.req('GET', '/api/quizzes')).status, 401, 'disabled user is logged out');
  eq((await new Session().req('POST', '/api/auth/login', { username: 'alice', password: PW })).status, 401, 'disabled user cannot log in');
  host.send({ t: 'host:start' });
  eq(await errCode(host), 'unauthorized', 'disabled user loses game control immediately');
}

// --- Logging out makes the cookie worthless
{
  const stolen = bob.cookie;
  await bob.req('POST', '/api/auth/logout', {});
  const s = new Session();
  s.cookie = stolen;
  eq((await s.req('GET', '/api/quizzes')).status, 401, 'old cookie invalid after logout');
}

for (const c of [host, ...players]) c.ws.close();
console.log(`SMOKE OK – ${checks} checks passed`);
