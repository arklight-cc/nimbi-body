import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Kernel } from '@arklight/nimbi-kernel';
import { describe, expect, it } from 'vitest';
import { BodyModule } from '../src/module.ts';
import { limitPose, limitTurn, parseConfig, soft, type Pose } from '../src/index.ts';

const settings = (o: object = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'nimbi-body-'));
  const f = join(dir, 'body.json');
  writeFileSync(f, JSON.stringify({ engine: 'test', model: 'm', feelings: { happy: { expression: 'smile' } }, ...o }));
  return { dir, f };
};

describe('the body in the core', () => {
  it('sends body.pose many times a second from its own thread, and follows the core\'s events', async () => {
    const { dir, f } = settings();
    const k = new Kernel({ config: { body: { settings: f, fps: 50 } }, dataRoot: dir });
    k.add(new BodyModule());
    const poses: Pose[] = [];
    k.bus.on('body.pose', (p) => { poses.push(p); });
    await k.start();
    await new Promise((r) => setTimeout(r, 1500));
    k.bus.emit('body.feeling', { feeling: 'happy' });
    k.bus.emit('speech.level', { level: 0.8 });
    await new Promise((r) => setTimeout(r, 600));
    await k.stop();
    // about 50 a second (the thread starts after a moment)
    expect(poses.length).toBeGreaterThan(50);
    const last = poses.at(-1)!;
    expect(last.expressions.smile).toBeGreaterThan(0.9);
    expect(last.mouth).toBeGreaterThan(0.5);
    const n = poses.length;
    await new Promise((r) => setTimeout(r, 200));
    expect(poses.length).toBe(n); // stopped
  }, 15_000);

  it('says what is wrong with the settings at start', async () => {
    const { dir, f } = settings({ softLimit: { curve: 'x+1' } });
    const m = new BodyModule();
    const k = new Kernel({ config: { body: { settings: f } }, dataRoot: dir });
    k.add(m);
    await expect(k.start()).rejects.toThrow(/softLimit.curve/);
    await k.stop();
  });
});

describe('the turns eased into the model\'s limits', () => {
  it('softLimit.fromFor: one turn eased from its own share, the others from the shared one', () => {
    const p = { head: { yaw: 25, pitch: 0, roll: 0 }, body: { yaw: 5.5, pitch: 0, roll: 7 } } as Pose;
    const limits = { head: { yaw: [-30, 30] as [number, number] }, body: { yaw: [-10, 10] as [number, number], roll: [-10, 10] as [number, number] } };
    const l = limitPose(p, { softLimit: { curve: 'tanh', from: 0.6, fromFor: { 'body.yaw': 0.5 } }, limits });
    expect(l.body.yaw).toBeCloseTo(soft(5.5, 10, 0.5), 12);
    expect(l.body.yaw).toBeLessThan(5.5);
    expect(l.body.roll).toBeCloseTo(soft(7, 10, 0.6), 12);
    expect(l.head.yaw).toBeCloseTo(soft(25, 30, 0.6), 12);
    const mk = (fromFor: unknown) => parseConfig({ engine: 't', model: 'm', softLimit: { curve: 'tanh', from: 0.6, fromFor } });
    expect(() => mk({ 'body.twist': 0.5 })).toThrow(/head.yaw/);
    expect(() => mk({ 'body.yaw': 1.5 })).toThrow(/share/);
    expect(mk({ 'body.yaw': 0.5 }).softLimit).toEqual({ curve: 'tanh', from: 0.6, fromFor: { 'body.yaw': 0.5 } });
  });

  it('only with limits and a softLimit; each side its own; a formula the same as its name', () => {
    expect(soft(4, 10)).toBe(4);
    expect(soft(30, 10)).toBeLessThan(10);
    expect(limitTurn(9, [-10, 10], { curve: 'clamp' })).toBe(9);
    expect(limitTurn(9, undefined, { curve: 'tanh', from: 0.6 })).toBe(9);
    expect(limitTurn(9, [-10, 10], { curve: 'tanh', from: 0.6 })).toBeCloseTo(soft(9, 10, 0.6), 12);
    expect(limitTurn(-9, [-20, 10], { curve: 'tanh', from: 0.6 })).toBe(-9); // 9 of 20 that way: inside the knee
    const written = { curve: 'min(x, 0.6 + 0.4*tanh(max(0, x-0.6)/0.4))' };
    for (const v of [3, 7, 9, 14, -12]) expect(limitTurn(v, [-10, 10], written)).toBeCloseTo(limitTurn(v, [-10, 10], { curve: 'tanh', from: 0.6 }), 9);
    const p = { head: { yaw: 25, pitch: -28, roll: 3 }, body: { yaw: 9, pitch: 0, roll: -12 } } as Pose;
    const l = limitPose(p, { softLimit: { curve: 'tanh', from: 0.6 }, limits: { head: { yaw: [-30, 30], pitch: [-30, 30] }, body: { roll: [-10, 10] } } });
    expect(l.head.yaw).toBeCloseTo(soft(25, 30), 12);
    expect(l.head.pitch).toBeCloseTo(-soft(28, 30), 12);
    expect(l.head.roll).toBe(3); // no limit given: as it is
    expect(l.body.yaw).toBe(9);
    expect(l.body.roll).toBeCloseTo(-soft(12, 10), 12);
    expect(limitPose(p, {})).toBe(p);
  });
});
