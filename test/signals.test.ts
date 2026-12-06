import { describe, expect, it } from 'vitest';
import { parseConfig, Signals, Spring, Swing, type Pose } from '../src/index.ts';

const cfg = parseConfig({
  engine: 'test',
  model: 'm',
  neutral: 'neutral',
  feelings: { happy: { expression: 'joy' }, smug: { expression: 'fun', weight: 0.6 } },
  motion: { blink: { everySec: [2, 2] }, byFeeling: { deflated: { headDown: 10 } } },
});

/** No swings: to see one movement alone. */
const noSwing = Object.fromEntries(['lean', 'neck', 'turn', 'nod', 'bob', 'sway'].map((k) => [k, { reach: 0, centre: 0 }]));
const stillCfg = parseConfig({ engine: 'test', model: 'm', motion: { quietHeadDown: 0, swing: { ...noSwing, drift: { deg: 0, sec: 25 } }, byFeeling: { deflated: { headDown: 10 } } } });

/** Every 0.1 s of a long run, as the stream was measured; talking (her voice on) or quiet. */
const sampled = (s: Signals, sec: number, talking: boolean, pick: (p: Pose) => number) => {
  const out: number[] = [];
  for (let f = 0; f < sec * 50; f++) {
    if (talking && f % 3 === 0) s.apply({ name: 'speech.level', data: { level: 0.2 } });
    const p = s.tick(20);
    if (f % 5 === 4) out.push(pick(p));
  }
  return out;
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]) => Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2)));
const acf = (v: number[], lag: number) => {
  const m = mean(v);
  let num = 0;
  for (let i = 0; i + lag < v.length; i++) num += (v[i]! - m) * (v[i + lag]! - m);
  return num / (v.length - lag) / sd(v) ** 2;
};
const pct = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))]!;
/** Turning points that go at least min the other way. */
const ends = (v: number[], min: number) => {
  const out: number[] = [];
  let ext = v[0]!;
  let dir = 0;
  for (const x of v.slice(1)) {
    if (dir >= 0 && x > ext) {
      ext = x;
      dir = 1;
    } else if (dir <= 0 && x < ext) {
      ext = x;
      dir = -1;
    }
    if (dir * (ext - x) >= min) {
      out.push(ext);
      ext = x;
      dir = -dir;
    }
  }
  return out;
};

/** Runs frames of 20 ms for ms and returns every pose. */
const frames = (s: Signals, ms: number): Pose[] => {
  const out = [s.tick(0)];
  for (let t = 0; t < ms; t += 20) out.push(s.tick(20));
  return out;
};
const run = (s: Signals, ms: number) => frames(s, ms).at(-1)!;
/** A repeatable stream of random numbers. */
const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Takes turns between the values it is given. */
const dice = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length]!;
};

describe('settings', () => {
  it('fill in defaults, keep the token out, and name what is missing or wrong', () => {
    expect(cfg.window.url).toBe('ws://127.0.0.1:7461');
    expect(cfg.motion.mouth).toEqual({ gain: 4, attackMs: 40, releaseMs: 120 });
    expect(cfg.motion.blink).toEqual({ everySec: [2, 2], closeMs: 60, holdMs: 40, openMs: 100, withTurn: 0.5, turnDeg: 5 }); // merged key by key
    expect(cfg.motion.byFeeling).toEqual({ deflated: { headDown: 10 } });
    expect(() => parseConfig({ window: { token: 't' }, engine: 'vrm', model: 'm' })).toThrow(/token/);
    expect(() => parseConfig({ engine: 'vrm' })).toThrow(/model/);
    expect(() => parseConfig({ engine: 'vrm', model: 'm', feelings: { happy: 'joy' } })).toThrow(/feelings.happy/);
    expect(() => parseConfig({ engine: 'vrm', model: 'm', motion: { gaze: { saccadeEverySec: [2, 1] } } })).toThrow(/saccadeEverySec/);
    expect(() => parseConfig({ engine: 'vrm', model: 'm', motion: { swing: { lean: { sec: 0 } } } })).toThrow(/swing.lean.sec/);
    expect(() => parseConfig({ engine: 'vrm', model: 'm', motion: { swing: { neck: { reach: -1 } } } })).toThrow(/swing.neck.reach/);
  });
});

describe('the signals', () => {
  it('the mouth opens quickly with her voice and closes more slowly', () => {
    const s = new Signals(cfg, () => 0.9);
    s.apply({ name: 'speech.level', data: { level: 0.2 } });
    const open = run(s, 100);
    expect(open.mouth).toBeGreaterThan(0.7); // 0.2 x 4: over nine tenths of the way in 100 ms
    expect(open.speaking).toBe(true);
    s.apply({ name: 'speech.level', data: { level: 0 } });
    expect(run(s, 100).mouth).toBeGreaterThan(0.2); // not shut yet
    expect(run(s, 1000).mouth).toBe(0);
  });

  it('the window gone mid-sentence: the mouth closes and she is at rest', () => {
    const s = new Signals(cfg, () => 0.9);
    s.apply({ name: 'body.feeling', data: { feeling: 'happy' } });
    s.apply({ name: 'hear.start', data: {} });
    s.apply({ name: 'speech.level', data: { level: 0.2 } });
    run(s, 100);
    s.offline();
    const p = run(s, 2000);
    expect(p.mouth).toBe(0);
    expect(p.speaking).toBe(false);
    expect(p.listening).toBe(false);
    expect(p.expressions).toEqual({ neutral: 1 });
  });

  it('fades to the look of each feeling; an unknown one shows neutral', () => {
    const s = new Signals(cfg);
    expect(s.tick(0).expressions).toEqual({ neutral: 1 });
    s.apply({ name: 'body.feeling', data: { feeling: 'happy' } });
    const mid = s.tick(150);
    expect(mid.expressions.joy).toBeCloseTo(0.5);
    expect(mid.expressions.neutral).toBeCloseTo(0.5);
    expect(run(s, 300).expressions).toEqual({ joy: 1 });
    s.apply({ name: 'body.feeling', data: { feeling: 'smug' } });
    expect(run(s, 300).expressions).toEqual({ fun: 0.6 });
    s.apply({ name: 'body.feeling', data: { feeling: 'not-in-the-settings' } });
    expect(run(s, 300).expressions).toEqual({ neutral: 1 });
  });

  it('blinks now and then; half lids when drowsy; shut and still asleep; gone when away', () => {
    const s = new Signals(cfg);
    expect(Math.max(...frames(s, 4100).map((p) => p.eyesClosed))).toBe(1); // a blink in 4 s (one every 2 s)
    s.apply({ name: 'body.state', data: { state: 'drowsy' } });
    expect(run(s, 200).eyesClosed).toBeGreaterThanOrEqual(0.5);
    s.apply({ name: 'speech.level', data: { level: 0.5 } });
    s.apply({ name: 'body.state', data: { state: 'asleep' } });
    const asleep = run(s, 3000);
    expect([asleep.eyesClosed, asleep.mouth, asleep.visible]).toEqual([1, 0, true]);
    expect(asleep.head.pitch).toBeGreaterThan(10); // the head down (15)
    s.apply({ name: 'body.state', data: { state: 'away' } });
    expect(run(s, 20).visible).toBe(false);
    s.apply({ name: 'body.state', data: { state: 'nonsense' } });
    expect(run(s, 20).state).toBe('away');
  });

  it('moves as the reference stream was measured: the lean swings back and forth, irregular, hardly ever still', () => {
    // the numbers measured on the stream (every 0.1 s over ten minutes) and what the defaults give back; the
    // stream's lean is the head over the chest, so here the body without its lag behind the head
    const led = parseConfig({ engine: 'test', model: 'm', motion: { swing: { follow: { sec: 0, yaw: 0.3 } } } });
    const lean = sampled(new Signals(led, mulberry(1)), 1200, true, (p) => p.body.roll);
    expect(sd(lean)).toBeGreaterThan(5.2); // measured 6.2 degrees
    expect(sd(lean)).toBeLessThan(7.2);
    expect(acf(lean, 5)).toBeGreaterThan(0.35); // 0.52 after half a second
    expect(acf(lean, 5)).toBeLessThan(0.65);
    expect(acf(lean, 12)).toBeLessThan(0.3); // 0.13 after 1.2 s
    // irregular: most of the time slow, now and then fast (the measured p90 is 4.6 x the median speed)
    const speed = lean.slice(1).map((x, i) => Math.abs(x - lean[i]!) * 10);
    // (rounded turns, for smoothness, take a little off the quickest: 2.5 is enough to be irregular)
    expect(pct(speed, 0.9) / pct(speed, 0.5)).toBeGreaterThan(2.5);
    expect(speed.filter((v) => v < 3).length / speed.length).toBeGreaterThan(0.15); // still 0.31 of the time
    // over to the other side and back: each end against the last (-0.52), like the one before it (0.68)
    const e = ends(lean, 3);
    const corr = (a: number[], b: number[]) => mean(a.map((x, i) => (x - mean(a)) * (b[i]! - mean(b)))) / (sd(a) * sd(b));
    expect(corr(e.slice(0, -1), e.slice(1))).toBeLessThan(-0.35);
    expect(corr(e.slice(0, -2), e.slice(2))).toBeGreaterThan(0.5);
    expect(e.length / 1200).toBeGreaterThan(0.6); // about 0.8 swings a second
    expect(e.length / 1200).toBeLessThan(1.1);
    // the swings differ in size and length
    const amps = e.slice(1).map((x, i) => Math.abs(x - e[i]!));
    expect(pct(amps, 0.9) / pct(amps, 0.1)).toBeGreaterThan(3);
    // the head tilts with the lean and a little on its own: the stream's head tilt, sd 7.4 degrees
    const neck = sampled(new Signals(cfg, mulberry(2)), 600, true, (p) => p.head.roll);
    expect(sd(neck)).toBeGreaterThan(6);
    expect(sd(neck)).toBeLessThan(9);
  });

  it('quiet, one axis may have its own size: the head tilts more while the rest moves less', () => {
    // only the head's own tilt (neck) and the turn swing, so each can be read on its own
    const { neck: _n, turn: _t, ...others } = noSwing;
    const mk = (byAxis?: object) =>
      parseConfig({ engine: 'test', model: 'm', motion: { quietHeadDown: 0, swing: { ...others, drift: { deg: 0, sec: 25 }, quiet: { size: 0.78, slow: 1.15, ...(byAxis ? { byAxis } : {}) } } } });
    const tilt = (c: ReturnType<typeof parseConfig>, talking: boolean) => sd(sampled(new Signals(c, mulberry(5)), 600, talking, (p) => p.head.roll));
    const turn = (c: ReturnType<typeof parseConfig>, talking: boolean) => sd(sampled(new Signals(c, mulberry(5)), 600, talking, (p) => p.head.yaw));
    const plain = mk();
    const tilting = mk({ neck: 1.25 });
    // without it, quiet tilts less; with it, more than while speaking (the game clip's second character: 1.25)
    expect(tilt(plain, false) / tilt(plain, true)).toBeLessThan(0.9);
    expect(tilt(tilting, false) / tilt(tilting, true)).toBeGreaterThan(1.1);
    // the other axes as before (about: the axes draw from one random stream, so their swings differ a little)
    expect(turn(tilting, false) / turn(plain, false)).toBeGreaterThan(0.9);
    expect(turn(tilting, false) / turn(plain, false)).toBeLessThan(1.1);
    expect(() => parseConfig({ engine: 'test', model: 'm', motion: { swing: { quiet: { size: 0.78, slow: 1.15, byAxis: { tail: 2 } } } } })).toThrow(/no such axis/);
    expect(() => parseConfig({ engine: 'test', model: 'm', motion: { swing: { quiet: { size: 0.78, slow: 1.15, byAxis: { neck: -1 } } } } })).toThrow(/0 or more/);
  });

  it('quiet, less than talking; asleep, small and slow; smooth all the while, never jumping', () => {
    const talk = sampled(new Signals(cfg, mulberry(3)), 600, true, (p) => p.body.roll);
    const quiet = sampled(new Signals(cfg, mulberry(3)), 600, false, (p) => p.body.roll);
    // the game stream's second character: 1.2 to 1.45 times as much while speaking
    expect(sd(quiet) / sd(talk)).toBeGreaterThan(0.65);
    expect(sd(quiet) / sd(talk)).toBeLessThan(0.9);
    const sleeper = new Signals(cfg, mulberry(3));
    sleeper.apply({ name: 'body.state', data: { state: 'asleep' } });
    expect(sd(sampled(sleeper, 600, false, (p) => p.body.roll)) / sd(quiet)).toBeLessThan(0.45);
    // frame by frame (20 ms): no jumps anywhere
    const s = new Signals(cfg, mulberry(4));
    let last = s.tick(20);
    let jump = 0;
    for (let f = 0; f < 30_000; f++) {
      const p = s.tick(20);
      jump = Math.max(jump, Math.abs(p.body.roll - last.body.roll), Math.abs(p.head.roll - last.head.roll));
      last = p;
    }
    expect(jump).toBeLessThan(4.5); // the quickest measured: about 160 degrees a second, 3.2 a frame
  });

  it('eased: she slows into the end of a swing, stays a moment, and sets off slowly', () => {
    const sw = new Swing(mulberry(13));
    const set = { reach: 5, reachSpread: 0.5, sec: 0.6, secSpread: 0.3, link: 0, centre: 0, centreKeep: 0, pause: 0.2 };
    const path = Array.from({ length: 30_000 }, () => sw.step(10, set, 1, 1, 0.05, 1));
    const speed = path.slice(1).map((x, i) => Math.abs(x - path[i]!) * 100);
    // just before she turns back (the last 0.1 s) she is slow; as she crosses the middle, fast
    const d = path.slice(1).map((x, i) => x - path[i]!);
    const turns = d.map((x, i) => (i > 0 && x * d[i - 1]! < 0 ? i : -1)).filter((i) => i > 20);
    const before = turns.flatMap((i) => speed.slice(i - 10, i));
    const crossing = speed.filter((_, i) => Math.abs(path[i]!) < 1);
    expect(mean(before)).toBeLessThan(mean(crossing) * 0.4);
    // still for a moment at most ends
    let stays = 0;
    for (let i = 10; i < speed.length; i++) if (speed[i]! < 0.2 && speed[i - 10]! >= 0.2) stays++;
    expect(stays / 300).toBeGreaterThan(0.8); // most swings (about 1.2 a second)
  });

  it('goes a little past the end of a swing and comes back while she stays', () => {
    const set = { reach: 5, reachSpread: 0.3, sec: 0.5, secSpread: 0.3, link: 0, centre: 0, centreKeep: 0, pause: 2 };
    const plain = new Swing(mulberry(15));
    const past = new Swing(mulberry(15));
    const a = Array.from({ length: 20_000 }, () => plain.step(10, set, 1, 1, 0.05, 1));
    const b = Array.from({ length: 20_000 }, () => past.step(10, set, 1, 1, 0.05, 1, 0.1, 0.3));
    expect(Math.max(...b.map(Math.abs))).toBeGreaterThan(Math.max(...a.map(Math.abs)) * 1.05); // past it
    // where the plain one has long been still, the other is back at the same place
    let same = 0;
    let still = 0;
    for (let i = 100; i < a.length; i++) {
      if (Math.abs(a[i]! - a[i - 100]!) > 1e-3) continue;
      still++;
      if (Math.abs(b[i]! - a[i]!) < 0.05) same++;
    }
    expect(still).toBeGreaterThan(1000);
    expect(same / still).toBeGreaterThan(0.95);
  });

  it('the body twists with the head turn, a moment later', () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { swing: { lean: { reach: 0, centre: 0 }, drift: { deg: 0, sec: 25 } } } });
    const ps = frames(new Signals(c, mulberry(16)), 30_000);
    const ratio = sd(ps.map((p) => p.body.yaw)) / sd(ps.map((p) => p.head.yaw));
    expect(ratio).toBeGreaterThan(0.5); // 0.65 of it, a little less for the lag
    expect(ratio).toBeLessThan(0.67);
  });

  it('a stressed word: now and then a small nod down with it; a big turn of the head: now and then a blink', () => {
    const s = new Signals(stillCfg, () => 0.1);
    run(s, 500);
    s.apply({ name: 'speech.level', data: { level: 0.05 } });
    run(s, 100);
    s.apply({ name: 'speech.level', data: { level: 0.3 } }); // her voice rises clearly
    expect(Math.max(...frames(s, 400).map((p) => p.head.pitch))).toBeGreaterThan(1); // a nod of 2.5
    const none = new Signals(stillCfg, () => 0.99);
    none.apply({ name: 'speech.level', data: { level: 0.05 } });
    run(none, 100);
    none.apply({ name: 'speech.level', data: { level: 0.3 } });
    expect(Math.max(...frames(none, 400).map((p) => Math.abs(p.head.pitch)))).toBeLessThan(0.01); // the dice said no
    // blinks: with turns of the head (only the turn swinging, no blinks of their own)
    const turning = parseConfig({ engine: 'test', model: 'm', motion: { blink: { everySec: [1000, 1000] }, swing: { ...noSwing, turn: { reach: 6, centre: 0 }, drift: { deg: 0, sec: 25 } } } });
    const blinks = (withTurn: number) => {
      const c = parseConfig({ ...turning, motion: { ...turning.motion, blink: { ...turning.motion.blink, withTurn } } });
      const ps = frames(new Signals(c, mulberry(17)), 60_000);
      return ps.filter((p, i) => i > 0 && p.eyesClosed === 1 && ps[i - 1]!.eyesClosed < 1).length;
    };
    expect(blinks(0)).toBe(0);
    expect(blinks(0.5)).toBeGreaterThan(10);
  });

  it('no trembling: nothing turns back and forth by a hair from frame to frame', () => {
    const s = new Signals(parseConfig({ engine: 't', model: 'm', motion: { whole: { headWidth: 0.136 } } }), mulberry(14));
    const ps: Pose[] = [];
    for (let f = 0; f < 60 * 120; f++) {
      if (f % 4 === 0) s.apply({ name: 'speech.level', data: { level: f % 8 === 0 ? 0.25 : 0.05 } });
      ps.push(s.tick(1000 / 60));
    }
    for (const pick of [(p: Pose) => p.head.yaw, (p: Pose) => p.head.pitch, (p: Pose) => p.head.roll, (p: Pose) => p.body.roll, (p: Pose) => p.body.yaw, (p: Pose) => p.whole.x, (p: Pose) => p.whole.y, (p: Pose) => p.arms.left, (p: Pose) => p.shoulders]) {
      const v = ps.map(pick);
      const d = v.slice(1).map((x, i) => x - v[i]!);
      const range = Math.max(...v) - Math.min(...v) || 1;
      let tiny = 0;
      for (let i = 1; i < d.length; i++) {
        if (d[i]! * d[i - 1]! >= 0) continue;
        let j = i;
        let run = 0;
        while (j < d.length && Math.sign(d[j]!) === Math.sign(d[i]!)) run += Math.abs(d[j++]!);
        if (j - i <= 3 && run < range * 0.01) tiny++;
      }
      expect(tiny / 120).toBeLessThan(0.1); // under one in ten seconds
    }
  });

  it('a swing goes over the middle to the other side each time, never past where it goes', () => {
    const sw = new Swing(mulberry(9));
    const set = { reach: 5, reachSpread: 0.5, sec: 0.5, secSpread: 0.5, link: 0.5, centre: 0, centreKeep: 0, pause: 0 };
    const path = Array.from({ length: 3000 }, () => sw.step(20, set, 1, 1, 0.02));
    const e = ends(path, 1);
    expect(e.length).toBeGreaterThan(50);
    expect(e.slice(1).every((x, i) => Math.sign(x) !== Math.sign(e[i]!))).toBe(true);
    expect(Math.max(...path.map(Math.abs))).toBeLessThan(5 * Math.exp(0.5 * 4));
  });

  it('the lean bends the body; the whole avatar moves up, down and across in head widths; breathing goes round', () => {
    const still = frames(new Signals(cfg, mulberry(5)), 5000);
    expect(still.every((p) => p.whole.x === 0 && p.whole.y === 0 && p.whole.pivot === 1)).toBe(true); // no head width: it does not move across or up and down (it still turns with the lean)
    expect(Math.max(...still.map((p) => Math.abs(p.body.roll)))).toBeGreaterThan(2); // the lean bends the body
    const c = parseConfig({ engine: 'test', model: 'm', motion: { whole: { pivot: 0.3, headWidth: 0.15 } } });
    const ys = sampled(new Signals(c, mulberry(6)), 600, true, (p) => p.whole.y / 0.15);
    expect(sd(ys)).toBeGreaterThan(0.01); // small and slow (the owner: the stream's quick bob looked too sudden)
    expect(sd(ys)).toBeLessThan(0.05);
    expect(acf(ys, 2)).toBeGreaterThan(0.8); // no sudden drops: much the same 0.2 s later
    const xs = sampled(new Signals(c, mulberry(6)), 600, true, (p) => p.whole.x / 0.15);
    const leans = sampled(new Signals(c, mulberry(6)), 600, true, (p) => p.body.roll);
    xs.forEach((x, i) => expect(x).toBeCloseTo(0.003 * leans[i]!, 9)); // only a little with the lean, the same way
    expect(frames(new Signals(c), 100).every((p) => p.whole.pivot === 0.3)).toBe(true);
    const breaths = still.slice(0, 200).map((p) => p.breath); // 4 s: one breath at 15 a minute
    expect(Math.max(...breaths)).toBeGreaterThan(0.99);
    expect(Math.min(...breaths)).toBeLessThan(0.01);
  });

  it('the head tilts with the body bending (the neck bends with it), and a little on its own', () => {
    // the body follows the head a moment later (head and body at once looks robotic)
    const together = parseConfig({ engine: 'test', model: 'm', motion: { swing: { tiltWithLean: 1, neck: { reach: 0, centre: 0 } } } });
    const ps = frames(new Signals(together, mulberry(12)), 60_000);
    const h = ps.map((p) => p.head.roll);
    const b = ps.map((p) => p.body.roll);
    const lagCorr = (k: number) => {
      const x = h.slice(0, h.length - k);
      const y = b.slice(k);
      return mean(x.map((v, i) => (v - mean(x)) * (y[i]! - mean(y)))) / (sd(x) * sd(y));
    };
    const best = [0, 5, 10, 15, 20, 30].reduce((a, k) => (lagCorr(k) > lagCorr(a) ? k : a), 0);
    expect(best * 20).toBeGreaterThanOrEqual(100); // the body is most like the head 0.1 to 0.4 s before
    expect(best * 20).toBeLessThanOrEqual(400);
    expect(lagCorr(best)).toBeGreaterThan(0.95);
    const both = sampled(new Signals(cfg, mulberry(12)), 600, false, (p) => p.head.roll * 1000 + p.body.roll);
    const head = both.map((v) => Math.round(v / 1000));
    const body = sampled(new Signals(cfg, mulberry(12)), 600, false, (p) => p.body.roll);
    const corr = mean(head.map((h, i) => (h - mean(head)) * (body[i]! - mean(body)))) / (sd(head) * sd(body));
    expect(corr).toBeGreaterThan(0.6); // the stream: 0.82
  });

  it('the lean goes to the whole avatar and the upper body as leanTo says: head, upper body, then all of her', () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { swing: { leanTo: { whole: 0.6, body: 1 }, follow: { wholeSec: 0 } } } });
    const ps = frames(new Signals(c, mulberry(10)), 5000);
    expect(Math.max(...ps.map((p) => Math.abs(p.body.roll)))).toBeGreaterThan(2);
    for (const p of ps) expect(p.whole.roll).toBeCloseTo(p.body.roll * 0.6, 9); // no lag of its own: with the body
    const none = parseConfig({ engine: 'test', model: 'm', motion: { swing: { leanTo: { whole: 0, body: 1 } } } });
    expect(frames(new Signals(none, mulberry(10)), 2000).every((p) => p.whole.roll === 0)).toBe(true);
    // by default: the whole of her a moment after the upper body, which is a moment after the head
    const d = frames(new Signals(cfg, mulberry(10)), 60_000);
    const lagOf = (a: number[], b: number[]) => {
      const corr = (k: number) => {
        const x = a.slice(0, a.length - k), y = b.slice(k);
        return mean(x.map((v, i) => (v - mean(x)) * (y[i]! - mean(y)))) / (sd(x) * sd(y));
      };
      return [0, 3, 5, 8, 10, 15, 20].reduce((best, k) => (corr(k) > corr(best) ? k : best), 0) * 20;
    };
    const body = d.map((p) => p.body.roll);
    expect(lagOf(body, d.map((p) => p.whole.roll))).toBeGreaterThanOrEqual(100);
    expect(Math.max(...d.map((p) => Math.abs(p.whole.roll)))).toBeGreaterThan(1);
  });

  it('a feeling swings wider or smaller, quicker or slower', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { byFeeling: { happy: { sway: 1.5, tempo: 1.5 }, deflated: { sway: 0.5 } } } });
    const withFeeling = (feeling: string) => {
      const s = new Signals(c, mulberry(8));
      s.apply({ name: 'body.feeling', data: { feeling } });
      return sampled(s, 600, false, (p) => p.body.roll);
    };
    const plain = withFeeling('');
    const happy = withFeeling('happy');
    expect(sd(happy)).toBeGreaterThan(sd(plain) * 1.25);
    expect(sd(withFeeling('deflated'))).toBeLessThan(sd(plain) * 0.7);
    expect(acf(happy, 5)).toBeLessThan(acf(plain, 5)); // quicker
  });

  it('listening: the head tilts; a nod when they stop; then she thinks, looking away, and looks back to speak', () => {
    // every die below the chances: nods, and looking away (no drift of its own, to see these alone)
    const s = new Signals(stillCfg, () => 0.1);
    s.apply({ name: 'hear.start', data: {} });
    const listening = run(s, 1000);
    expect(listening.listening).toBe(true);
    expect(listening.head.roll).toBeGreaterThan(2); // the tilt (3)
    s.apply({ name: 'hear.stop', data: {} });
    const after = frames(s, 600);
    expect(Math.max(...after.map((p) => p.head.pitch))).toBeGreaterThan(5); // a nod (8 degrees)
    expect(after.at(-1)!.thinking).toBe(true);
    expect(Math.abs(after.at(-1)!.gaze.x)).toBeGreaterThan(0.4); // away (0.5)
    s.apply({ name: 'speech.level', data: { level: 0.3 } });
    const speaking = run(s, 300);
    expect(speaking.thinking).toBe(false);
    expect(Math.abs(speaking.gaze.x)).toBeLessThan(0.1); // back to them
  });

  it('not speaking, the head a little lower; between words it stays up', () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { swing: { ...noSwing, drift: { deg: 0, sec: 25 } }, accent: { chance: 0 } } });
    const s = new Signals(c, () => 0.99);
    expect(run(s, 2000).head.pitch).toBeGreaterThan(4); // quiet: 5 degrees down
    // speaking, with gaps between words shorter than quietAfterMs
    let low = 0;
    for (let i = 0; i < 40; i++) {
      s.apply({ name: 'speech.level', data: { level: 0.2 } });
      const a = frames(s, 300);
      s.apply({ name: 'speech.level', data: { level: 0 } });
      const b = frames(s, 400);
      if (i > 5) low = Math.max(low, ...a.concat(b).map((p) => p.head.pitch));
    }
    expect(low).toBeLessThan(0.5); // up while she speaks, not bobbing between words
    expect(run(s, 2500).head.pitch).toBeGreaterThan(4); // down again once she has stopped
  });

  it('no nod and no looking away when the dice say no; a feeling lowers the head', () => {
    const s = new Signals(stillCfg, dice(0.99));
    s.apply({ name: 'hear.start', data: {} });
    run(s, 500);
    s.apply({ name: 'hear.stop', data: {} });
    const after = frames(s, 600);
    expect(Math.max(...after.map((p) => p.head.pitch))).toBeLessThan(2);
    expect(Math.abs(after.at(-1)!.gaze.x)).toBeLessThan(0.1);
    s.apply({ name: 'body.feeling', data: { feeling: 'deflated' } });
    expect(run(s, 1500).head.pitch).toBeGreaterThan(8); // headDown 10
  });

  it('a spring swings past where it goes, then settles', () => {
    const sp = new Spring();
    const path = Array.from({ length: 150 }, () => sp.step(10, 20, 2.2, 0.45));
    expect(Math.max(...path)).toBeGreaterThan(11); // past 10
    expect(path.at(-1)!).toBeCloseTo(10, 1);
  });

  it('a sulky feeling turns the head away', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, byFeeling: { sulky: { turn: -12 } } } });
    const s = new Signals(c);
    s.apply({ name: 'body.feeling', data: { feeling: 'sulky' } });
    expect(run(s, 2000).head.yaw).toBeLessThan(-10);
  });

  it('arms swing with stronger words, smoothly (no jumps); shoulders rise with each breath', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, arms: { drift: 0, beat: 0.8, chance: 1, minGapMs: 0 } } });
    const s = new Signals(c, dice(0.2, 0.9, 0.5));
    let maxArm = 0;
    let maxStep = 0;
    let last = 0;
    for (let i = 0; i < 40; i++) {
      s.apply({ name: 'speech.level', data: { level: i % 2 ? 0.25 : 0.05 } });
      for (let t = 0; t < 60; t += 20) {
        const p = s.tick(20);
        maxArm = Math.max(maxArm, p.arms.left, p.arms.right);
        maxStep = Math.max(maxStep, Math.abs(p.arms.left - last));
        last = p.arms.left;
      }
    }
    expect(maxArm).toBeGreaterThan(0.2);
    expect(maxStep).toBeLessThan(0.08); // per 20 ms frame: no jolts
    const breathing = frames(new Signals(stillCfg), 4000).map((p) => p.shoulders);
    expect(Math.max(...breathing)).toBeGreaterThan(0.15);
  });

  it('a quick turn aside now and then, held, speaking or not; the eyes go with it, all but snap.contact', () => {
    const mk = (snap?: object, gaze?: object) => parseConfig({ engine: 'test', model: 'm', motion: { quietHeadDown: 0, swing: { ...noSwing, drift: { deg: 0, sec: 25 } }, gaze: { saccade: 0, contact: 0.8, contactDeg: 30, ...gaze }, ...(snap ? { snap } : {}) } });
    const on = mk({ everySec: [2, 4], deg: [15, 15], turnSec: 0.25, holdSec: [1, 1.5], contact: 0.15 });
    for (const talking of [false, true]) {
      const yaw = sampled(new Signals(on, mulberry(5)), 300, talking, (p) => p.head.yaw);
      // spells over half the turn: about every 3 + 1.25 + 0.5 s, some 63 in 300 s, both sides, each about 1.2 to 1.75 s
      const spells: { side: number; sec: number }[] = [];
      let start = -1;
      yaw.forEach((y, i) => {
        if (Math.abs(y) > 7.5 && start < 0) start = i;
        if (Math.abs(y) <= 7.5 && start >= 0) {
          spells.push({ side: Math.sign(yaw[start]!), sec: (i - start) / 10 });
          start = -1;
        }
      });
      expect(spells.length).toBeGreaterThan(50);
      expect(spells.length).toBeLessThan(80);
      expect(spells.filter((x) => x.side > 0).length / spells.length).toBeGreaterThan(0.3);
      expect(spells.filter((x) => x.side > 0).length / spells.length).toBeLessThan(0.7);
      expect(Math.min(...spells.map((x) => x.sec))).toBeGreaterThan(0.9);
      expect(Math.max(...spells.map((x) => x.sec))).toBeLessThan(2.1);
    }
    // quick: from a tenth to nine tenths of the way in under 0.25 s
    const s = new Signals(on, mulberry(5));
    let from = -1;
    let took = -1;
    for (let f = 0; f < 50 * 20 && took < 0; f++) {
      const p = s.tick(20);
      const y = Math.abs(p.head.yaw);
      if (from < 0 && y > 1.5) from = f;
      if (from >= 0 && y > 13.5) took = (f - from) * 20;
      // held: the eyes stay off you by all but 0.15 of the turn (contact 0.8 would have turned them back)
      if (y > 14.9) expect(Math.abs(p.gaze.x)).toBeCloseTo((15 / 30) * 0.15, 2);
    }
    expect(took).toBeGreaterThan(0);
    expect(took).toBeLessThan(250);
    // gently: no push all at once as it starts (the first 20 ms of 15 degrees in 0.25 s: 0.07; smoothstep gave 0.29), and the body follows
    const g = new Signals(on, mulberry(5));
    let prev = 0;
    let started = false;
    let bodyWith = 0;
    for (let f = 0; f < 50 * 20; f++) {
      const p = g.tick(20);
      if (!started && Math.abs(p.head.yaw) > 0.001) {
        started = true;
        expect(Math.abs(p.head.yaw - prev)).toBeLessThan(0.1);
      }
      if (Math.abs(p.head.yaw) > 14.9) bodyWith = Math.max(bodyWith, p.body.yaw * Math.sign(p.head.yaw));
      prev = p.head.yaw;
    }
    expect(started).toBe(true);
    expect(bodyWith).toBeGreaterThan(5);
    // off by default
    expect(Math.max(...sampled(new Signals(mk(), mulberry(5)), 60, false, (p) => Math.abs(p.head.yaw)))).toBeLessThan(0.5);
    expect(() => mk({ deg: [10, 50] })).toThrow(/0 to 45/);
    expect(() => mk({ everySec: [4, 2] })).toThrow();
  });

  it('quiet glances: the eyes mostly on you, away now and then, both ways in one move, up or down only some of the time', () => {
    const mk = (quietGlance?: object) => parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { contact: 0, saccade: 0.12, quietSaccade: 1, centreBias: 2, saccadeEverySec: [0.4, 2], ...(quietGlance ? { quietGlance } : {}) } } });
    const on = mk({ centre: 0.6, upDown: 0.5, awaySec: [0.4, 1.2] });
    const s = new Signals(on, mulberry(9));
    const X: number[] = [];
    const Y: number[] = [];
    for (let f = 0; f < 50 * 600; f++) {
      const p = s.tick(20);
      X.push(p.gaze.x);
      Y.push(p.gaze.y);
    }
    // on you (both within 0.05) most of the time: 0.6 x 1.2 s against 0.4 x 0.8 s, some 0.69 less the glides
    const on0 = X.filter((x, i) => Math.abs(x) < 0.05 && Math.abs(Y[i]!) < 0.05).length / X.length;
    expect(on0).toBeGreaterThan(0.55);
    expect(on0).toBeLessThan(0.75);
    // each move starts both ways in the same frame (a move: a frame where either starts to change from still)
    let both = 0;
    let one = 0;
    for (let i = 2; i < X.length; i++) {
      const sx = X[i - 1] === X[i - 2] && X[i] !== X[i - 1];
      const sy = Y[i - 1] === Y[i - 2] && Y[i] !== Y[i - 1];
      if (sx && sy) both++;
      else if (sy && !sx) one++;
    }
    expect(one).toBe(0);
    expect(both).toBeGreaterThan(50);
    // away: up or down too about half the time
    const away = X.map((x, i) => (Math.abs(x) > 0.2 && X[i - 1] === x ? Math.abs(Y[i]!) > 0.001 : null)).filter((v) => v !== null);
    const share = away.filter(Boolean).length / away.length;
    expect(share).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.65);
    // speaking: as without it
    const talk = (c: ReturnType<typeof mk>) => sampled(new Signals(c, mulberry(9)), 30, true, (p) => p.gaze.x);
    expect(talk(on)).toEqual(talk(mk()));
    expect(() => mk({ centre: 2, upDown: 0.5, awaySec: [0.4, 1.2] })).toThrow(/quietGlance/);
    // awayFrom: away jumps land evenly from that share of the way out (not kept near the middle by centreBias)
    const far = new Signals(mk({ centre: 0.4, upDown: 0.5, awaySec: [0.4, 1.2], awayFrom: 0.4 }), mulberry(9));
    const awayX: number[] = [];
    let px = 0;
    for (let f = 0; f < 50 * 600; f++) {
      const x = far.tick(20).gaze.x;
      if (x === px && x !== 0) awayX.push(Math.abs(x));
      px = x;
    }
    expect(Math.min(...awayX)).toBeGreaterThan(0.399);
    expect(Math.max(...awayX)).toBeLessThan(1.001);
    const med = [...awayX].sort((a, b) => a - b)[awayX.length >> 1]!;
    expect(med).toBeGreaterThan(0.6);
    expect(med).toBeLessThan(0.8);
    // centreSec: held on you that long (left out: saccadeEverySec)
    const held = (c: ReturnType<typeof mk>) => {
      const g = new Signals(c, mulberry(9));
      const runs: number[] = [];
      let n = 0;
      for (let f = 0; f < 50 * 300; f++) {
        const p = g.tick(20);
        if (p.gaze.x === 0 && p.gaze.y === 0) n++;
        else if (n) {
          runs.push(n * 0.02);
          n = 0;
        }
      }
      return runs.reduce((a, b) => a + b, 0) / runs.length;
    };
    expect(held(mk({ centre: 0.6, upDown: 0.5, awaySec: [0.4, 1.2], centreSec: [3, 4] }))).toBeGreaterThan(1.8 * held(on)); // runs on you chain jumps back to the middle: 1.2 s held each against 3.5
  });

  it('talk glances: the same while she speaks, by saccade; the quiet hold ends as she starts', () => {
    const qg = { centre: 0.4, upDown: 0.5, awaySec: [1, 2.5], awayFrom: 0.4 };
    const tg = { centre: 0.7, upDown: 0.5, awaySec: [0.5, 1.5], centreSec: [2, 4], awayFrom: 0.4 };
    const mk = (talkGlance?: object) => parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { contact: 0, saccade: 0.12, quietSaccade: 1, centreBias: 2, saccadeEverySec: [0.4, 2], quietGlance: qg, ...(talkGlance ? { talkGlance } : {}) } } });
    const s = new Signals(mk(tg), mulberry(4));
    const X: number[] = [];
    const Y: number[] = [];
    for (let f = 0; f < 50 * 600; f++) {
      s.apply({ name: 'speech.level', data: { level: 0.2 } });
      const p = s.tick(20);
      X.push(p.gaze.x);
      Y.push(p.gaze.y);
    }
    // within the talking jumps, never as wide as the quiet ones
    expect(Math.max(...X.map(Math.abs))).toBeLessThan(0.1201);
    // on you most of the time: 0.7 x 3 s against 0.3 x 1 s
    const on0 = X.filter((x, i) => x === 0 && Y[i] === 0).length / X.length;
    expect(on0).toBeGreaterThan(0.75);
    // each move starts both ways in the same frame
    let one = 0;
    let both = 0;
    for (let i = 2; i < X.length; i++) {
      const sx = X[i - 1] === X[i - 2] && X[i] !== X[i - 1];
      const sy = Y[i - 1] === Y[i - 2] && Y[i] !== Y[i - 1];
      if (sx && sy) both++;
      else if (sy && !sx) one++;
    }
    expect(one).toBe(0);
    expect(both).toBeGreaterThan(50);
    // quiet, then speaking: a wide quiet look away is let go within the glide, not held on
    const q = new Signals(mk(tg), mulberry(2));
    let wide = 0;
    for (let f = 0; f < 50 * 60 && !wide; f++) {
      const p = q.tick(20);
      if (Math.abs(p.gaze.x) > 0.5) wide = f;
    }
    expect(wide).toBeGreaterThan(0);
    const after = sampled(q, 1, true, (p) => Math.abs(p.gaze.x));
    expect(after[after.length - 1]!).toBeLessThan(0.1201);
    // without talkGlance: speaking as before
    const plain = (c: ReturnType<typeof mk>) => sampled(new Signals(c, mulberry(9)), 30, true, (p) => p.gaze.x);
    expect(plain(mk())).toEqual(plain(parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { contact: 0, saccade: 0.12, quietSaccade: 1, centreBias: 2, saccadeEverySec: [0.4, 2] } } })));
    expect(() => mk({ centre: 0.7, upDown: 2, awaySec: [0.5, 1.5] })).toThrow(/talkGlance/);
  });

  it('eye contact: the eyes turn back against the head, so they stay on you', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { saccade: 0, contact: 1, contactDeg: 30 }, byFeeling: { sulky: { turn: -15 } } } });
    const s = new Signals(c);
    s.apply({ name: 'body.feeling', data: { feeling: 'sulky' } });
    const p = run(s, 3000);
    expect(p.head.yaw).toBeLessThan(-12);
    expect(p.gaze.x).toBeCloseTo(-p.head.yaw / 30, 2); // back towards you
  });

  it('eye contact may be freer while she is not speaking (quietContact), and back on you as she speaks', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { saccade: 0, contact: 0.8, quietContact: 0.4, contactDeg: 30 }, byFeeling: { sulky: { turn: -15 } } } });
    const s = new Signals(c);
    s.apply({ name: 'body.feeling', data: { feeling: 'sulky' } });
    const quiet = run(s, 4000);
    expect(quiet.gaze.x).toBeCloseTo((-quiet.head.yaw / 30) * 0.4, 2);
    let talk = quiet;
    for (let f = 0; f < 200; f++) {
      if (f % 3 === 0) s.apply({ name: 'speech.level', data: { level: 0.2 } });
      talk = s.tick(20);
    }
    expect(talk.gaze.x).toBeCloseTo((-talk.head.yaw / 30) * 0.8, 1);
    expect(() => parseConfig({ engine: 't', model: 'm', motion: { gaze: { quietContact: 2 } } })).toThrow(/quietContact/);
    // the eyes' own jumps, bigger while quiet
    const jumps = (g: object, talking: boolean) => Math.max(...sampled(new Signals(parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { contact: 0, ...g } } }), mulberry(3)), 60, talking, (p) => Math.abs(p.gaze.x)));
    expect(jumps({ saccade: 0.1, quietSaccade: 0.4 }, false)).toBeGreaterThan(0.3);
    expect(jumps({ saccade: 0.1, quietSaccade: 0.4 }, true)).toBeLessThan(0.11);
    expect(() => parseConfig({ engine: 't', model: 'm', motion: { gaze: { quietSaccade: -1 } } })).toThrow(/quietSaccade/);
  });

  it('the eyes glide to each new place, never snapping there in a frame', () => {
    const s = new Signals(parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { contact: 0, saccade: 0.6, quietSaccade: 0.6, saccadeEverySec: [0.3, 0.6] } } }), mulberry(5));
    let last = s.tick(20).gaze.x;
    let worst = 0;
    let moved = 0;
    for (let f = 0; f < 50 * 30; f++) {
      const x = s.tick(20).gaze.x;
      worst = Math.max(worst, Math.abs(x - last));
      moved = Math.max(moved, Math.abs(x));
      last = x;
    }
    expect(moved).toBeGreaterThan(0.4); // the eyes do go places
    expect(worst).toBeLessThan(0.15); // a jump of up to 1.2 spread over several frames
  });

  it('centreBias keeps the eyes near the middle more often, out to the edge now and then', () => {
    const where = (centreBias: number) => {
      const s = new Signals(parseConfig({ engine: 't', model: 'm', motion: { swing: noSwing, gaze: { contact: 0, saccade: 1, centreBias, saccadeEverySec: [0.3, 0.6] } } }), mulberry(9));
      const v: number[] = [];
      for (let f = 0; f < 50 * 300; f++) {
        const x = Math.abs(s.tick(20).gaze.x);
        if (f % 25 === 0) v.push(x);
      }
      v.sort((a, b) => a - b);
      return { median: v[Math.floor(v.length / 2)]!, far: v[Math.floor(v.length * 0.97)]! };
    };
    const even = where(1);
    const kept = where(2);
    expect(kept.median).toBeLessThan(even.median * 0.7);
    expect(kept.far).toBeGreaterThan(0.8); // still out to the edge now and then
    expect(() => parseConfig({ engine: 't', model: 'm', motion: { gaze: { centreBias: 0.5 } } })).toThrow(/centreBias/);
  });

  it('stops thinking by itself after a while', () => {
    const s = new Signals(cfg, () => 0.1);
    s.apply({ name: 'hear.stop', data: {} });
    expect(run(s, 100).thinking).toBe(true);
    expect(run(s, 4500).thinking).toBe(false);
  });

  it('the formulas are named in the settings: each name its own movement, a wrong name refused', () => {
    const with_ = (curves: Record<string, string>) => parseConfig({ engine: 'test', model: 'm', motion: { swing: { curves } } });
    expect(cfg.motion.swing.curves).toEqual({ path: 'minjerk', settle: 'minjerk', corner: 'spring', reach: 'lognormal', length: 'lognormal', hold: 'exponential', follow: 'spring', accent: 'sin2', drift: 'noise' });
    const base = JSON.stringify(frames(new Signals(with_({}), mulberry(4)), 4000));
    for (const [k, v] of [['path', 'sine'], ['path', 'linear'], ['corner', 'none'], ['reach', 'fixed'], ['length', 'fixed'], ['hold', 'fixed'], ['follow', 'exp'], ['drift', 'none']] as const) {
      expect(JSON.stringify(frames(new Signals(with_({ [k]: v }), mulberry(4)), 4000)), `${k}: ${v}`).not.toBe(base);
    }
    // naming the formulas as they are moves her the same
    expect(JSON.stringify(frames(new Signals(with_({ path: 'minjerk', follow: 'spring' }), mulberry(4)), 4000))).toBe(base);
    // and the same written out as a formula
    expect(JSON.stringify(frames(new Signals(with_({ path: 'x*x*x*(x*(x*6-15)+10)', settle: 'x*x*x*(x*(x*6-15)+10)' }), mulberry(4)), 4000))).toBe(base);
    expect(JSON.stringify(frames(new Signals(with_({ path: 'x^2*(3-2*x)' }), mulberry(4)), 4000))).not.toBe(base);
    expect(() => with_({ path: 'bouncy' })).toThrow(/curves.path/);
    expect(() => with_({ wobble: 'sin' })).toThrow(/curves.wobble/);
  });
  it("the upper body bends forward and back with the head's nods when follow.pitch says, a moment after it; not by default", () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { swing: { follow: { pitch: 0.5 } } } });
    const ps = frames(new Signals(c, mulberry(3)), 30_000);
    const head = ps.map((p) => p.head.pitch), body = ps.map((p) => p.body.pitch);
    expect(sd(body)).toBeGreaterThan(0.3 * sd(head));
    expect(sd(body)).toBeLessThan(0.6 * sd(head));
    expect(frames(new Signals(cfg, mulberry(3)), 3000).every((p) => p.body.pitch === 0)).toBe(true);
  });
});

describe('the head as one motion (swing.withTurn)', () => {
  const only = (withTurn?: object) =>
    new Signals(parseConfig({ engine: 't', model: 'm', motion: { quietHeadDown: 0, gaze: { saccade: 0 }, swing: { ...noSwing, turn: { reach: 15, centre: 0, pause: 0 }, nod: { reach: 0, centre: 0 }, drift: { deg: 0, sec: 25 }, follow: { sec: 0 }, pitchSmoothSec: 0, withTurn } } }), mulberry(4));
  it('tilts against the turn at once and nods ahead of it', () => {
    const s = only({ tilt: -0.5, nod: 0.3, nodLeadSec: 0.3 });
    const p: Pose[] = [];
    for (let f = 0; f < 50 * 20; f++) p.push(s.tick(20));
    for (const q of p.slice(100)) expect(q.head.roll).toBeCloseTo(-0.5 * q.head.yaw, 5);
    // the nod now is 0.3 x the turn 0.3 s (15 frames) from now
    for (let i = 100; i < p.length - 15; i += 7) expect(p[i]!.head.pitch).toBeCloseTo(0.3 * p[i + 15]!.head.yaw, 1);
  });
  it('left out: the turn alone', () => {
    const s = only();
    for (let f = 0; f < 500; f++) {
      const q = s.tick(20);
      expect(q.head.roll).toBeCloseTo(0, 5);
      expect(q.head.pitch).toBeCloseTo(0, 5);
    }
    expect(() => parseConfig({ engine: 't', model: 'm', motion: { swing: { withTurn: { tilt: 5, nod: 0, nodLeadSec: 0.3 } } } })).toThrow(/withTurn/);
  });
});
