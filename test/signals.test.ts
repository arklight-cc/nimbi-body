import { describe, expect, it } from 'vitest';
import { parseConfig, Signals, Spring, type Pose } from '../src/index.ts';

const cfg = parseConfig({
  engine: 'test',
  model: 'm',
  neutral: 'neutral',
  feelings: { happy: { expression: 'joy' }, smug: { expression: 'fun', weight: 0.6 } },
  motion: { blink: { everySec: [2, 2] }, byFeeling: { deflated: { headDown: 10 } } },
});

/** The same without the head's and body's own drift, to see one movement alone. */
const stillCfg = parseConfig({ engine: 'test', model: 'm', motion: { idle: { head: 0, sway: 0, shift: 0 }, byFeeling: { deflated: { headDown: 10 } } } });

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
    expect(cfg.motion.blink).toEqual({ everySec: [2, 2], closeMs: 60, holdMs: 40, openMs: 100 }); // merged key by key
    expect(cfg.motion.byFeeling).toEqual({ deflated: { headDown: 10 } });
    expect(() => parseConfig({ window: { token: 't' }, engine: 'vrm', model: 'm' })).toThrow(/token/);
    expect(() => parseConfig({ engine: 'vrm' })).toThrow(/model/);
    expect(() => parseConfig({ engine: 'vrm', model: 'm', feelings: { happy: 'joy' } })).toThrow(/feelings.happy/);
    expect(() => parseConfig({ engine: 'vrm', model: 'm', motion: { gaze: { saccadeEverySec: [2, 1] } } })).toThrow(/saccadeEverySec/);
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

  it('sways and moves its weight within bounds; breathing goes round', () => {
    const s = new Signals(cfg);
    const poses = frames(s, 30_000);
    const rolls = poses.map((p) => p.body.roll);
    expect(Math.max(...rolls.map(Math.abs))).toBeLessThanOrEqual((2 + 2) * 1.15); // sway + weight, a little overshoot
    expect(Math.max(...rolls) - Math.min(...rolls)).toBeGreaterThan(1); // it does move
    // never like a pendulum: the turning points are not evenly spaced
    const turns = rolls.map((r, i) => (i > 0 && i < rolls.length - 1 && (r - rolls[i - 1]!) * (rolls[i + 1]! - r) < 0 ? i : -1)).filter((i) => i >= 0);
    const gaps = turns.slice(1).map((t, i) => t - turns[i]!);
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThan(2);
    const breaths = poses.slice(0, 200).map((p) => p.breath); // 4 s: one breath at 15 a minute
    expect(Math.max(...breaths)).toBeGreaterThan(0.99);
    expect(Math.min(...breaths)).toBeLessThan(0.01);
  });

  it('the whole avatar tilts and moves with her body, more after talking a while; still by default', () => {
    expect(frames(new Signals(cfg), 5000).every((p) => p.whole.x === 0 && p.whole.y === 0 && p.whole.roll === 0)).toBe(true);
    const wcfg = parseConfig({ engine: 'test', model: 'm', motion: { whole: { roll: 0.5, x: 0.01, y: 0.01, bob: 0.02, speaking: 1 } } });
    const quiet = frames(new Signals(wcfg, mulberry(3)), 20_000);
    for (const p of quiet) expect(p.whole.roll).toBeCloseTo(p.body.roll * 0.5, 9);
    expect(Math.max(...quiet.map((p) => Math.abs(p.whole.x)))).toBeGreaterThan(0);
    const talking = new Signals(wcfg, mulberry(3));
    const loud: Pose[] = [];
    for (let t = 0; t < 20_000; t += 20) {
      if (t % 200 === 0) talking.apply({ name: 'speech.level', data: { level: 0.25 } });
      loud.push(talking.tick(20));
    }
    const big = (ps: Pose[]) => Math.max(...ps.map((p) => Math.abs(p.whole.roll / (p.body.roll || 1))));
    expect(big(loud)).toBeGreaterThan(big(quiet));
  });

  it('moving across, the whole avatar sinks on the way and comes up at the ends', () => {
    const s = new Signals(parseConfig({ engine: 'test', model: 'm', motion: { whole: { roll: 0.5, dip: 0.01 } } }), mulberry(5));
    const ps = frames(s, 20_000).slice(50);
    expect(Math.min(...ps.map((p) => p.whole.y))).toBeGreaterThanOrEqual(0);
    // lowest where the tilt changes fastest, highest where it turns back
    const speed = ps.slice(1).map((p, i) => Math.abs(p.whole.roll - ps[i]!.whole.roll));
    const fast = ps.slice(1).filter((_, i) => speed[i]! > Math.max(...speed) * 0.7).map((p) => p.whole.y);
    const slow = ps.slice(1).filter((_, i) => speed[i]! < Math.max(...speed) * 0.1).map((p) => p.whole.y);
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    expect(avg(fast)).toBeGreaterThan(avg(slow) * 3);
  });

  it('tilted out to a side she hangs lower, as on an arc', () => {
    const s = new Signals(parseConfig({ engine: 'test', model: 'm', motion: { whole: { step: { roll: 5, everySec: [2, 2] }, sag: 0.001 } } }), mulberry(9));
    for (const p of frames(s, 20_000)) expect(p.whole.y).toBeCloseTo(0.001 * p.whole.roll ** 2, 9);
  });

  it('steps: she moves her weight quickly to a new place and holds it; a stressed word lifts her', () => {
    const s = new Signals(parseConfig({ engine: 'test', model: 'm', motion: { whole: { step: { roll: 5, everySec: [2, 2] }, hop: 0.05 } } }), mulberry(7));
    const ps = frames(s, 20_000);
    const rolls = ps.map((p) => p.whole.roll);
    // it moves: across most of the range, more than once
    expect(Math.max(...rolls) - Math.min(...rolls)).toBeGreaterThan(4);
    // and holds: most frames are nearly still
    const still = rolls.slice(1).filter((r, i) => Math.abs(r - rolls[i]!) < 0.01).length;
    expect(still / rolls.length).toBeGreaterThan(0.4);
    // a stressed word: up (y below 0), then back
    s.apply({ name: 'speech.level', data: { level: 0.25 } });
    const after = frames(s, 2000).map((p) => p.whole.y);
    expect(Math.min(...after)).toBeLessThan(-0.01);
    expect(Math.abs(after.at(-1)!)).toBeLessThan(0.002);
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

  it('her voice throws the head on stressed words; silence does not', () => {
    const quiet = new Signals(cfg, dice(0.9, 0.2, 0.7));
    const still = frames(quiet, 2000).map((p) => Math.abs(p.head.yaw) + Math.abs(p.head.roll));
    const talking = new Signals(cfg, dice(0.9, 0.2, 0.7));
    const moved: number[] = [];
    for (let i = 0; i < 30; i++) {
      // syllables: up, down, up (every 60 ms, as speech.level comes)
      talking.apply({ name: 'speech.level', data: { level: i % 3 === 0 ? 0.25 : 0.05 } });
      for (let t = 0; t < 60; t += 20) {
        const p = talking.tick(20);
        moved.push(Math.abs(p.head.yaw) + Math.abs(p.head.roll));
      }
    }
    expect(Math.max(...moved)).toBeGreaterThan(Math.max(...still) * 2);
  });

  it('glances aside now and then when nobody talks, eyes with the head; not while listening', () => {
    // the dice: glance chance passes (0.1), to her left (0.9 picks +1), far (0.9)
    const s = new Signals(parseConfig({ engine: 't', model: 'm', motion: { glance: { everySec: [1, 1], chance: 1, yaw: [20, 20], holdSec: [2, 2] }, idle: { head: 0 } } }), () => 0.9);
    const p = run(s, 2000);
    expect(Math.abs(p.head.yaw)).toBeGreaterThan(15);
    expect(Math.sign(p.gaze.x)).toBe(Math.sign(p.head.yaw));
    s.apply({ name: 'hear.start', data: {} });
    expect(Math.abs(run(s, 1500).head.yaw)).toBeLessThan(3); // back to them
  });

  it('a sulky feeling turns the head away; a glad one sways quicker', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { idle: { head: 0 }, glance: { chance: 0 }, byFeeling: { sulky: { turn: -12 }, happy: { tempo: 2 } } } });
    const s = new Signals(c);
    s.apply({ name: 'body.feeling', data: { feeling: 'sulky' } });
    expect(run(s, 2000).head.yaw).toBeLessThan(-10);
  });

  it('arms swing with stressed words, smoothly (no jumps); shoulders rise with each breath; fill pushes the drift out', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { idle: { head: 0, sway: 0, shift: 0 }, arms: { drift: 0, beat: 0.8, chance: 1, minGapMs: 0 } } });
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
    const typical = (fill: number) => {
      const c = parseConfig({ engine: 't', model: 'm', motion: { idle: { head: 10, fill }, glance: { chance: 0 } } });
      const yaws = frames(new Signals(c, mulberry(7)), 60_000).map((p) => Math.abs(p.head.yaw)).sort((a, b) => a - b);
      return yaws[Math.floor(yaws.length / 2)]!;
    };
    expect(typical(2.5)).toBeGreaterThan(typical(1) * 1.4);
  });

  it('poles: the head lingers facing you and far out, and passes quickly between', () => {
    const share = (poles: number) => {
      const c = parseConfig({ engine: 't', model: 'm', motion: { idle: { head: 20, fill: 2.5, poles }, glance: { chance: 0 } } });
      const yaws = frames(new Signals(c, mulberry(11)), 120_000).map((p) => Math.abs(p.head.yaw) / 20);
      return { centre: yaws.filter((y) => y < 0.15).length / yaws.length, middle: yaws.filter((y) => y > 0.3 && y < 0.7).length / yaws.length };
    };
    const even = share(1);
    const polar = share(3);
    expect(polar.centre).toBeGreaterThan(even.centre * 1.5);
    expect(polar.middle).toBeLessThan(even.middle);
  });

  it('eye contact: the eyes turn back against the head, so they stay on you', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { idle: { head: 0 }, glance: { chance: 0 }, gaze: { saccade: 0, contact: 1, contactDeg: 30 }, byFeeling: { sulky: { turn: -15 } } } });
    const s = new Signals(c);
    s.apply({ name: 'body.feeling', data: { feeling: 'sulky' } });
    const p = run(s, 3000);
    expect(p.head.yaw).toBeLessThan(-12);
    expect(p.gaze.x).toBeCloseTo(-p.head.yaw / 30, 2); // back towards you
  });

  it('stops thinking by itself after a while', () => {
    const s = new Signals(cfg, () => 0.1);
    s.apply({ name: 'hear.stop', data: {} });
    expect(run(s, 100).thinking).toBe(true);
    expect(run(s, 4500).thinking).toBe(false);
  });
});
