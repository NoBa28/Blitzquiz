# Blitzquiz

Live quiz app for groups, classes and events. The host shows the questions on a big screen; all players answer
on their phones or in a browser window, using a game PIN or QR code and **without an account**.
Creating, sharing and hosting quizzes requires an account.

For development it runs locally and is tested via `localhost` – no configuration file needed.
For hosting, a container image and a compose file for running behind a TLS reverse proxy are included
(see [Container deployment](#container-deployment)).

> **Language convention:** everything in this project (code, comments, docs, logs, tests) is in English.
> Only text that users see in the browser is German (Swiss spelling).

## Quick start

Requirement: [Node.js](https://nodejs.org) 24 or later.

```bash
npm install
npm run dev
```

1. The terminal prints a one-time link `http://localhost:5173/setup#token=…`. Open it and create the admin account.
2. In **Verwaltung → Einladungen** (admin area → invites) create invite links for more test accounts.
3. In **Meine Quizze** choose «Beispielquiz anlegen» (create sample quiz) and then «Starten». A game PIN appears.
4. Simulate players in **private browser windows** (nobody is signed in there): open `http://localhost:5173` and enter the PIN.

Code changes are applied immediately. Stop with Ctrl+C.

### Testing with phones (LAN test mode)

`localhost` only works on the computer itself. For phones on the same Wi-Fi:

```bash
npm run dev:lan
```

The terminal shows the network address (e.g. `http://192.168.1.20:5173`) and a QR code to scan.
Open the app on the computer via that address as well, so that links, QR codes and logins match.
With the built frontend: `npm run build && npm run start:lan` (port 3000).

If the phone cannot reach the page: both devices must be on the same Wi-Fi (not a guest network), and the computer's
firewall must allow the port, e.g. `sudo ufw allow from 192.168.0.0/16 to any port 5173`.
Use only on trusted networks.

### Testing the production build

```bash
npm run build
npm start            # → http://localhost:3000
```

This serves the built frontend without development tooling.

## Container deployment

The repository contains everything to build and run the app as a container behind a TLS reverse proxy.
It contains **no** real configuration: secrets, hostnames and the database always stay outside Git.

| File | Purpose |
| --- | --- |
| `Dockerfile` | Two-stage image on `node:24-slim`; runs as user `node` (uid 1000), data in the volume `/data` |
| `deploy/compose.yaml` | Service definition: no published ports, read-only filesystem, all capabilities dropped |
| `deploy/env.example` | Template for `deploy/.env` (compose variables: `APP_URL`, `APP_NETWORK`, `DATA_DIR`) |
| `deploy/blitzquiz.env.example` | Template for `deploy/blitzquiz.env` (container settings, e.g. `REGISTRATION`, `PROXY_SECRET`) |

### Build and start

```bash
# 1. Build the image (the name matches compose.yaml; pull_policy: never prevents pulling a foreign image)
docker build -t localhost/blitzquiz:latest .

# 2. Create the configuration from the templates (both files are gitignored)
cp deploy/env.example deploy/.env
cp deploy/blitzquiz.env.example deploy/blitzquiz.env
chmod 600 deploy/.env deploy/blitzquiz.env
#    then edit both files and replace the placeholders

# 3. Create the data directory: owned by uid/gid 1000 (user "node" in the image), mode 700
mkdir -p deploy/data && sudo chown 1000:1000 deploy/data && chmod 700 deploy/data

# 4. The external network shared with the reverse proxy must exist (name = APP_NETWORK)
docker network create app-blitzquiz      # only if it does not exist yet

# 5. Start and read the one-time setup link from the container log
docker compose -f deploy/compose.yaml up -d
docker logs blitzquiz
```

Podman works the same way (`podman build`, `podman compose`).

**The setup link is printed only in the container log** (`docker logs blitzquiz`), and only as long as no admin
account exists. Open it via the public address, create the admin account, and the link becomes invalid.

The container keeps all data in the host directory `DATA_DIR` (SQLite database including its `-wal`/`-shm`
files and images). To back it up, stop the container (`docker compose -f deploy/compose.yaml stop`), copy the
whole directory to a safe place outside the repository, and start the container again. Keep backups private:
they contain password hashes and sessions.

### Reverse proxy and client IP

- The container publishes **no ports**. Only containers on the network `APP_NETWORK` can reach port 3000 –
  that network should contain nothing except the reverse proxy.
- The proxy terminates TLS and forwards requests to `http://blitzquiz:3000`. WebSockets (`/ws`) must be passed through.
- The proxy must **overwrite** `X-Real-IP` with the visitor's address. `compose.yaml` sets `PROXY_IP_HEADER=X-Real-IP`,
  so rate limits and audit logs use that address. The header is used only if it contains exactly one IP address;
  otherwise the socket address is used.
- `X-Forwarded-For` is **never** trusted (a client can prepend fake addresses), and Fastify's `trustProxy` is disabled.
- **Trusting `X-Real-IP` without `PROXY_SECRET` is acceptable only while the app network contains nothing except the
  reverse proxy.** Any other container on that network could otherwise send a forged `X-Real-IP` and bypass the
  rate limits. The app logs a warning at startup in this mode.
- For additional protection set `PROXY_SECRET` in `deploy/blitzquiz.env` and configure the proxy to send the same
  value in an `X-Proxy-Secret` header. The secret is compared in constant time; requests without it fall back to the
  socket address.
- With an `https://` `APP_URL`, the session cookie automatically gets the `Secure` flag.

### What stays out of Git

`.gitignore` excludes `.env`, `.env.*`, `deploy/.env`, `deploy/blitzquiz.env`, `data/`, `*.db`, `*.db-wal` and
`*.db-shm`; only the `*.example` templates are committed. `.dockerignore` keeps the same files out of the image
build context. Never commit real hostnames, IP addresses, secrets, setup/invite/reset links or database files.

## Commands

| Command                        | Purpose                                                      |
| ------------------------------ | ------------------------------------------------------------ |
| `npm run dev`                  | Development with auto-reload (http://localhost:5173)         |
| `npm run dev:lan`              | Like `dev`, additionally reachable for phones on the Wi-Fi   |
| `npm run build`                | Build the frontend into `dist/`                              |
| `npm start`                    | Start the built app (http://localhost:3000)                  |
| `npm run start:lan`            | Start the built app in LAN test mode                         |
| `npm run check`                | Type-check TypeScript and Svelte                             |
| `npm test`                     | Unit tests (game, accounts, storage, images, data import)    |
| `npm run smoke`                | End-to-end and security test (see below)                     |
| `npm run audit`                | Check dependencies for known vulnerabilities                 |
| `npm run reset-link -- <name>` | Emergency: create a password reset link                      |
| `npm run backup`               | Back up the database and images to `data/backups/`           |

**End-to-end test** (60+ checks) against a freshly started app with an empty data folder:

```bash
rm -rf /tmp/bq && npm run build
DATA_DIR=/tmp/bq npm start                          # terminal 1
SETUP_TOKEN=<token from terminal 1> npm run smoke   # terminal 2
```

**Forgot the admin password:** run `npm run reset-link -- <username>` and open the link (works while the app is running).

**Reset everything:** stop the app and delete the `data/` folder. The next start prints a new setup link.

## Data storage

Everything lives in the `data/` folder (excluded from Git):

| What                                                  | Where                                              |
| ----------------------------------------------------- | -------------------------------------------------- |
| Accounts, sessions, invites, reset links, quizzes     | `data/blitzquiz.db` (SQLite database)              |
| Images                                                | `data/media/` (file name = checksum of the content) |
| Backups                                               | `data/backups/` (via `npm run backup`)             |

- **SQLite** is built into Node.js: no database server and no extra library.
- Changes are **transactions**: either everything is saved or nothing, even on a crash.
- The database **enforces rules itself**: unique usernames, every quiz has an existing owner, and deleting an account
  automatically deletes its sessions and quizzes.
- Passwords and session, invite and reset tokens are stored only as hashes.
- The schema is **versioned** (`server/db.ts`): later changes are applied automatically and in order on startup.
- Do **not** copy `blitzquiz.db` while the app is running (the copy may be incomplete); use `npm run backup` instead.
- To inspect the database, use e.g. the free [DB Browser for SQLite](https://sqlitebrowser.org) (open read-only).

Earlier versions stored data in JSON files. These are imported automatically on the first start and then kept in
`data/json-backup-<date>/`.

## Features

- **Live games** with a 6-digit PIN and QR code, up to 300 players per game
- **Question types:** single choice, multiple select, true/false; 2–4 answers, optional image
- **Speed-based scoring** (1000 → 500), streak bonus, double points or questions without points
- **Flow:** lobby → intro → question with countdown → reveal → leaderboard → podium, results as CSV
- **Robust:** automatic reconnect after connection loss or reload (players and host)
- **Accounts:** registration via invite link (or open/closed), change password, sign out everywhere, delete account
- **Sharing:** quizzes are private or "shared via link". Other signed-in users can host or copy a shared quiz.
- **Admin area** (`/admin`): disable/delete users, make admins, password reset links, invites, all quizzes
- **Responsive** from 320 px phones to projectors, haptic feedback, keyboard control for the host (Space = next, F = fullscreen)

## Security

- **Passwords** hashed with scrypt (OWASP parameters); rules against short and easily guessed passwords
- **Server-side sessions** (tokens stored only as hashes): signing out, password changes and disabling take effect
  immediately, even in running games. Cookie is `HttpOnly` and `SameSite=Strict`.
- **Brute-force protection:** lockout after 10 failed attempts per IP or 20 per account; the same error message for unknown users
- **Invite, reset and setup links** live in the URL fragment (`#…`), are single-use or time-limited and stored only as hashes
- **Access control:** quizzes belong to an account; foreign games cannot be taken over; admin functions for admins only
- **Web:** strict Content Security Policy without `unsafe-inline`, origin checks against cross-site requests (CSRF), clickjacking protection
- **Input** is validated and sanitized on the server; players see solutions only after the time is up, and only the server computes points
- **Images:** type detection from the file signature, metadata (e.g. GPS position) is removed, max. 5 MB and 8192 × 8192 pixels
- **Limits:** quotas for users, quizzes and image storage; rate limits for registration, uploads, PIN guessing and connections
- **Client IP:** taken from the socket by default; behind a reverse proxy only from a single-IP `X-Real-IP` header
  (optionally secured with `PROXY_SECRET`), never from `X-Forwarded-For` (see [Reverse proxy and client IP](#reverse-proxy-and-client-ip))
- With an `https://` address the session cookie also gets the `Secure` flag
- By default the app is only reachable from this computer (`127.0.0.1`); in LAN test mode also from the local network.

## Tech stack

| Area      | Choice                                | Why                                                             |
| --------- | ------------------------------------- | --------------------------------------------------------------- |
| Runtime   | **Node.js 24**                        | runs TypeScript directly: no build step for the server          |
| Server    | **Fastify 5** + `@fastify/websocket`  | fast, mature, actively maintained; WebSockets for real time     |
| Frontend  | **Svelte 5** + **Vite**               | small bundle, compiles to plain JavaScript                      |
| Storage   | **SQLite** (`node:sqlite`) + files    | built into Node, transactions, no extra library                 |
| Language  | **TypeScript** (strict)               | shared types and rules for server and client                    |

```
server/            Backend
  app.ts           Security headers, CSRF, error handling, static files
  routes/          HTTP routes: auth.ts, quizzes.ts, admin.ts
  db.ts            Database: connection, schema, migrations, transactions
  accounts.ts      Accounts, sessions, invites, reset links
  store.ts         Quizzes and images
  legacy.ts        One-time import of old JSON data
  auth.ts          Password hashing, secrets, cookies
  clientip.ts      Client IP from the socket or a trusted proxy header
  images.ts        Image validation and metadata removal
  game.ts          Game logic    ws.ts  Real-time connections
  *.test.ts        Unit tests
shared/types.ts    Shared types, limits, password rules, protocol
web/src/           Frontend (Svelte 5)
scripts/           Dev start, LAN mode, end-to-end test, emergency reset, backup
deploy/            compose.yaml and configuration templates for the container
Dockerfile         Container image
data/              Local data (created on first start, not in Git)
```

## Settings

Sensible defaults apply without any configuration. To change something, copy [`.env.example`](.env.example) to `.env`.
All settings are explained there, e.g. `REGISTRATION=open` so that test accounts can register without an invite.
