/**
 * From the window's events to a pose, frame by frame: the mouth follows speech.level (quick to open,
 * slower to close), the expression fades to the feeling's look, the eyes blink at random and rest half shut
 * when drowsy, the breath goes on. No model format here.
 */
import type { BodyState } from '@arklight/nimbi-kernel';
import type { BodyConfig } from './config.ts';
import type { Pose } from './engine.ts';

/** An event as the window sends it. */
export type BodyEvent = { name: string; data: unknown };

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const STATES: readonly BodyState[] = ['awake', 'drowsy', 'asleep', 'away'];

export class Signals {
  private level = 0;
  private mouth = 0;
  private state: BodyState = 'awake';
  private listening = false;
  /** The expression shown and the one before it, with how far the change is (0 to 1). */
  private look: { from: { name: string; weight: number }; to: { name: string; weight: number }; t: number };
  private nextBlinkMs: number;
  private blinkMs = -1;
  private breathT = 0;

  constructor(
    private readonly cfg: BodyConfig,
    private readonly rnd: () => number = Math.random,
  ) {
    const none = { name: cfg.neutral, weight: 1 };
    this.look = { from: none, to: none, t: 1 };
    this.nextBlinkMs = this.blinkGap();
  }

  /** Takes one event from the window (others are ignored). */
  apply(e: BodyEvent): void {
    const d = (e.data ?? {}) as Record<string, unknown>;
    switch (e.name) {
      case 'speech.level':
        if (typeof d.level === 'number') this.level = clamp(d.level);
        break;
      case 'body.feeling': {
        const look = typeof d.feeling === 'string' ? this.cfg.feelings[d.feeling] : undefined;
        const to = look ? { name: look.expression, weight: clamp(look.weight ?? 1) } : { name: this.cfg.neutral, weight: 1 };
        if (to.name === this.look.to.name && to.weight === this.look.to.weight) break;
        this.look = { from: this.current(), to, t: 0 };
        break;
      }
      case 'body.state':
        if (STATES.includes(d.state as BodyState)) this.state = d.state as BodyState;
        if (this.state !== 'awake') this.level = 0;
        break;
      case 'hear.start':
        this.listening = true;
        break;
      case 'hear.stop':
      case 'hear.end':
      case 'voice.left':
        this.listening = false;
        break;
    }
  }

  /** The pose after dtMs more. */
  tick(dtMs: number): Pose {
    const c = this.cfg;
    // the mouth: quick to open, slower to close
    const target = clamp(this.level * c.mouth.gain);
    const ms = target > this.mouth ? c.mouth.attackMs : c.mouth.releaseMs;
    this.mouth += (target - this.mouth) * (1 - Math.exp(-dtMs / Math.max(1, ms)));
    if (this.mouth < 0.005) this.mouth = 0;
    // the expression change
    this.look.t = Math.min(1, this.look.t + dtMs / Math.max(1, c.feelingFadeMs));
    if (this.look.t > 0.999) this.look.t = 1;
    const expressions: Record<string, number> = {};
    const add = (name: string, w: number) => {
      if (name && w > 0.001) expressions[name] = Math.min(1, (expressions[name] ?? 0) + w);
    };
    if (this.look.t >= 1) add(this.look.to.name, this.look.to.weight);
    else {
      add(this.look.from.name, this.look.from.weight * (1 - this.look.t));
      add(this.look.to.name, this.look.to.weight * this.look.t);
    }
    // breathing (slower asleep)
    const perMin = this.state === 'asleep' ? c.breath.asleepPerMinute : c.breath.perMinute;
    this.breathT = (this.breathT + (dtMs / 60_000) * perMin) % 1;
    const breath = (1 - Math.cos(this.breathT * 2 * Math.PI)) / 2;
    return {
      mouth: this.state === 'awake' || this.state === 'drowsy' ? this.mouth : 0,
      expressions,
      eyesClosed: this.eyes(dtMs),
      breath,
      state: this.state,
      listening: this.listening,
      speaking: this.level > 0,
      visible: this.state !== 'away',
    };
  }

  private current() {
    return this.look.t >= 0.5 ? this.look.to : this.look.from;
  }

  private blinkGap(): number {
    const [lo, hi] = this.cfg.blink.everySec;
    // drowsy: blinks come slower
    return (lo + (hi - lo) * this.rnd()) * 1000 * (this.state === 'drowsy' ? 1.5 : 1);
  }

  /** How closed the eyes are now: shut asleep, half when drowsy, and a blink now and then. */
  private eyes(dtMs: number): number {
    if (this.state === 'asleep') return 1;
    const rest = this.state === 'drowsy' ? clamp(this.cfg.drowsyLids) : 0;
    const b = this.cfg.blink;
    if (this.blinkMs < 0) {
      this.nextBlinkMs -= dtMs;
      if (this.nextBlinkMs > 0) return rest;
      this.blinkMs = 0;
    } else this.blinkMs += dtMs;
    const t = this.blinkMs;
    let shut: number;
    if (t < b.closeMs) shut = t / b.closeMs;
    else if (t < b.closeMs + b.holdMs) shut = 1;
    else if (t < b.closeMs + b.holdMs + b.openMs) shut = 1 - (t - b.closeMs - b.holdMs) / b.openMs;
    else {
      this.blinkMs = -1;
      this.nextBlinkMs = this.blinkGap();
      shut = 0;
    }
    return rest + (1 - rest) * shut;
  }
}
