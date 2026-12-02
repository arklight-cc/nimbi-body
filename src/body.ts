/**
 * A body: the window's events, through the signals, to an engine, every frame. Where it draws (a window of
 * its own, a page for streaming software) is the engine's target; how often is the frame clock.
 */
import { WindowClient, type ClientStatus } from './client.ts';
import type { BodyConfig } from './config.ts';
import type { Engine } from './engine.ts';
import { limitPose } from './limit.ts';
import { Signals } from './signals.ts';

/** Calls back once a frame with the ms since the last (requestAnimationFrame in a browser). Returns a stop. */
export type FrameClock = (frame: (dtMs: number) => void) => () => void;

export const animationFrames: FrameClock = (frame) => {
  let last = performance.now();
  let id = 0;
  const loop = (t: number) => {
    frame(t - last);
    last = t;
    id = requestAnimationFrame(loop);
  };
  id = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(id);
};

export class Body {
  readonly signals: Signals;
  private readonly client: WindowClient;
  private stopClock: (() => void) | null = null;

  constructor(
    private readonly cfg: BodyConfig,
    private readonly engine: Engine,
    /** token: the window's token for this body (given at start, never in the settings). */
    o: { token: string; clock?: FrameClock; onStatus?: (s: ClientStatus, why?: string) => void; WebSocketImpl?: typeof WebSocket },
  ) {
    this.signals = new Signals(cfg);
    this.client = new WindowClient({ url: cfg.window.url, token: o.token, onEvent: (e) => this.signals.apply(e), onStatus: (s, why) => {
        // not connected (the core stopped or restarts): at rest until it is back (2026-11-29, the owner: her mouth stayed half open)
        if (s !== 'connected') this.signals.offline();
        o.onStatus?.(s, why);
      }, WebSocketImpl: o.WebSocketImpl });
    this.clock = o.clock ?? animationFrames;
  }

  private readonly clock: FrameClock;

  async start(): Promise<void> {
    await this.engine.load(this.cfg.model);
    this.client.start();
    this.stopClock = this.clock((dt) => this.engine.update(limitPose(this.signals.tick(dt), this.cfg), dt));
  }

  stop(): void {
    this.stopClock?.();
    this.stopClock = null;
    this.client.stop();
    this.engine.dispose();
  }
}
