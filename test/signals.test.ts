import { describe, expect, it } from 'vitest';
import { parseConfig, Signals, Spring, type Pose } from '../src/index.ts';

const cfg = parseConfig({
  engine: 'test',
  model: 'm',
  neutral: 'neutral',
  feelings: { happy: { expression: 'joy' }, smug: { expression: 'fun', weight: 0.6 } },
  motion: { blink: { everySec: [2, 2] }, byFeeling: { deflated: { headDown: 10 } } },
});

/** The same without poses or drift, to see one movement alone. */
const stillCfg = parseConfig({ engine: 'test', model: 'm', motion: { pose: { head: { yaw: 0, pitch: 0, roll: 0 }, drift: 0 }, byFeeling: { deflated: { headDown: 10 } } } });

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

  it('flows from pose to pose: always moving, never snapping, never past the pose; breathing goes round', () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { pose: { drift: 0 }, glance: { chance: 0 } } });
    const poses = frames(new Signals(c, mulberry(4)), 60_000);
    const rolls = poses.map((p) => p.head.roll);
    // quiet: within 0.6 of the furthest pose (12 degrees)
    expect(Math.max(...rolls.map(Math.abs))).toBeLessThanOrEqual(12 * 0.6 + 1e-9);
    expect(Math.max(...rolls) - Math.min(...rolls)).toBeGreaterThan(3);
    // always on the way somewhere: hardly a frame without movement
    const d = rolls.slice(1).map((r, i) => r - rolls[i]!);
    expect(d.filter((x) => Math.abs(x) > 1e-4).length / d.length).toBeGreaterThan(0.9);
    // no snaps: small steps a frame, and the speed changes gently
    expect(Math.max(...d.map(Math.abs))).toBeLessThan(0.6);
    expect(Math.max(...d.slice(1).map((x, i) => Math.abs(x - d[i]!)))).toBeLessThan(0.1);
    const breaths = poses.slice(0, 200).map((p) => p.breath); // 4 s: one breath at 15 a minute
    expect(Math.max(...breaths)).toBeGreaterThan(0.99);
    expect(Math.min(...breaths)).toBeLessThan(0.01);
  });

  it('critically damped: on its way to one place it never goes past it', () => {
    const sp = new Spring();
    const path = Array.from({ length: 200 }, () => sp.step(10, 20, 0.9, 1));
    expect(Math.max(...path)).toBeLessThanOrEqual(10);
    expect(path[35]!).toBeGreaterThan(9); // about 0.7 s
  });

  it('while she speaks the poses change more often and go further; the body leans the same way, less', () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { pose: { drift: 0, centre: 0 }, beats: { yaw: 0, pitch: 0, roll: 0 }, glance: { chance: 0 }, speaking: { headGain: 0, nodAtBreaks: 0 } } });
    // turning points of the head's tilt
    const changes = (ps: Pose[]) => ps.slice(2).filter((p, i) => (p.head.roll - ps[i + 1]!.head.roll) * (ps[i + 1]!.head.roll - ps[i]!.head.roll) < 0).length;
    const quiet = frames(new Signals(c, mulberry(5)), 30_000);
    const talking = new Signals(c, mulberry(5));
    const loud: Pose[] = [];
    for (let t = 0; t < 30_000; t += 20) {
      if (t % 60 === 0) talking.apply({ name: 'speech.level', data: { level: 0.2 } });
      loud.push(talking.tick(20));
    }
    expect(changes(loud)).toBeGreaterThan(changes(quiet) * 1.2);
    const far = (ps: Pose[]) => Math.max(...ps.map((p) => Math.abs(p.head.roll)));
    expect(far(loud)).toBeGreaterThan(far(quiet) * 1.3);
    // the body: the same side as the head when held, and less
    const settled = loud.filter((p) => Math.abs(p.head.roll) > 3);
    expect(settled.filter((p) => Math.sign(p.body.roll) === Math.sign(p.head.roll)).length / settled.length).toBeGreaterThan(0.8);
    expect(Math.max(...loud.map((p) => Math.abs(p.body.roll)))).toBeLessThan(far(loud));
  });

  it('she mostly stays on the side she leans to; now and then she goes over (not side to side every time)', () => {
    const c = parseConfig({ engine: 'test', model: 'm', motion: { pose: { drift: 0, centre: 0 }, glance: { chance: 0 } } });
    const ps = frames(new Signals(c, mulberry(8)), 120_000);
    // the side she leans to, sampled every second
    const sides = ps.filter((_, i) => i % 50 === 0).map((p) => Math.sign(p.head.roll)).filter((x) => x !== 0);
    const crossings = sides.slice(1).filter((s, i) => s !== sides[i]).length;
    expect(crossings).toBeGreaterThan(3);
    expect(crossings / sides.length).toBeLessThan(0.35);
  });

  it('the whole avatar follows the body a little; still by default', () => {
    expect(frames(new Signals(cfg), 5000).every((p) => p.whole.x === 0 && p.whole.y === 0 && p.whole.roll === 0)).toBe(true);
    const w = new Signals(parseConfig({ engine: 'test', model: 'm', motion: { whole: { roll: 0.5, x: 0.01, pivot: 0.7 } } }), mulberry(3));
    for (const p of frames(w, 10_000)) {
      expect(p.whole.roll).toBeCloseTo(p.body.roll * 0.5, 9);
      expect(p.whole.x).toBeCloseTo(p.body.roll * 0.01, 9);
      expect(p.whole.pivot).toBe(0.7);
    }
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

  it('her voice nudges the head on stressed words; silence does not', () => {
    const quiet = new Signals(stillCfg, dice(0.9, 0.2, 0.7));
    const still = frames(quiet, 2000).map((p) => Math.abs(p.head.yaw) + Math.abs(p.head.roll));
    const talking = new Signals(stillCfg, dice(0.9, 0.2, 0.7));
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
    const s = new Signals(parseConfig({ engine: 't', model: 'm', motion: { glance: { everySec: [1, 1], chance: 1, yaw: [20, 20], holdSec: [2, 2] }, pose: { head: { yaw: 0, pitch: 0, roll: 0 }, drift: 0 } } }), () => 0.9);
    const p = run(s, 2000);
    expect(Math.abs(p.head.yaw)).toBeGreaterThan(15);
    expect(Math.sign(p.gaze.x)).toBe(Math.sign(p.head.yaw));
    s.apply({ name: 'hear.start', data: {} });
    expect(Math.abs(run(s, 1500).head.yaw)).toBeLessThan(3); // back to them
  });

  it('a sulky feeling turns the head away', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { pose: { head: { yaw: 0, pitch: 0, roll: 0 }, drift: 0 }, glance: { chance: 0 }, byFeeling: { sulky: { turn: -12 } } } });
    const s = new Signals(c);
    s.apply({ name: 'body.feeling', data: { feeling: 'sulky' } });
    expect(run(s, 2000).head.yaw).toBeLessThan(-10);
  });

  it('arms swing with stressed words, smoothly (no jumps); shoulders rise with each breath', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { pose: { head: { yaw: 0, pitch: 0, roll: 0 }, drift: 0 }, arms: { drift: 0, beat: 0.8, chance: 1, minGapMs: 0 } } });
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

  it('eye contact: the eyes turn back against the head, so they stay on you', () => {
    const c = parseConfig({ engine: 't', model: 'm', motion: { pose: { head: { yaw: 0, pitch: 0, roll: 0 }, drift: 0 }, glance: { chance: 0 }, gaze: { saccade: 0, contact: 1, contactDeg: 30 }, byFeeling: { sulky: { turn: -15 } } } });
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
