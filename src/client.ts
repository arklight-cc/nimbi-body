/**
 * The window connection (docs/PROTOCOL.md in the kernel): hello with the token, follow the body's events,
 * and connect again after the core restarts or stops (waiting longer each time, up to maxDelayMs). Uses the
 * WebSocket the browser or Node (22 and later) has.
 */
import type { BodyEvent } from './signals.ts';

/** What a body follows. */
export const BODY_EVENTS = ['speech.level', 'body.*', 'hear.start', 'hear.stop', 'hear.end', 'voice.left'];

export type ClientStatus = 'connecting' | 'connected' | 'refused' | 'closed';

export interface ClientOptions {
  url: string;
  token: string;
  onEvent: (e: BodyEvent) => void;
  onStatus?: (s: ClientStatus, why?: string) => void;
  /** First wait before connecting again (ms), doubling to maxDelayMs. */
  delayMs?: number;
  maxDelayMs?: number;
  /** For tests. */
  WebSocketImpl?: typeof WebSocket;
}

export class WindowClient {
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private delay: number;
  private stopped = false;

  constructor(private readonly o: ClientOptions) {
    this.delay = o.delayMs ?? 500;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.ws?.close();
    this.ws = null;
    this.o.onStatus?.('closed');
  }

  private open() {
    const Impl = this.o.WebSocketImpl ?? WebSocket;
    this.o.onStatus?.('connecting');
    const ws = new Impl(this.o.url);
    this.ws = ws;
    let refused = false;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', version: 1, token: this.o.token }));
    ws.onmessage = (m) => {
      let msg: { type?: string; name?: string; data?: unknown; message?: string };
      try {
        msg = JSON.parse(String(m.data)) as typeof msg;
      } catch {
        return;
      }
      if (msg.type === 'welcome') {
        this.delay = this.o.delayMs ?? 500;
        ws.send(JSON.stringify({ type: 'subscribe', events: BODY_EVENTS }));
        this.o.onStatus?.('connected');
      } else if (msg.type === 'event' && typeof msg.name === 'string') {
        this.o.onEvent({ name: msg.name, data: msg.data });
      } else if (msg.type === 'error' && /token|version/.test(msg.message ?? '')) {
        // a wrong token or version does not get better by trying again
        refused = true;
        this.o.onStatus?.('refused', msg.message);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped || refused) return;
      this.timer = setTimeout(() => this.open(), this.delay);
      this.delay = Math.min(this.o.maxDelayMs ?? 10_000, this.delay * 2);
    };
    ws.onerror = () => ws.close();
  }
}
