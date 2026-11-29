/**
 * From the window's events to a pose, frame by frame, by the settings' `motion` (no model format here):
 * - the mouth follows speech.level (quick to open, slower to close);
 * - the head beats with her voice: each stressed word throws it a little, louder ones more, and talking a
 *   while livens her sway; at the end of a sentence a nod now and then;
 * - head and body move as springs, swinging past and settling, not sliding into place;
 * - the expression fades to the feeling's look, and a feeling changes the manner too (bouncier, turned away,
 *   head down);
 * - the eyes blink at random, rest half shut when drowsy, shut asleep; they jump a little now and then, look
 *   away while she thinks, and with the head when she glances aside (when nobody is talking);
 * - listening, the head tilts and nods now and then, and nods when they stop.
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

/** A damped spring towards a target: it overshoots and settles (damping below 1). */
export class Spring {
  x = 0;
  v = 0;
  step(target: number, dtMs: number, hz: number, damping: number): number {
    const w = 2 * Math.PI * hz;
    // small steps keep it stable when a frame is long
    for (let left = dtMs / 1000; left > 0; left -= 1 / 120) {
      const dt = Math.min(left, 1 / 120);
      this.v += (w * w * (target - this.x) - 2 * damping * w * this.v) * dt;
      this.x += this.v * dt;
    }
    return this.x;
  }
}

/**
 * Smooth irregular motion (fractal value noise): a few layers of smoothly joined random values, each faster
 * and smaller than the last, so it never repeats like a pendulum and has no sudden turns. About -1 to 1.
 */
export class Noise {
  private readonly layers: { points: number[]; at: number }[];
  constructor(
    private readonly rnd: () => number,
    layers = 3,
  ) {
    this.layers = Array.from({ length: layers }, () => ({ points: [rnd() * 2 - 1, rnd() * 2 - 1], at: rnd() }));
  }
  /** Moves on by dtMs, one turn of the slowest layer taking periodSec on average. */
  step(dtMs: number, periodSec: number): number {
    let sum = 0;
    let norm = 0;
    this.layers.forEach((l, i) => {
      // each layer 2.3 times quicker and half as large as the one before
      l.at += dtMs / 1000 / (periodSec / 2.3 ** i);
      while (l.at >= 1) {
        l.at -= 1;
        l.points = [l.points[1]!, this.rnd() * 2 - 1];
      }
      const t = l.at * l.at * l.at * (l.at * (l.at * 6 - 15) + 10); // smootherstep: no corners
      sum += (l.points[0]! + (l.points[1]! - l.points[0]!) * t) * 0.5 ** i;
      norm += 0.5 ** i;
    });
    return sum / norm;
  }
}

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
  /** How loud she has been lately (0 to 1). */
  private energy = 0;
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
  /** A nod going on: ms into it, or -1. */
  private nodMs = -1;
  private nextListenNod = 0;
  /** The throw of the last beats (degrees), dying away. */
  private beat: Turn = { yaw: 0, pitch: 0, roll: 0 };
  private lastBeat = -1e9;
  /** A glance aside: its yaw, until when; and when to think of the next one. */
  private glance = { yaw: 0, until: 0, next: 0 };
  /** The body's sway and lean, the head's own drift: each axis its own noise. */
  private readonly sway: { yaw: Noise; pitch: Noise; roll: Noise; lean: Noise };
  private readonly drift: { yaw: Noise; pitch: Noise; roll: Noise };
  private readonly armDrift: { left: Noise; right: Noise };
  /** The arms' swing from the last beats, dying away. */
  private armBeat = { left: 0, right: 0, shoulders: 0 };
  private lastArmBeat = -1e9;
  /** Arms and shoulders move as soft springs (no jumps: 2026-11-29, the owner: they jittered as she spoke). */
  private readonly armSpring = { left: new Spring(), right: new Spring(), shoulders: new Spring() };
  /** A glance's turn, eased in and out (not jumped), each at its own pace. */
  private glanceNow: Turn = { yaw: 0, pitch: 0, roll: 0 };
  private glanceTo: Turn = { yaw: 0, pitch: 0, roll: 0 };
  private glanceEase = 400;
  private readonly gazeX: Wander;
  private readonly gazeY: Wander;
  private readonly head = { yaw: new Spring(), pitch: new Spring(), roll: new Spring() };
  private readonly body = { yaw: new Spring(), pitch: new Spring(), roll: new Spring() };
  /** The whole avatar's last tilt and how fast it has been moving (degrees a second, eased), for the dip. */
  private wholeWas: number | null = null;
  private wholeSpeed = 0;
  /** Where she has moved her weight to (-1 to 1), moved there quickly and held; when she moves next. */
  private readonly stepSpring = new Spring();
  private stepTo = 0;
  private nextStep = 0;
  /** A lift with a stressed word, settling back. */
  private readonly hopSpring = new Spring();

  constructor(
    private readonly cfg: BodyConfig,
    private readonly rnd: () => number = Math.random,
  ) {
    const none = { name: cfg.neutral, weight: 1 };
    this.look = { from: none, to: none, t: 1 };
    this.nextBlinkMs = this.blinkGap();
    this.glance.next = this.gap(cfg.motion.glance.everySec);
    // weight moves slowly; the head drifts; the eyes jump (a saccade takes tens of ms)
    this.sway = { yaw: new Noise(rnd), pitch: new Noise(rnd), roll: new Noise(rnd), lean: new Noise(rnd, 2) };
    this.drift = { yaw: new Noise(rnd), pitch: new Noise(rnd), roll: new Noise(rnd) };
    this.armDrift = { left: new Noise(rnd, 2), right: new Noise(rnd, 2) };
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
        if (this.level > 0) this.glance.until = 0;
        // a stressed word: her voice rises clearly; it throws the head
        if (this.level > 0.02 && this.level > was * 1.3 + 0.01 && this.now - this.lastBeat >= m.beats.minGapMs) this.beatNow(this.level);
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
        this.glance.until = 0;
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

  /**
   * The window is gone (the core stopped): no more events will say she stopped talking, so she is at rest now,
   * mouth closed, not listening or thinking, her usual face. On coming back the window sends the state again.
   */
  offline(): void {
    this.level = 0;
    this.listening = false;
    if (this.thinking) this.stopThinking();
    this.glance.until = 0;
    this.apply({ name: 'body.feeling', data: { feeling: '' } });
  }

  /** The pose after dtMs more. */
  tick(dtMs: number): Pose {
    this.now += dtMs;
    const m = this.cfg.motion;
    const fm = m.byFeeling[this.feeling] ?? {};
    const awake = this.state === 'awake' || this.state === 'drowsy';
    // the mouth: quick to open, slower to close
    const target = clamp(this.level * m.mouth.gain);
    this.mouth = ease(this.mouth, target, dtMs, target > this.mouth ? m.mouth.attackMs : m.mouth.releaseMs);
    if (this.mouth < 0.005) this.mouth = 0;
    this.voice = ease(this.voice, this.level, dtMs, 120);
    this.energy = ease(this.energy, clamp(this.level * m.mouth.gain), dtMs, m.energy.seconds * 1000);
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
    // the body: an irregular sway (larger after talking a while, quicker when glad), her weight moved now and then
    const still = this.state === 'asleep' ? 0.3 : 1;
    const sway = m.idle.sway * (fm.sway ?? 1) * (1 + m.energy.sway * this.energy) * still;
    const swayDt = dtMs * (fm.tempo ?? 1) * (1 + 0.5 * this.energy);
    const leanSec = (m.idle.shiftEverySec[0] + m.idle.shiftEverySec[1]) / 2;
    const fill = (v: number) => (m.idle.fill > 1 ? Math.tanh(v * m.idle.fill) / Math.tanh(m.idle.fill) : v);
    // the head lingers facing you and far to a side, passing quickly between (an S-curve on how far it is out)
    const poles = (v: number) => {
      const p = m.idle.poles;
      if (p === 1) return v;
      const x = Math.min(1, Math.abs(v));
      return Math.sign(v) * (x ** p / (x ** p + (1 - x) ** p));
    };
    const ba = m.idle.bodyAxes;
    const bodyGoal: Turn = {
      yaw: sway * ba.yaw * fill(this.sway.yaw.step(swayDt, m.idle.swaySec * 1.3)) + (fm.turn ?? 0) * 0.3,
      pitch: sway * ba.pitch * fill(this.sway.pitch.step(swayDt, m.idle.swaySec * 0.9)),
      roll: sway * ba.roll * fill(this.sway.roll.step(swayDt, m.idle.swaySec)) + m.idle.shift * still * fill(this.sway.lean.step(dtMs, leanSec)),
    };
    // the head: wander, beats with her voice, a glance aside, a nod, listening tilt, a feeling, sleepiness
    if (this.listening && this.now >= this.nextListenNod) {
      if (this.rnd() < m.listening.nodChance) this.nod();
      this.nextListenNod = this.now + this.gap(m.listening.nodEverySec);
    }
    this.glanceStep(awake);
    const fade = Math.exp(-dtMs / Math.max(1, m.beats.decayMs));
    this.beat = { yaw: this.beat.yaw * fade, pitch: this.beat.pitch * fade, roll: this.beat.roll * fade };
    let nod = 0;
    if (this.nodMs >= 0) {
      this.nodMs += dtMs;
      nod = this.nodMs < m.nod.ms ? m.nod.deg * Math.sin((Math.PI * this.nodMs) / m.nod.ms) : 0;
      if (this.nodMs >= m.nod.ms) this.nodMs = -1;
    }
    const down = (this.state === 'asleep' ? m.asleepHeadDown : this.state === 'drowsy' ? m.drowsyHeadDown : 0) + (fm.headDown ?? 0);
    const tilt = (this.listening ? m.listening.tilt : 0) + (fm.tilt ?? 0);
    // the head's own drift: every axis, irregular, more when lively
    const headSec = (m.idle.headEverySec[0] + m.idle.headEverySec[1]) / 2;
    const headAmp = m.idle.head * still * (1 + 0.6 * this.energy);
    const ha = m.idle.headAxes;
    const drift: Turn = {
      yaw: headAmp * ha.yaw * poles(fill(this.drift.yaw.step(swayDt, headSec))),
      pitch: headAmp * ha.pitch * poles(fill(this.drift.pitch.step(swayDt, headSec * 1.2))),
      roll: headAmp * ha.roll * poles(fill(this.drift.roll.step(swayDt, headSec * 1.4))),
    };
    // arms and shoulders: their own drift, the swing of the beats, the shoulders with each breath
    const armFade = Math.exp(-dtMs / Math.max(1, m.arms.decayMs));
    this.armBeat = { left: this.armBeat.left * armFade, right: this.armBeat.right * armFade, shoulders: this.armBeat.shoulders * armFade };
    const armSide = (n: Noise, b: number) => clamp(m.arms.drift * still * fill(n.step(swayDt, m.arms.everySec)) + b, -1, 1);
    const as = m.arms.spring;
    const arms = {
      left: clamp(this.armSpring.left.step(armSide(this.armDrift.left, this.armBeat.left), dtMs, as.hz, as.damping), -1, 1),
      right: clamp(this.armSpring.right.step(armSide(this.armDrift.right, this.armBeat.right), dtMs, as.hz, as.damping), -1, 1),
    };
    const shoulderGoal = m.shoulders.breath * (this.state === 'asleep' ? 0.5 : 1) * Math.max(0, breath - 0.5) * 2 + this.armBeat.shoulders;
    const shoulders = clamp(this.armSpring.shoulders.step(shoulderGoal, dtMs, as.hz, as.damping));
    // a glance eased in and out over a few hundred ms
    const gTo = this.now < this.glance.until ? this.glanceTo : { yaw: 0, pitch: 0, roll: 0 };
    const g = (k: keyof Turn) => ease(this.glanceNow[k], gTo[k], dtMs, this.glanceEase);
    this.glanceNow = { yaw: g('yaw'), pitch: g('pitch'), roll: g('roll') };
    const headGoal: Turn = {
      yaw: drift.yaw + this.beat.yaw + this.glanceNow.yaw + (fm.turn ?? 0),
      // her voice lifts the head a little as she speaks (speaking up, not down)
      pitch: drift.pitch + down + nod + this.beat.pitch + this.glanceNow.pitch - this.voice * m.speaking.headGain * 0.3,
      roll: drift.roll + tilt + this.beat.roll + this.glanceNow.roll,
    };
    const hs = m.spring.head;
    const bs = m.spring.body;
    const head: Turn = {
      yaw: this.head.yaw.step(headGoal.yaw, dtMs, hs.hz, hs.damping),
      pitch: this.head.pitch.step(headGoal.pitch, dtMs, hs.hz, hs.damping),
      roll: this.head.roll.step(headGoal.roll, dtMs, hs.hz, hs.damping),
    };
    const body: Turn = {
      yaw: this.body.yaw.step(bodyGoal.yaw, dtMs, bs.hz, bs.damping),
      pitch: this.body.pitch.step(bodyGoal.pitch, dtMs, bs.hz, bs.damping),
      roll: this.body.roll.step(bodyGoal.roll, dtMs, bs.hz, bs.damping),
    };
    // the eyes: small jumps; away while thinking (back when she speaks); with the head when she glances aside
    if (this.thinking && this.now - this.thinkingSince > 4000) this.stopThinking();
    const gx = this.gazeX.step(dtMs, this.lookingAway ? 0 : m.gaze.saccade, m.gaze.saccadeEverySec, 0);
    const gy = this.gazeY.step(dtMs, this.lookingAway ? 0 : m.gaze.saccade * 0.6, m.gaze.saccadeEverySec, 0);
    const glanceEyes = clamp(this.glanceNow.yaw / 40, -0.5, 0.5);
    // eye contact: the eyes turn back against the head's drift (not while glancing aside or thinking)
    const keep = this.lookingAway ? 0 : m.gaze.contact * (1 - clamp(Math.abs(this.glanceNow.yaw) / 10));
    const back = { x: (-head.yaw / m.gaze.contactDeg) * keep, y: (head.pitch / m.gaze.contactDeg) * keep };
    // the whole avatar with her body (larger after talking a while), lifted a little with her voice
    const wm = m.whole;
    const boost = 1 + wm.speaking * this.energy;
    // steps: quickly to a new place now and then (sooner after talking a while), held there
    if (wm.step.roll || wm.step.x) {
      if (this.now >= this.nextStep) {
        if (this.nextStep > 0 && awake) {
          // a real move each time: at least a third of the way across
          let to = this.rnd() * 2 - 1;
          if (Math.abs(to - this.stepTo) < 0.66) to = this.stepTo + (to >= this.stepTo ? 0.66 : -0.66);
          this.stepTo = clamp(to, -1, 1);
        }
        this.nextStep = this.now + this.gap(wm.step.everySec) / boost;
      }
    }
    const ss = wm.step.spring;
    const stepped = this.stepSpring.step(awake ? this.stepTo : 0, dtMs, ss.hz, ss.damping);
    const hs2 = wm.hopSpring;
    const hop = this.hopSpring.step(0, dtMs, hs2.hz, hs2.damping);
    const roll = (wm.roll * body.roll + wm.step.roll * stepped) * boost;
    // moving across, she sinks a little on the way and comes up at the end (weight moved, not slid)
    if (dtMs > 0) {
      const speed = this.wholeWas === null ? 0 : Math.abs(roll - this.wholeWas) / (dtMs / 1000);
      this.wholeSpeed = ease(this.wholeSpeed, speed, dtMs, 150);
      this.wholeWas = roll;
    }
    const whole = { x: (wm.x * body.yaw + wm.step.x * stepped) * boost, y: wm.y * body.pitch * boost - wm.bob * this.voice + wm.dip * this.wholeSpeed + wm.sag * roll * roll + hop, roll, pivot: wm.pivot };
    return {
      mouth: awake ? this.mouth : 0,
      expressions,
      eyesClosed: this.eyes(dtMs),
      gaze: { x: clamp(gx + glanceEyes + back.x, -1, 1), y: clamp(gy + back.y, -1, 1) },
      head,
      body,
      whole,
      arms: awake ? arms : { left: 0, right: 0 },
      shoulders,
      breath,
      state: this.state,
      listening: this.listening,
      speaking: this.level > 0,
      thinking: this.thinking,
      visible: this.state !== 'away',
    };
  }

  /** A stressed word: the head thrown a little, more the louder (and the livelier her feeling). */
  private beatNow(level: number) {
    const b = this.cfg.motion.beats;
    // not every stressed word alike: some small, some big
    const k = clamp(level * this.cfg.motion.mouth.gain) * (this.cfg.motion.byFeeling[this.feeling]?.lively ?? 1) * (0.4 + 0.8 * this.rnd());
    this.lastBeat = this.now;
    // the whole of her lifts a little with the word (a push up that settles back)
    const wh = this.cfg.motion.whole;
    if (wh.hop) this.hopSpring.v -= 2 * 2 * Math.PI * wh.hopSpring.hz * wh.hop * k;
    this.beat = {
      yaw: this.beat.yaw + (this.rnd() * 2 - 1) * b.yaw * k,
      // mostly down, as people stress a word
      pitch: this.beat.pitch + (0.3 + 0.7 * this.rnd()) * b.pitch * k,
      roll: this.beat.roll + (this.rnd() * 2 - 1) * b.roll * k,
    };
    // the arms swing with some of the stronger words only (not every syllable), now one, now the other, now
    // both; the shoulders lift a little
    const am = this.cfg.motion.arms;
    if (this.now - this.lastArmBeat < am.minGapMs || this.rnd() >= am.chance) return;
    this.lastArmBeat = this.now;
    const a = am.beat * k;
    const which = this.rnd();
    this.armBeat = {
      left: clamp(this.armBeat.left + (which < 0.66 ? a * (0.5 + 0.5 * this.rnd()) : 0), -1, 1),
      right: clamp(this.armBeat.right + (which > 0.33 ? a * (0.5 + 0.5 * this.rnd()) : 0), -1, 1),
      shoulders: clamp(this.armBeat.shoulders + this.cfg.motion.shoulders.beat * k * 0.5),
    };
  }

  /** When nobody is talking: now and then a glance aside, held a while. */
  private glanceStep(awake: boolean) {
    const g = this.cfg.motion.glance;
    if (this.now < this.glance.next) return;
    this.glance.next = this.now + this.gap(g.everySec);
    if (!awake || this.listening || this.level > 0 || this.thinking || this.rnd() >= g.chance) return;
    const side = this.rnd() < 0.5 ? -1 : 1;
    const yaw = side * (g.yaw[0] + (g.yaw[1] - g.yaw[0]) * this.rnd());
    this.glance.yaw = yaw;
    // not only sideways: a little up or down, and the head follows with a tilt
    this.glanceTo = { yaw, pitch: (this.rnd() * 2 - 1) * Math.abs(yaw) * 0.35, roll: -yaw * (0.1 + 0.25 * this.rnd()) };
    this.glanceEase = 250 + 400 * this.rnd();
    this.glance.until = this.now + this.gap(g.holdSec);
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
