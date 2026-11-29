/**
 * From the window's events to a pose, frame by frame, by the settings' `motion` (no model format here):
 * - the mouth follows speech.level (quick to open, slower to close), and the head moves with her voice;
 * - the expression fades to the feeling's look; a feeling may also change the movement;
 * - the eyes blink at random, rest half shut when drowsy, shut asleep; they jump a little now and then, and
 *   look away while she thinks;
 * - she sways, moves her weight now and then, breathes; nods at the end of a sentence and while listening.
 * Movement has reasons and timing (her voice, their turn, her thinking); the wander under it is only a floor.
 */
import type { BodyState } from '@arklight/nimbi-kernel';
import type { BodyConfig } from './config.ts';
import type { Pose, Turn } from './engine.ts';

/** An event as the window sends it. */
export type BodyEvent = { name: string; data: unknown };

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const STATES: readonly BodyState[] = ['awake', 'drowsy', 'asleep', 'away'];
/** Eases a value towards a target with a time constant (ms). */
const ease = (v: number, target: number, dtMs: number, ms: number) => v + (target - v) * (1 - Math.exp(-dtMs / Math.max(1, ms)));

/** A value that drifts to a new random target every [min, max] seconds, smoothly. */
class Wander {
  value = 0;
  private target = 0;
  private left = 0;
  constructor(
    private readonly rnd: () => number,
    private readonly smoothMs: number,
  ) {}
  step(dtMs: number, amp: number, everySec: readonly [number, number], centre = 0): number {
    this.left -= dtMs;
    if (this.left <= 0) {
      this.target = centre + (this.rnd() * 2 - 1) * amp;
      this.left = (everySec[0] + (everySec[1] - everySec[0]) * this.rnd()) * 1000;
    }
    this.value = ease(this.value, this.target, dtMs, this.smoothMs);
    return this.value;
  }
  /** Jumps to a target now (and holds it until the next turn). */
  set(target: number, holdMs: number): void {
    this.target = target;
    this.left = holdMs;
  }
}

export class Signals {
  private level = 0;
  private voice = 0;
  private mouth = 0;
  private state: BodyState = 'awake';
  private feeling = '';
  private listening = false;
  private thinking = false;
  private thinkingSince = 0;
  private lookingAway = false;
  private now = 0;
  /** The expression shown and the one before it, with how far the change is (0 to 1). */
  private look: { from: { name: string; weight: number }; to: { name: string; weight: number }; t: number };
  private nextBlinkMs: number;
  private blinkMs = -1;
  private breathT = 0;
  private swayT = 0;
  /** A nod going on: ms into it, or -1. */
  private nodMs = -1;
  private nextListenNod = 0;
  private readonly lean: Wander;
  private readonly headYaw: Wander;
  private readonly headPitch: Wander;
  private readonly gazeX: Wander;
  private readonly gazeY: Wander;
  private head: Turn = { yaw: 0, pitch: 0, roll: 0 };

  constructor(
    private readonly cfg: BodyConfig,
    private readonly rnd: () => number = Math.random,
  ) {
    const none = { name: cfg.neutral, weight: 1 };
    this.look = { from: none, to: none, t: 1 };
    this.nextBlinkMs = this.blinkGap();
    // weight moves slowly; the head drifts; the eyes jump (a saccade takes tens of ms)
    this.lean = new Wander(rnd, 1500);
    this.headYaw = new Wander(rnd, 600);
    this.headPitch = new Wander(rnd, 600);
    this.gazeX = new Wander(rnd, 30);
    this.gazeY = new Wander(rnd, 30);
  }

  /** Takes one event from the window (others are ignored). */
  apply(e: BodyEvent): void {
    const d = (e.data ?? {}) as Record<string, unknown>;
    const m = this.cfg.motion;
    switch (e.name) {
      case 'speech.level': {
        if (typeof d.level !== 'number') break;
        const was = this.level;
        this.level = clamp(d.level);
        if (this.level > 0 && this.thinking) this.stopThinking();
        // the end of a sentence: a small nod now and then
        if (was > 0 && this.level === 0 && this.rnd() < m.speaking.nodAtBreaks) this.nod();
        break;
      }
      case 'body.feeling': {
        this.feeling = typeof d.feeling === 'string' ? d.feeling : '';
        const look = this.cfg.feelings[this.feeling];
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
        if (this.thinking) this.stopThinking();
        this.nextListenNod = this.now + this.gap(m.listening.nodEverySec);
        break;
      case 'hear.stop':
        // they finished: a nod, maybe, and she thinks of what to say
        if (this.listening && this.rnd() < m.listening.nodChance) this.nod();
        this.listening = false;
        this.startThinking();
        break;
      case 'hear.end':
      case 'voice.left':
        this.listening = false;
        break;
    }
  }

  /** The pose after dtMs more. */
  tick(dtMs: number): Pose {
    this.now += dtMs;
    const m = this.cfg.motion;
    const fm = this.cfg.motion.byFeeling[this.feeling] ?? {};
    const awake = this.state === 'awake' || this.state === 'drowsy';
    // the mouth: quick to open, slower to close
    const target = clamp(this.level * m.mouth.gain);
    this.mouth = ease(this.mouth, target, dtMs, target > this.mouth ? m.mouth.attackMs : m.mouth.releaseMs);
    if (this.mouth < 0.005) this.mouth = 0;
    this.voice = ease(this.voice, this.level, dtMs, 120);
    // the expression change
    this.look.t = Math.min(1, this.look.t + dtMs / Math.max(1, m.feelingFadeMs));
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
    const perMin = this.state === 'asleep' ? m.breath.asleepPerMinute : m.breath.perMinute;
    this.breathT = (this.breathT + (dtMs / 60_000) * perMin) % 1;
    const breath = (1 - Math.cos(this.breathT * 2 * Math.PI)) / 2;
    // the body: a slow sway and her weight moved now and then (less asleep)
    const still = this.state === 'asleep' ? 0.3 : 1;
    const sway = m.idle.sway * (fm.sway ?? 1) * still;
    this.swayT = (this.swayT + dtMs / (m.idle.swaySec * 1000)) % 1;
    const lean = this.lean.step(dtMs, m.idle.shift * still, m.idle.shiftEverySec);
    const body: Turn = {
      yaw: sway * 0.5 * Math.sin(this.swayT * 2 * Math.PI * 0.5),
      pitch: sway * 0.3 * Math.sin(this.swayT * 2 * Math.PI + 1),
      roll: sway * Math.sin(this.swayT * 2 * Math.PI) + lean,
    };
    // the head: a little wander, her voice, a nod, listening tilt, a feeling, sleepiness
    if (this.listening && this.now >= this.nextListenNod) {
      if (this.rnd() < m.listening.nodChance) this.nod();
      this.nextListenNod = this.now + this.gap(m.listening.nodEverySec);
    }
    let nod = 0;
    if (this.nodMs >= 0) {
      this.nodMs += dtMs;
      nod = this.nodMs < m.nod.ms ? m.nod.deg * Math.sin((Math.PI * this.nodMs) / m.nod.ms) : 0;
      if (this.nodMs >= m.nod.ms) this.nodMs = -1;
    }
    const down = (this.state === 'asleep' ? m.asleepHeadDown : this.state === 'drowsy' ? m.drowsyHeadDown : 0) + (fm.headDown ?? 0);
    const tilt = (this.listening ? m.listening.tilt : 0) + (fm.tilt ?? 0);
    const wanderYaw = this.headYaw.step(dtMs, m.idle.head * still, m.idle.headEverySec);
    const wanderPitch = this.headPitch.step(dtMs, m.idle.head * 0.6 * still, m.idle.headEverySec);
    const goal: Turn = {
      yaw: wanderYaw,
      pitch: wanderPitch + down + nod - this.voice * m.speaking.headGain * 0.3,
      roll: tilt,
    };
    // her voice lifts and drops the head a little with its strength (a quick part, so it moves with the words)
    goal.pitch += awake ? this.voice * m.speaking.headGain * Math.sin(this.now / 180) * 0.5 : 0;
    this.head = { yaw: ease(this.head.yaw, goal.yaw, dtMs, 150), pitch: ease(this.head.pitch, goal.pitch, dtMs, this.nodMs >= 0 ? 40 : 150), roll: ease(this.head.roll, goal.roll, dtMs, 400) };
    // the eyes: small jumps; away while thinking, back when she speaks
    if (this.thinking && this.now - this.thinkingSince > 4000) this.stopThinking();
    const gx = this.gazeX.step(dtMs, this.lookingAway ? 0 : m.gaze.saccade, m.gaze.saccadeEverySec, 0);
    const gy = this.gazeY.step(dtMs, this.lookingAway ? 0 : m.gaze.saccade * 0.6, m.gaze.saccadeEverySec, 0);
    return {
      mouth: awake ? this.mouth : 0,
      expressions,
      eyesClosed: this.eyes(dtMs),
      gaze: { x: clamp(gx, -1, 1), y: clamp(gy, -1, 1) },
      head: this.head,
      body,
      breath,
      state: this.state,
      listening: this.listening,
      speaking: this.level > 0,
      thinking: this.thinking,
      visible: this.state !== 'away',
    };
  }

  private nod() {
    if (this.state === 'awake' || this.state === 'drowsy') this.nodMs = 0;
  }

  private startThinking() {
    this.thinking = true;
    this.thinkingSince = this.now;
    const g = this.cfg.motion.gaze;
    this.lookingAway = this.rnd() < g.lookAwayThinking;
    if (!this.lookingAway) return;
    // up and to a side, held while she thinks
    const side = this.rnd() < 0.5 ? -1 : 1;
    this.gazeX.set(side * g.away, 4000);
    this.gazeY.set(g.away * 0.6, 4000);
  }

  private stopThinking() {
    this.thinking = false;
    if (!this.lookingAway) return;
    this.lookingAway = false;
    // back to them
    this.gazeX.set(0, 800);
    this.gazeY.set(0, 800);
  }

  private gap(r: readonly [number, number]) {
    return (r[0] + (r[1] - r[0]) * this.rnd()) * 1000;
  }

  private current() {
    return this.look.t >= 0.5 ? this.look.to : this.look.from;
  }

  private blinkGap(): number {
    // drowsy: blinks come slower
    return this.gap(this.cfg.motion.blink.everySec) * (this.state === 'drowsy' ? 1.5 : 1);
  }

  /** How closed the eyes are now: shut asleep, half when drowsy, and a blink now and then. */
  private eyes(dtMs: number): number {
    if (this.state === 'asleep') return 1;
    const rest = this.state === 'drowsy' ? clamp(this.cfg.motion.drowsyLids) : 0;
    const b = this.cfg.motion.blink;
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
