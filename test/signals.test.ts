import { describe, expect, it } from 'vitest';
import { parseConfig, Signals } from '../src/index.ts';

const cfg = parseConfig({
  window: { url: 'ws://127.0.0.1:1', token: 'x' },
  engine: 'test',
  model: 'm',
  neutral: 'neutral',
  feelings: { happy: { expression: 'joy' }, smug: { expression: 'fun', weight: 0.6 } },
  blink: { everySec: [2, 2] },
});

/** Runs n frames of 20 ms and returns the last pose. */
const run = (s: Signals, ms: number) => {
  let p = s.tick(0);
  for (let t = 0; t < ms; t += 20) p = s.tick(20);
  return p;
};

describe('settings', () => {
  it('fill in defaults and name what is missing or wrong', () => {
    expect(cfg.mouth).toEqual({ gain: 4, attackMs: 40, releaseMs: 120 });
    expect(cfg.blink.closeMs).toBe(60);
    expect(() => parseConfig({ engine: 'vrm', model: 'm' })).toThrow(/window/);
    expect(() => parseConfig({ window: { url: 'u', token: 't' }, engine: 'vrm' })).toThrow(/model/);
    expect(() => parseConfig({ window: { url: 'u', token: 't' }, engine: 'vrm', model: 'm', feelings: { happy: 'joy' } })).toThrow(/feelings.happy/);
  });
});

describe('the signals', () => {
  it('the mouth opens quickly with her voice and closes more slowly', () => {
    const s = new Signals(cfg, () => 0.5);
    s.apply({ name: 'speech.level', data: { level: 0.2 } });
    const open = run(s, 100);
    expect(open.mouth).toBeGreaterThan(0.7); // 0.2 x 4: over nine tenths of the way in 100 ms
    expect(open.speaking).toBe(true);
    s.apply({ name: 'speech.level', data: { level: 0 } });
    const closing = run(s, 100);
    expect(closing.mouth).toBeGreaterThan(0.2); // not shut yet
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
    let shut = 0;
    for (let t = 0; t < 4100; t += 20) shut = Math.max(shut, s.tick(20).eyesClosed);
    expect(shut).toBe(1); // a blink in 4 s (one every 2 s)
    s.apply({ name: 'body.state', data: { state: 'drowsy' } });
    expect(run(s, 200).eyesClosed).toBeGreaterThanOrEqual(0.5);
    s.apply({ name: 'speech.level', data: { level: 0.5 } });
    s.apply({ name: 'body.state', data: { state: 'asleep' } });
    const asleep = run(s, 200);
    expect([asleep.eyesClosed, asleep.mouth, asleep.visible]).toEqual([1, 0, true]);
    s.apply({ name: 'body.state', data: { state: 'away' } });
    expect(run(s, 20).visible).toBe(false);
    s.apply({ name: 'body.state', data: { state: 'nonsense' } });
    expect(run(s, 20).state).toBe('away');
  });

  it('listening while the owner speaks; breathing goes round', () => {
    const s = new Signals(cfg);
    s.apply({ name: 'hear.start', data: {} });
    expect(s.tick(0).listening).toBe(true);
    s.apply({ name: 'hear.stop', data: {} });
    expect(s.tick(0).listening).toBe(false);
    const breaths = Array.from({ length: 200 }, () => s.tick(20).breath); // 4 s: one breath at 15 a minute
    expect(Math.max(...breaths)).toBeGreaterThan(0.99);
    expect(Math.min(...breaths)).toBeLessThan(0.01);
  });
});
