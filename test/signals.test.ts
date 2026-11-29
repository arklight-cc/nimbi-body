import { describe, expect, it } from 'vitest';
import { parseConfig, Signals, type Pose } from '../src/index.ts';

const cfg = parseConfig({
  engine: 'test',
  model: 'm',
  neutral: 'neutral',
  feelings: { happy: { expression: 'joy' }, smug: { expression: 'fun', weight: 0.6 } },
  motion: { blink: { everySec: [2, 2] }, byFeeling: { deflated: { headDown: 10 } } },
});

/** Runs frames of 20 ms for ms and returns every pose. */
const frames = (s: Signals, ms: number): Pose[] => {
  const out = [s.tick(0)];
  for (let t = 0; t < ms; t += 20) out.push(s.tick(20));
  return out;
};
const run = (s: Signals, ms: number) => frames(s, ms).at(-1)!;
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
    expect(Math.max(...rolls.map(Math.abs))).toBeLessThanOrEqual(1.2 + 2 + 0.01); // sway + weight
    expect(Math.max(...rolls) - Math.min(...rolls)).toBeGreaterThan(1); // it does move
    const breaths = poses.slice(0, 200).map((p) => p.breath); // 4 s: one breath at 15 a minute
    expect(Math.max(...breaths)).toBeGreaterThan(0.99);
    expect(Math.min(...breaths)).toBeLessThan(0.01);
  });

  it('listening: the head tilts; a nod when they stop; then she thinks, looking away, and looks back to speak', () => {
    // every die below the chances: nods, and looking away
    const s = new Signals(cfg, () => 0.1);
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
    const s = new Signals(cfg, dice(0.99));
    s.apply({ name: 'hear.start', data: {} });
    run(s, 500);
    s.apply({ name: 'hear.stop', data: {} });
    const after = frames(s, 600);
    expect(Math.max(...after.map((p) => p.head.pitch))).toBeLessThan(2);
    expect(Math.abs(after.at(-1)!.gaze.x)).toBeLessThan(0.1);
    s.apply({ name: 'body.feeling', data: { feeling: 'deflated' } });
    expect(run(s, 1500).head.pitch).toBeGreaterThan(8); // headDown 10
  });

  it('stops thinking by itself after a while', () => {
    const s = new Signals(cfg, () => 0.1);
    s.apply({ name: 'hear.stop', data: {} });
    expect(run(s, 100).thinking).toBe(true);
    expect(run(s, 4500).thinking).toBe(false);
  });
});
