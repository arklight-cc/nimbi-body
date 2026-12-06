/**
 * From the window's events to a pose, frame by frame, by the settings' `motion` (no model format here).
 *
 * How she moves was measured (2026-11-29) from a stream of an AI VTuber the owner chose, every 0.1 s over ten
 * minutes on the stream's fixed frame: her head goes over to one side of her chest and the other, back and forth
 * (her shoulders stay nearly level), each swing its own size and length, at a nearly even speed, now and then a
 * moment's pause; her head tilts,
 * turns and nods on top of it in the same way, each on its own; the whole avatar bobs up and down and drifts a
 * little across. Talking or quiet, nearly the same. Each axis is a Swing (src/swing.ts) with the measured
 * numbers in `motion.swing`.
 *
 * On top of that, things with reasons:
 * - the mouth follows speech.level (quick to open, slower to close);
 * - the expression fades to the feeling's look, and a feeling changes the manner (wider or smaller swings,
 *   quicker or slower, turned away, head down or tilted);
 * - the eyes blink at random, rest half shut when drowsy, shut asleep; they jump a little now and then, stay on
 *   you against the head's turn, and look away while she thinks;
 * - listening, the head tilts and nods now and then, and nods when they stop;
 * - the arms swing with some stronger words; the shoulders rise with each breath;
 * - drowsy and asleep, the head drops and the swings get small and slow.
 */
import type { BodyState } from '@arklight/nimbi-kernel';
import { SWING_AXES, type BodyConfig } from './config.ts';
import type { Pose, Turn } from './engine.ts';
import { Swing, accentOf } from './swing.ts';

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
 * and smaller than the last. About -1 to 1. (The arms' own drift.)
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

/**
 * A value that drifts to a new random target every [min, max] seconds, smoothly. With `glide` ({ baseMs,
 * perUnitMs }), each move is an S curve (smoothstep) that takes baseMs plus perUnitMs per unit it goes, so a
 * long move takes longer and none snaps in a frame or two (an eased jump of 0.6 in 30 ms read as a jerk).
 */
class Wander {
  value = 0;
  private target = 0;
  private left = 0;
  private from = 0;
  private t = 1;
  private dur = 1;
  constructor(
    private readonly rnd: () => number,
    private readonly smoothMs: number,
    private readonly glide?: { baseMs: number; perUnitMs: number },
  ) {}
  private aim(target: number): void {
    this.target = target;
    if (!this.glide) return;
    this.from = this.value;
    this.t = 0;
    this.dur = this.glide.baseMs + this.glide.perUnitMs * Math.abs(target - this.value);
  }
  /** `bias` 1: the new target anywhere in ±amp evenly; more: nearer the middle more often (r^bias of the way). */
  step(dtMs: number, amp: number, everySec: readonly [number, number], centre = 0, bias = 1): number {
    this.left -= dtMs;
    if (this.left <= 0) {
      const r = this.rnd() * 2 - 1;
      this.aim(centre + Math.sign(r) * Math.abs(r) ** bias * amp);
      this.left = (everySec[0] + (everySec[1] - everySec[0]) * this.rnd()) * 1000;
    }
    if (this.glide) {
      this.t = Math.min(1, this.t + dtMs / this.dur);
      const s = this.t * this.t * (3 - 2 * this.t);
      this.value = this.from + (this.target - this.from) * s;
    } else this.value = ease(this.value, this.target, dtMs, this.smoothMs);
    return this.value;
  }
  /** Picks its own next target at the next step (after set held it). */
  release(): void {
    this.left = 0;
  }
  /** Goes to a target now (and holds it until the next turn). */
  set(target: number, holdMs: number): void {
    this.aim(target);
    this.left = holdMs;
  }
}

const AXES = SWING_AXES;

export class Signals {
  private level = 0;
  private mouth = 0;
  private state: BodyState = 'awake';
  private feeling = '';
  private listening = false;
  private thinking = false;
  private thinkingSince = 0;
  private lookingAway = false;
  /** Glances (gaze.quietGlance, talkGlance): ms until the next joint jump, and which drive the eyes now. */
  private glanceLeft = 0;
  private glancing: '' | 'quiet' | 'talk' = '';
  /** How much the eyes keep on you now (gaze.contact speaking, quietContact not), eased between them. */
  private contactNow = -1;
  private now = 0;
  /** The expression shown and the one before it, with how far the change is (0 to 1). */
  private look: { from: { name: string; weight: number }; to: { name: string; weight: number }; t: number };
  private nextBlinkMs: number;
  private blinkMs = -1;
  private breathT = 0;
  /** A nod going on: ms into it, or -1. */
  private nodMs = -1;
  private nextListenNod = 0;
  /** A quick turn aside: to which side (-1, 1), how far, the part ('' none, out, hold, back) and ms into it. */
  private snap = { side: 0, deg: 0, part: '' as '' | 'out' | 'hold' | 'back', ms: 0, holdMs: 0, next: -1 };
  /** The six measured axes. */
  private readonly swings: Record<(typeof AXES)[number], Swing>;
  /** How large and how slow the swings are now, eased (quiet, asleep, a feeling come and go gently). */
  private size = 1;
  private slow = 1;
  /** Each axis's own size against `size` (quiet.byAxis), eased the same way. */
  private axisSize: Record<(typeof AXES)[number], number> = { lean: 1, neck: 1, turn: 1, nod: 1, bob: 1, sway: 1 };
  /** Things that come and go eased, not jumped: the listening tilt, the feeling's head, sleepiness. */
  private held: Turn = { yaw: 0, pitch: 0, roll: 0 };
  private readonly armDrift: { left: Noise; right: Noise };
  /** The arms' swing from the last stronger words, dying away. */
  private armBeat = { left: 0, right: 0, shoulders: 0 };
  private lastArmBeat = -1e9;
  /** Arms and shoulders move as soft springs (no jumps: 2026-11-29, the owner: they jittered as she spoke). */
  private readonly armSpring = { left: new Spring(), right: new Spring(), shoulders: new Spring() };
  private readonly gazeX: Wander;
  private readonly gazeY: Wander;
  /** The body follows the head a moment later (its tilt and a little of its turn). */
  private readonly bodyFollow = { roll: new Spring(), yaw: new Spring(), whole: new Spring(), pitch: new Spring() };
  /** The head's nodding, all of it together, smoothed a little (a nod on a word on top of a swing: no flicker). */
  private readonly pitchSmooth = new Spring();
  /** Her weight shifting slowly under the swings. */
  private readonly drift: Noise;
  /** The turn swing's recent values (ms of her clock, degrees), for the turn shown nodLeadSec after the nod's. */
  private turnPast: [number, number][] = [];
  /** A small nod with a stressed word: ms into it, or -1; and when the last came. */
  private accentMs = -1;
  private lastAccent = -1e9;
  private lastBlink = -1e9;
  /** When her voice was last on (ms of her clock). */
  private lastVoice = -1e9;

  /** The turn swing as it was agoMs before now (now's value v kept for later; at once while there is no past). */
  private turnAgo(v: number, agoMs: number): number {
    const p = this.turnPast;
    p.push([this.now, v]);
    const when = this.now - agoMs;
    while (p.length > 2 && p[1]![0] <= when) p.shift();
    const [t0, v0] = p[0]!;
    if (when <= t0 || p.length < 2) return v0;
    const [t1, v1] = p[1]!;
    return v0 + ((v1 - v0) * (when - t0)) / Math.max(1e-9, t1 - t0);
  }

  /** v a moment later (sec; 0.02 or less: at once), the way motion.swing.curves.follow says. */
  private lagged(sp: Spring, v: number, dtMs: number, sec: number): number {
    if (sec <= 0.02) return v;
    if (this.cfg.motion.swing.curves.follow === 'exp') {
      sp.x += (v - sp.x) * (1 - Math.exp(-dtMs / 1000 / sec));
      return sp.x;
    }
    return sp.step(v, dtMs, 1 / (2 * Math.PI * sec), 1);
  }

  constructor(
    private readonly cfg: BodyConfig,
    private readonly rnd: () => number = Math.random,
  ) {
    const none = { name: cfg.neutral, weight: 1 };
    this.look = { from: none, to: none, t: 1 };
    this.nextBlinkMs = this.blinkGap();
    this.swings = { lean: new Swing(rnd), neck: new Swing(rnd), turn: new Swing(rnd), nod: new Swing(rnd), bob: new Swing(rnd), sway: new Swing(rnd) };
    this.armDrift = { left: new Noise(rnd, 2), right: new Noise(rnd, 2) };
    this.drift = new Noise(rnd, 3);
    // the eyes move quickly but smoothly: 70 ms, and 150 ms more per unit of the way (a jump of 0.6 in ~160 ms)
    const glide = { baseMs: 70, perUnitMs: 150 };
    this.gazeX = new Wander(rnd, 30, glide);
    this.gazeY = new Wander(rnd, 30, glide);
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
        if (this.level > 0) this.lastVoice = this.now;
        if (this.level > 0 && this.thinking) this.stopThinking();
        // a stronger word: her voice rises clearly; the arms may swing with it
        if (this.level > 0.02 && this.level > was * 1.3 + 0.01) {
          this.armBeatNow(this.level);
          this.accentNow();
        }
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

  /**
   * The window is gone (the core stopped): no more events will say she stopped talking, so she is at rest now,
   * mouth closed, not listening or thinking, her usual face. On coming back the window sends the state again.
   */
  offline(): void {
    this.level = 0;
    this.listening = false;
    if (this.thinking) this.stopThinking();
    this.apply({ name: 'body.feeling', data: { feeling: '' } });
  }

  /** The pose after dtMs more. */
  tick(dtMs: number): Pose {
    this.now += dtMs;
    const m = this.cfg.motion;
    const sw = m.swing;
    const fm = m.byFeeling[this.feeling] ?? {};
    const awake = this.state === 'awake' || this.state === 'drowsy';
    const asleep = this.state === 'asleep';
    // the mouth: quick to open, slower to close
    const target = clamp(this.level * m.mouth.gain);
    this.mouth = ease(this.mouth, target, dtMs, target > this.mouth ? m.mouth.attackMs : m.mouth.releaseMs);
    if (this.mouth < 0.005) this.mouth = 0;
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
    const perMin = asleep ? m.breath.asleepPerMinute : m.breath.perMinute;
    this.breathT = (this.breathT + (dtMs / 60_000) * perMin) % 1;
    const breath = (1 - Math.cos(this.breathT * 2 * Math.PI)) / 2;
    // the swings: smaller when she is not speaking, small and slow asleep, a feeling's manner on top
    // speaking until a moment after her voice stops (not between words)
    const speaking = this.level > 0 || this.now - this.lastVoice < m.quietAfterMs;
    const mode = asleep ? sw.asleep : speaking ? { size: 1, slow: 1 } : sw.quiet;
    this.size = ease(this.size, mode.size * (fm.sway ?? 1), dtMs, 600);
    this.slow = ease(this.slow, mode.slow / (fm.tempo ?? 1), dtMs, 600);
    // quiet, an axis may have its own size (her head tilting more while she moves less otherwise)
    const byAxis = mode === sw.quiet ? sw.quiet.byAxis : undefined;
    for (const k of AXES) this.axisSize[k] = ease(this.axisSize[k], byAxis?.[k] !== undefined && mode.size > 0 ? byAxis[k]! / mode.size : 1, dtMs, 600);
    const at = Object.fromEntries(AXES.map((k) => [k, this.swings[k].step(dtMs, sw[k], this.size * this.axisSize[k], this.slow, sw.cornerSec, sw.ease, sw.overshoot, sw.settleSec, sw.curves)])) as Record<(typeof AXES)[number], number>;
    // her weight shifts slowly under the swings (irregular, over tens of seconds)
    if (sw.curves.drift === 'noise') at.lean += sw.drift.deg * this.size * this.drift.step(dtMs, sw.drift.sec);
    // a big turn of the head: she may blink with it
    const tw = this.swings.turn;
    if (tw.began) {
      tw.began = false;
      if (tw.span >= m.blink.turnDeg && this.rnd() < m.blink.withTurn) this.blinkNow();
    }
    // listening: nods now and then
    if (this.listening && this.now >= this.nextListenNod) {
      if (this.rnd() < m.listening.nodChance) this.nod();
      this.nextListenNod = this.now + this.gap(m.listening.nodEverySec);
    }
    let nod = 0;
    // a small nod down with a stressed word
    if (this.accentMs >= 0) {
      this.accentMs += dtMs;
      const ac = m.accent;
      // (the named ones reckoned as they always were, to the last digit)
      const ph = Math.sin((Math.PI * this.accentMs) / ac.ms);
      const shape = sw.curves.accent === 'sin2' ? ph * ph : sw.curves.accent === 'sin' ? ph : accentOf(sw.curves.accent)(this.accentMs / ac.ms);
      nod += this.accentMs < ac.ms ? ac.nodDeg * shape : 0;
      if (this.accentMs >= ac.ms) this.accentMs = -1;
    }
    if (this.nodMs >= 0) {
      this.nodMs += dtMs;
      nod += this.nodMs < m.nod.ms ? m.nod.deg * Math.sin((Math.PI * this.nodMs) / m.nod.ms) : 0;
      if (this.nodMs >= m.nod.ms) this.nodMs = -1;
    }
    // what comes and goes with a reason, eased in and out: the listening tilt, the feeling's head, sleepiness
    // the head lower asleep, drowsy, with some feelings, and a little whenever she is not speaking
    const down = (asleep ? m.asleepHeadDown : this.state === 'drowsy' ? m.drowsyHeadDown : 0) + (awake && !speaking ? m.quietHeadDown : 0) + (fm.headDown ?? 0);
    const tilt = (this.listening ? m.listening.tilt : 0) + (fm.tilt ?? 0);
    this.held = { yaw: ease(this.held.yaw, fm.turn ?? 0, dtMs, 400), pitch: ease(this.held.pitch, down, dtMs, 400), roll: ease(this.held.roll, tilt, dtMs, 400) };
    // a quick turn aside, held, and back (snap): S curves out and back, whose speed and push both start and end
    // at 0 (smootherstep: with smoothstep the push came all at once and stopped all at once, a clunk; the owner)
    const sn = m.snap;
    const st = this.snap;
    // (no random draw while it is off, so settings without it move exactly as before)
    if (st.next < 0 && sn.deg[1] > 0) st.next = this.now + this.gap(sn.everySec);
    const can = awake && !this.thinking && sn.deg[1] > 0;
    if (st.part === '' && can && st.next >= 0 && this.now >= st.next) {
      st.side = this.rnd() < 0.5 ? -1 : 1;
      st.deg = sn.deg[0] + (sn.deg[1] - sn.deg[0]) * this.rnd();
      st.part = 'out';
      st.ms = 0;
      st.holdMs = this.gap(sn.holdSec);
      if (st.deg >= m.blink.turnDeg && this.rnd() < m.blink.withTurn) this.blinkNow();
    } else if (st.part !== '') {
      st.ms += dtMs;
      if (!can && st.part !== 'back') {
        // she falls asleep or starts thinking: back from where the head is now
        st.ms = st.part === 'out' ? (1 - Math.min(1, st.ms / (sn.turnSec * 1000))) * sn.turnSec * 1000 : 0;
        st.part = 'back';
      } else if (st.part === 'out' && st.ms >= sn.turnSec * 1000) [st.part, st.ms] = ['hold', 0];
      else if (st.part === 'hold' && st.ms >= st.holdMs) [st.part, st.ms] = ['back', 0];
      else if (st.part === 'back' && st.ms >= sn.turnSec * 1000) {
        st.part = '';
        st.next = this.now + this.gap(sn.everySec);
      }
    }
    const sx = Math.min(1, st.ms / (sn.turnSec * 1000));
    const s5 = sx * sx * sx * (sx * (6 * sx - 15) + 10);
    const snapOut = st.part === 'out' ? s5 : st.part === 'hold' ? 1 : st.part === 'back' ? 1 - s5 : 0;
    const snapYaw = st.side * st.deg * snapOut;
    at.turn *= 1 - sn.calm * snapOut;
    // the head as one motion (withTurn): the nod goes with the turn as it is now, the turn is shown nodLeadSec
    // later (so the nod leads), and the tilt goes with the turn shown
    const wt = sw.withTurn;
    let turnNod = 0;
    let turnTilt = 0;
    if (wt) {
      turnNod = wt.nod * at.turn;
      at.turn = this.turnAgo(at.turn, wt.nodLeadSec * 1000);
      turnTilt = wt.tilt * at.turn;
    }
    const head: Turn = {
      yaw: at.turn + sw.turnWithLean * at.lean + this.held.yaw + snapYaw,
      pitch: this.lagged(this.pitchSmooth, at.nod + turnNod + this.held.pitch + nod, dtMs, sw.pitchSmoothSec),
      // the neck bends with the body (the head tilts with the lean), and a little on its own
      roll: sw.tiltWithLean * at.lean + at.neck + turnTilt + this.held.roll,
    };
    // the upper body: bent with the lean (as much as leanTo.body says) and turned a little with the head, a
    // moment after the head (head and body at once looks robotic: motion tips for 2D avatars); away a little with a feeling
    const lagged = (sp: Spring, v: number, sec: number) => this.lagged(sp, v, dtMs, sec);
    const follow = (sp: Spring, v: number) => lagged(sp, v, sw.follow.sec);
    const bent = follow(this.bodyFollow.roll, at.lean);
    // the whole of her follows the upper body a moment later again
    const all = lagged(this.bodyFollow.whole, bent, sw.follow.wholeSec);
    const body: Turn = {
      // (a quick turn aside too, as the head's other turns)
      yaw: follow(this.bodyFollow.yaw, (at.turn + sw.turnWithLean * at.lean + snapYaw) * sw.follow.yaw) + this.held.yaw * 0.2,
      // forward and back with the head's nods (not with her head held low), a moment after it
      pitch: sw.follow.pitch ? follow(this.bodyFollow.pitch, (at.nod + nod) * sw.follow.pitch) : 0,
      roll: bent * sw.leanTo.body,
    };
    const wm = m.whole;
    // the whole avatar slides a little with the lean (the same way, with the body), not on its own
    const whole = { x: (at.sway + sw.slideWithLean * bent) * wm.headWidth, y: at.bob * wm.headWidth, roll: all * sw.leanTo.whole, pivot: wm.pivot };
    // arms and shoulders: their own drift, the swing with stronger words, the shoulders with each breath
    const armFade = Math.exp(-dtMs / Math.max(1, m.arms.decayMs));
    this.armBeat = { left: this.armBeat.left * armFade, right: this.armBeat.right * armFade, shoulders: this.armBeat.shoulders * armFade };
    const still = asleep ? 0.3 : 1;
    const armSide = (n: Noise, b: number) => clamp(m.arms.drift * still * n.step(dtMs, m.arms.everySec) + b, -1, 1);
    const as = m.arms.spring;
    const arms = {
      left: clamp(this.armSpring.left.step(armSide(this.armDrift.left, this.armBeat.left), dtMs, as.hz, as.damping), -1, 1),
      right: clamp(this.armSpring.right.step(armSide(this.armDrift.right, this.armBeat.right), dtMs, as.hz, as.damping), -1, 1),
    };
    const shoulderGoal = m.shoulders.breath * (asleep ? 0.5 : 1) * Math.max(0, breath - 0.5) * 2 + this.armBeat.shoulders;
    const shoulders = clamp(this.armSpring.shoulders.step(shoulderGoal, dtMs, as.hz, as.damping));
    // the eyes: small jumps; away while thinking (back when she speaks)
    if (this.thinking && this.now - this.thinkingSince > 4000) this.stopThinking();
    // the jumps: bigger while she is not speaking if quietSaccade says so
    const saccade = speaking ? m.gaze.saccade : (m.gaze.quietSaccade ?? m.gaze.saccade);
    const bias = m.gaze.centreBias ?? 1;
    // glances: one jump moves both ways at once; mostly back to you, now and then away
    const qg = speaking ? m.gaze.talkGlance : m.gaze.quietGlance;
    if (qg && !this.lookingAway) {
      const mode = speaking ? 'talk' : 'quiet';
      // from quiet to talking or back: the other's hold (wider or narrower) ends now
      if (this.glancing && this.glancing !== mode) this.glanceLeft = 0;
      this.glancing = mode;
      this.glanceLeft -= dtMs;
      if (this.glanceLeft <= 0) {
        let tx = 0;
        let ty = 0;
        if (this.rnd() < qg.centre) this.glanceLeft = this.gap(qg.centreSec ?? m.gaze.saccadeEverySec);
        else {
          const out = (from?: number) => {
            const r = this.rnd() * 2 - 1;
            return Math.sign(r) * (from === undefined ? Math.abs(r) ** bias : from + (1 - from) * Math.abs(r));
          };
          // across evenly from awayFrom; up and down kept near the middle as centreBias says (her eyes up long
          // looked wrong to the owner)
          tx = out(qg.awayFrom) * saccade;
          if (this.rnd() < qg.upDown) ty = out() * saccade * 0.6;
          this.glanceLeft = this.gap(qg.awaySec);
        }
        // held until this timer says (the eyes' own timers do not move them meanwhile)
        this.gazeX.set(tx, 1e12);
        this.gazeY.set(ty, 1e12);
      }
    } else if (this.glancing && !this.lookingAway) {
      // no glances now: the eyes' own jumps again
      this.glancing = '';
      this.gazeX.release();
      this.gazeY.release();
    }
    const gx = this.gazeX.step(dtMs, this.lookingAway ? 0 : saccade, m.gaze.saccadeEverySec, 0, bias);
    const gy = this.gazeY.step(dtMs, this.lookingAway ? 0 : saccade * 0.6, m.gaze.saccadeEverySec, 0, bias);
    // eye contact: the eyes turn back against the head's turn (not while thinking); freer while she is not
    // speaking if quietContact says so, eased so the eyes do not jump as she starts or stops
    const contact = speaking ? m.gaze.contact : (m.gaze.quietContact ?? m.gaze.contact);
    this.contactNow = this.contactNow < 0 ? contact : ease(this.contactNow, contact, dtMs, 800);
    const keep = this.lookingAway ? 0 : this.contactNow;
    // a quick turn aside takes the eyes with it, all but snap.contact of it
    const back = { x: (-(head.yaw - snapYaw) / m.gaze.contactDeg) * keep - (snapYaw / m.gaze.contactDeg) * (this.lookingAway ? 0 : sn.contact), y: (head.pitch / m.gaze.contactDeg) * keep };
    return {
      mouth: awake ? this.mouth : 0,
      expressions,
      eyesClosed: this.eyes(dtMs),
      gaze: { x: clamp(gx + back.x, -1, 1), y: clamp(gy + back.y, -1, 1) },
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

  /** A stronger word: the arms swing with some of them only (not every syllable), now one, now the other, now both. */
  private armBeatNow(level: number) {
    const am = this.cfg.motion.arms;
    if (this.now - this.lastArmBeat < am.minGapMs || this.rnd() >= am.chance) return;
    this.lastArmBeat = this.now;
    const k = clamp(level * this.cfg.motion.mouth.gain) * (this.cfg.motion.byFeeling[this.feeling]?.lively ?? 1) * (0.4 + 0.8 * this.rnd());
    const a = am.beat * k;
    const which = this.rnd();
    this.armBeat = {
      left: clamp(this.armBeat.left + (which < 0.66 ? a * (0.5 + 0.5 * this.rnd()) : 0), -1, 1),
      right: clamp(this.armBeat.right + (which > 0.33 ? a * (0.5 + 0.5 * this.rnd()) : 0), -1, 1),
      shoulders: clamp(this.armBeat.shoulders + this.cfg.motion.shoulders.beat * k * 0.5),
    };
  }

  /** A stressed word: with a chance, a small nod down, and if she was staying at the end of a lean she sets off. */
  private accentNow() {
    const ac = this.cfg.motion.accent;
    if (this.state !== 'awake' || this.now - this.lastAccent < ac.minGapMs || this.rnd() >= ac.chance) return;
    this.lastAccent = this.now;
    this.accentMs = 0;
    this.swings.lean.goNow();
  }

  /** A blink now (not twice within a second). */
  private blinkNow() {
    if (this.state === 'asleep' || this.blinkMs >= 0 || this.now - this.lastBlink < 1000) return;
    this.nextBlinkMs = 0;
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
    if (this.rnd() < this.cfg.motion.blink.withTurn) this.blinkNow();
    // up and to a side, held while she thinks
    const side = this.rnd() < 0.5 ? -1 : 1;
    this.gazeX.set(side * g.away, 4000);
    this.gazeY.set(g.away * 0.6, 4000);
  }

  private stopThinking() {
    this.thinking = false;
    if (!this.lookingAway) return;
    this.lookingAway = false;
    if (this.rnd() < this.cfg.motion.blink.withTurn) this.blinkNow();
    // back to them
    this.gazeX.set(0, 800);
    this.gazeY.set(0, 800);
    // glances take over from there after the same moment, quiet or talking
    this.glanceLeft = 800;
    this.glancing = '';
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
      this.lastBlink = this.now;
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
