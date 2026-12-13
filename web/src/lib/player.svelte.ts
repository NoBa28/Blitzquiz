import type { ErrorCode, PlayerState, ServerMessage } from '../../../shared/types.ts';
import { GameSocket } from './socket.svelte.ts';

const STORAGE_KEY = 'blitzquiz.player';

interface Session {
  pin: string;
  token: string;
}

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s && typeof s.pin === 'string' && typeof s.token === 'string' ? s : null;
  } catch {
    return null;
  }
}

function saveSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode or similar */
  }
}

export type PlayerStatus = 'idle' | 'joining' | 'playing' | 'kicked' | 'ended' | 'lost';

/** A player's connection – persists across page changes. */
class PlayerConnection {
  state = $state<PlayerState | null>(null);
  status = $state<PlayerStatus>('idle');
  error = $state<{ code: ErrorCode; message: string } | null>(null);
  /** Point in time (performance.now) at which state.remainingMs runs out */
  deadline = $state<number | null>(null);
  private socket: GameSocket | null = null;
  private session: Session | null = loadSession();
  private pendingJoin: { pin: string; name: string; resolve: () => void; reject: (e: Error) => void } | null = null;

  get hasSession() {
    return this.session !== null;
  }

  get connection() {
    return this.socket?.status ?? 'closed';
  }

  private ensureSocket() {
    if (this.socket) return;
    this.socket = new GameSocket(
      (msg) => this.onMessage(msg),
      () => this.onOpen(),
    );
  }

  private onOpen() {
    if (this.session) {
      this.socket!.send({ t: 'player:resume', pin: this.session.pin, token: this.session.token });
    } else if (this.pendingJoin) {
      this.socket!.send({ t: 'player:join', pin: this.pendingJoin.pin, name: this.pendingJoin.name });
    }
  }

  private onMessage(msg: ServerMessage) {
    switch (msg.t) {
      case 'player:joined':
        this.session = { pin: msg.pin, token: msg.token };
        saveSession(this.session);
        this.status = 'playing';
        this.error = null;
        this.pendingJoin?.resolve();
        this.pendingJoin = null;
        break;
      case 'player:state':
        this.state = msg.state;
        this.deadline = msg.state.remainingMs === null ? null : performance.now() + msg.state.remainingMs;
        this.status = 'playing';
        break;
      case 'kicked':
        this.finish('kicked');
        break;
      case 'ended':
        this.finish('ended');
        break;
      case 'error':
        if (this.pendingJoin) {
          this.pendingJoin.reject(new Error(msg.message));
          this.pendingJoin = null;
          this.status = 'idle';
          this.disconnect();
        } else if (['not_found', 'game_not_found'].includes(msg.code) && this.status !== 'ended') {
          this.finish('lost');
        } else {
          this.error = { code: msg.code, message: msg.message };
        }
        break;
    }
  }

  private finish(status: PlayerStatus) {
    this.status = status;
    this.session = null;
    saveSession(null);
    this.disconnect();
  }

  private disconnect() {
    this.socket?.close();
    this.socket = null;
  }

  join(pin: string, name: string): Promise<void> {
    this.finish('idle');
    this.state = null;
    this.status = 'joining';
    return new Promise((resolve, reject) => {
      this.pendingJoin = { pin, name, resolve, reject };
      this.ensureSocket();
    });
  }

  /** After a reload: continue the existing session. */
  resume(): boolean {
    if (!this.session) return false;
    if (!this.socket) {
      this.status = 'joining';
      this.ensureSocket();
    }
    return true;
  }

  answer(choices: number[]) {
    if (!this.state?.question) return;
    this.error = null;
    this.socket?.send({ t: 'player:answer', question: this.state.question.index, choices });
  }

  /** Forget the session locally without leaving the game (e.g. after the final results). */
  reset() {
    this.finish('idle');
    this.state = null;
  }

  leave() {
    this.socket?.send({ t: 'player:leave' });
    this.finish('idle');
    this.state = null;
  }
}

export const player = new PlayerConnection();
