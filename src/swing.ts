/**
 * One axis of her movement as it was measured (2026-11-29, from a stream of an AI VTuber the owner chose,
 * every 0.1 s over ten minutes, on the stream's fixed frame): it swings back and forth across a middle that
 * itself drifts, each swing a different size and a different length, at a nearly even speed with soft turns,
 * slowing into the end of a swing and staying a moment (longer after a big one) before going back. Big swings take a little longer, but not in proportion, so some are quick and some slow:
 * that is what makes it irregular rather than a pendulum.
 */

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

  constructor(private readonly rnd: () => number) {
    this.side = rnd() < 0.5 ? 1 : -1;
  }

  /**
   * Moves on by dtMs. size and slow scale the swings (how far, how long: quiet, asleep, a feeling);
   * cornerSec rounds the turns; ease (0 to 1) slows her into the end of a swing and out of its start, as a
   * spring settles (0: an even speed; 1: eased all the way).
   */
  step(dtMs: number, s: SwingSettings, size: number, slow: number, cornerSec: number, ease = 0): number {
    this.t += dtMs / 1000;
    if (this.t >= this.len + this.hold) this.next(s, size, slow);
    const u = Math.min(1, this.t / this.len);
    // eased in and out (minimum jerk), mixed with an even speed
    const k = Math.min(1, Math.max(0, ease));
    const along = (1 - k) * u + k * u * u * u * (u * (u * 6 - 15) + 10);
    const target = this.from + (this.to - this.from) * along;
    // a critically damped follow, in small steps so a long frame stays stable
    const w = 1 / Math.max(0.005, cornerSec);
    for (let left = dtMs / 1000; left > 0; left -= 1 / 240) {
      const dt = Math.min(left, 1 / 240);
      this.v += (w * w * (target - this.x) - 2 * w * this.v) * dt;
      this.x += this.v * dt;
    }
    return this.x;
  }

  /** The next swing: over the middle to the other side, its own size and length. */
  private next(s: SwingSettings, size: number, slow: number) {
    this.from = this.to;
    this.t = 0;
    const keep = Math.min(1, Math.max(0, s.centreKeep));
    this.centre = keep * this.centre + Math.sqrt(1 - keep * keep) * s.centre * size * normal(this.rnd);
    this.side = this.side === 1 ? -1 : 1;
    const zr = normal(this.rnd);
    this.to = this.centre + this.side * s.reach * size * Math.exp(s.reachSpread * zr);
    const link = Math.min(1, Math.max(0, s.link));
    const zt = link * zr + Math.sqrt(1 - link * link) * normal(this.rnd);
    this.len = Math.min(6, Math.max(0.15, s.sec * slow * Math.exp(s.secSpread * zt)));
    // she stays a moment at the end, longer after a big swing than a small one
    const big = Math.min(2.5, Math.max(0.3, Math.abs(this.to - this.from) / Math.max(1e-9, 2 * s.reach * size)));
    this.hold = s.pause > 0 ? -Math.log(Math.max(1e-6, this.rnd())) * s.pause * slow * big : 0;
  }
}
