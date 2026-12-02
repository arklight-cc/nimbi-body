/**
 * One axis of her movement as it was measured (2026-11-29, from a stream of an AI VTuber the owner chose,
 * every 0.1 s over ten minutes, on the stream's fixed frame): it swings back and forth across a middle that
 * itself drifts, each swing a different size and a different length, at a nearly even speed with soft turns,
 * slowing into the end of a swing and staying a moment (longer after a big one) before going back. Big swings take a little longer, but not in proportion, so some are quick and some slow:
 * that is what makes it irregular rather than a pendulum.
 */

import { formula, type Formula } from './expr.ts';

/** How one axis swings (degrees, or head widths for moving across and up and down). */
export type SwingSettings = {
  /** How far the swing goes past the middle (median; each swing x e^(spread x a normal draw)). */
  reach: number;
  reachSpread: number;
  /** How long a swing takes (seconds, median; spread as for reach). */
  sec: number;
  secSpread: number;
  /** How much a farther swing takes longer (0: not at all, 1: wholly). */
  link: number;
  /** The middle drifts: how far (standard deviation), and how much of it each swing keeps (0 to 1). */
  centre: number;
  centreKeep: number;
  /** A short pause at the end of a swing (seconds on average, some none, some longer: exponential). */
  pause: number;
};

/**
 * The formulas, by name: the body settings name which one each part uses (`motion.swing.curves`), so a saved
 * setting keeps moving the same way when new ones are added. A name, once given, never changes its formula.
 */
export const SHAPES = {
  /** eased in and out with no jolt at either end (minimum jerk, x^3 (6x^2 - 15x + 10)) */
  minjerk: (x: number) => x * x * x * (x * (x * 6 - 15) + 10),
  /** eased in and out along half a cosine */
  sine: (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * x),
  /** an even speed */
  linear: (x: number) => x,
} as const;
export type Shape = keyof typeof SHAPES;

/** A shape by its name, or a formula of x written out (expr.ts). */
export const shapeOf = (s: string): Formula => (Object.hasOwn(SHAPES, s) ? SHAPES[s as Shape] : formula(s));

export type SwingCurves = {
  /**
   * The way along a swing (mixed with an even speed by `ease`): a name, or a formula of x written out
   * (0 to 1 of the time to 0 to 1 of the way; it must give 0 at 0 and 1 at 1).
   */
  path: Shape | string;
  /** Back from past the end (overshoot): as `path`. */
  settle: Shape | string;
  /** The turns rounded over cornerSec: "spring" (critically damped, never past it) or "none". */
  corner: 'spring' | 'none';
  /** How far each swing goes: "lognormal" (reach x e^(reachSpread x a normal draw)) or "fixed" (reach). */
  reach: 'lognormal' | 'fixed';
  /** How long each swing takes: "lognormal" (as for reach, linked to it) or "fixed" (sec). */
  length: 'lognormal' | 'fixed';
  /** The stay at the end: "exponential" (pause on average, longer after a big swing) or "fixed" (pause, the same). */
  hold: 'exponential' | 'fixed';
  /** The body and the whole of her after the head, and the smoothed nod: "spring" (critically damped) or "exp" (first-order). */
  follow: 'spring' | 'exp';
  /**
   * The nod with a stressed word: "sin2" (sin squared: soft at both ends), "sin" (half a sine), or a formula of x
   * (0 to 1 of its time to how far down, 1 the most; it must give 0 at 0 and at 1).
   */
  accent: 'sin2' | 'sin' | string;
  /** The slow shift of her weight: "noise" (fractal value noise, smootherstep) or "none". */
  drift: 'noise' | 'none';
};

export const defaultCurves: SwingCurves = { path: 'minjerk', settle: 'minjerk', corner: 'spring', reach: 'lognormal', length: 'lognormal', hold: 'exponential', follow: 'spring', accent: 'sin2', drift: 'noise' };

/** The accent's nod by name or formula (x: 0 to 1 of its time). */
export const accentOf = (s: string): Formula =>
  s === 'sin2' ? (x) => Math.sin(Math.PI * x) ** 2 : s === 'sin' ? (x) => Math.sin(Math.PI * x) : formula(s);

/** The parts that also take a formula written out, and where it must start and end. */
export const CURVE_FORMULAS: Partial<Record<keyof SwingCurves, [number, number]>> = { path: [0, 1], settle: [0, 1], accent: [0, 0] };

/** Each curve's names (for checking the settings). */
export const CURVE_NAMES: Record<keyof SwingCurves, readonly string[]> = {
  path: Object.keys(SHAPES),
  settle: Object.keys(SHAPES),
  corner: ['spring', 'none'],
  reach: ['lognormal', 'fixed'],
  length: ['lognormal', 'fixed'],
  hold: ['exponential', 'fixed'],
  follow: ['spring', 'exp'],
  accent: ['sin2', 'sin'],
  drift: ['noise', 'none'],
};

/** A normal draw (Box-Muller). */
export const normal = (rnd: () => number): number => {
  const u = Math.max(1e-12, rnd());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
};

export class Swing {
  private from = 0;
  private to = 0;
  private t = 1;
  private len = 1;
  /** Seconds of pause left at the end of this swing. */
  private hold = 0;
  private centre = 0;
  private side: 1 | -1;
  /** The path, rounded at the turns (critically damped: never past it). */
  private x = 0;
  private v = 0;
  /** Where the eased path is now (the next swing sets off from here). */
  private at = 0;
  private curves: SwingCurves = defaultCurves;
  /** A new swing began since this was last cleared, and how far it goes (for a blink with a big turn). */
  began = false;
  span = 0;

  constructor(private readonly rnd: () => number) {
    this.side = rnd() < 0.5 ? 1 : -1;
  }

  /**
   * Moves on by dtMs. size and slow scale the swings (how far, how long: quiet, asleep, a feeling);
   * cornerSec rounds the turns; ease (0 to 1) slows her into the end of a swing and out of its start, as a
   * spring settles (0: an even speed; 1: eased all the way); overshoot goes that much of the swing past its
   * end and comes back over settleSec (people cannot stop at once: motion tips for 2D avatars), while she stays.
   */
  step(dtMs: number, s: SwingSettings, size: number, slow: number, cornerSec: number, ease = 0, overshoot = 0, settleSec = 0.25, curves: SwingCurves = defaultCurves): number {
    this.curves = curves;
    this.t += dtMs / 1000;
    if (this.t >= this.len + this.hold) this.next(s, size, slow);
    const u = Math.min(1, this.t / this.len);
    // eased in and out (curves.path), mixed with an even speed
    const k = Math.min(1, Math.max(0, ease));
    const smooth = shapeOf(curves.path);
    const o = Math.max(0, overshoot);
    let along = (1 + o) * ((1 - k) * u + k * smooth(u));
    // past the end a little, then back while she stays (curves.settle)
    if (o > 0 && this.t > this.len) along = 1 + o - o * shapeOf(curves.settle)(Math.min(1, (this.t - this.len) / Math.max(0.01, settleSec * slow)));
    const target = this.from + (this.to - this.from) * along;
    this.at = target;
    if (curves.corner === 'none') {
      this.x = target;
      this.v = 0;
      return this.x;
    }
    // a critically damped follow, in small steps so a long frame stays stable
    const w = 1 / Math.max(0.005, cornerSec);
    for (let left = dtMs / 1000; left > 0; left -= 1 / 240) {
      const dt = Math.min(left, 1 / 240);
      this.v += (w * w * (target - this.x) - 2 * w * this.v) * dt;
      this.x += this.v * dt;
    }
    return this.x;
  }

  /** Ends the stay now (a stressed word sets her off): the next swing begins at the next step. */
  goNow(): void {
    if (this.t >= this.len) this.hold = Math.min(this.hold, this.t - this.len);
  }

  /** The next swing: over the middle to the other side, its own size and length. */
  private next(s: SwingSettings, size: number, slow: number) {
    this.from = this.at;
    this.t = 0;
    const keep = Math.min(1, Math.max(0, s.centreKeep));
    this.centre = keep * this.centre + Math.sqrt(1 - keep * keep) * s.centre * size * normal(this.rnd);
    this.side = this.side === 1 ? -1 : 1;
    const zr = normal(this.rnd);
    const c = this.curves;
    this.to = this.centre + this.side * s.reach * size * (c.reach === 'fixed' ? 1 : Math.exp(s.reachSpread * zr));
    const link = Math.min(1, Math.max(0, s.link));
    const zt = link * zr + Math.sqrt(1 - link * link) * normal(this.rnd);
    this.len = Math.min(6, Math.max(0.15, s.sec * slow * (c.length === 'fixed' ? 1 : Math.exp(s.secSpread * zt))));
    // she stays a moment at the end, longer after a big swing than a small one
    const big = Math.min(2.5, Math.max(0.3, Math.abs(this.to - this.from) / Math.max(1e-9, 2 * s.reach * size)));
    this.hold = s.pause <= 0 ? 0 : c.hold === 'fixed' ? s.pause * slow : -Math.log(Math.max(1e-6, this.rnd())) * s.pause * slow * big;
    this.began = true;
    this.span = Math.abs(this.to - this.from);
  }
}
