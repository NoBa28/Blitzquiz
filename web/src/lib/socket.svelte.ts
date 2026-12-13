import type { ClientMessage, ServerMessage } from '../../../shared/types.ts';

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** WebSocket with automatic reconnect (exponential backoff). */
export class GameSocket {
  status = $state<SocketStatus>('connecting');
  private ws: WebSocket | null = null;
  private attempt = 0;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly onMessage: (msg: ServerMessage) => void;
  private readonly onOpen: () => void;

  constructor(onMessage: (msg: ServerMessage) => void, onOpen: () => void) {
    this.onMessage = onMessage;
    this.onOpen = onOpen;
    document.addEventListener('visibilitychange', this.onVisible);
    addEventListener('online', this.onVisible);
    this.connect();
  }

  private onVisible = () => {
    if (document.visibilityState === 'visible' && !this.stopped && this.ws?.readyState !== WebSocket.OPEN) {
      clearTimeout(this.retryTimer);
      this.attempt = 0;
      this.connect();
    }
  };

  private connect() {
    if (this.stopped) return;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) {
      this.ws.onclose = null;
      this.ws.close();
    }
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.status = 'open';
      this.onOpen();
    };
    ws.onmessage = (e) => {
      try {
        this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
      } catch (err) {
        console.error('Invalid server message', err);
      }
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped || e.code === 4000) {
        this.status = 'closed';
        return;
      }
      this.status = 'reconnecting';
      const delay = Math.min(500 * 2 ** this.attempt++, 5000) + Math.random() * 300;
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
  }

  send(msg: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  close() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    removeEventListener('online', this.onVisible);
    this.ws?.close();
    this.ws = null;
    this.status = 'closed';
  }
}
