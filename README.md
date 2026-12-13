# Blitzquiz

Live quiz app for groups, classes and events. The host shows the questions on a big screen; all players answer
on their phones or in a browser window, using a game PIN or QR code and **without an account**.
Creating, sharing and hosting quizzes requires an account.

The app runs locally on your computer and is tested via `localhost`.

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
  images.ts        Image validation and metadata removal
  game.ts          Game logic    ws.ts  Real-time connections
  *.test.ts        Unit tests
shared/types.ts    Shared types, limits, password rules, protocol
web/src/           Frontend (Svelte 5)
scripts/           Dev start, LAN mode, end-to-end test, emergency reset, backup
data/              Local data (created on first start, not in Git)
```

## Settings

Sensible defaults apply without any configuration. To change something, copy [`.env.example`](.env.example) to `.env`.
All settings are explained there, e.g. `REGISTRATION=open` so that test accounts can register without an invite.
