import { describe, expect, it } from 'vitest';
import { firstPlacement, scaleAround, Stage, type Placement, type StageHost } from '../src/index.ts';

/** A stand-in window: listeners kept, events fired by hand. */
const target = () => {
  const on: Record<string, ((e: unknown) => void)[]> = {};
  return {
    addEventListener: (type: string, f: (e: unknown) => void) => void (on[type] ??= []).push(f),
    fire: (type: string, e: object) => on[type]?.forEach((f) => f(e)),
  };
};

/** An engine that is a box: where it was placed, 0.5 of its height wide. */
const box = () => {
  const e = {
    at: null as Placement | null,
    place: (p: Placement) => void (e.at = p),
    hit: (x: number, y: number) => !!e.at && Math.abs(x - e.at.x) < e.at.height * 0.25 && y >= e.at.y && y <= e.at.y + e.at.height,
    load: async () => {},
    expressions: () => [],
    update: () => {},
    dispose: () => {},
  };
  return e;
};

const host = () => {
  const h = { saved: [] as Placement[], interactive: [] as boolean[], push: null as ((p: Placement) => void) | null };
  const s: StageHost = {
    placement: async () => null,
    savePlacement: (p) => void h.saved.push(p),
    setInteractive: (on) => void h.interactive.push(on),
    onPlacement: (f) => void (h.push = f),
  };
  return { h, s };
};

describe('the stage', () => {
  it('the first time: at the bottom right, her waist on the screen’s edge', () => {
    const p = firstPlacement(1920, 1080, 1, 0.5);
    expect(p).toEqual({ x: 1920 - 1080 * 0.3 - 20, y: 540, height: 1080 });
  });

  it('takes the mouse only on her; clicks go through elsewhere', () => {
    const t = target();
    const e = box();
    const { h, s } = host();
    new Stage(e, s, { x: 500, y: 100, height: 400 }, t);
    t.fire('mousemove', { clientX: 500, clientY: 300 });
    t.fire('mousemove', { clientX: 510, clientY: 310 });
    t.fire('mousemove', { clientX: 100, clientY: 300 });
    expect(h.interactive).toEqual([true, false]); // only when it changes
  });

  it('dragged to move (kept when let go), wheeled to resize around the pointer', () => {
    const t = target();
    const e = box();
    const { h, s } = host();
    const stage = new Stage(e, s, { x: 500, y: 100, height: 400 }, t);
    t.fire('mousedown', { button: 0, clientX: 500, clientY: 300 });
    t.fire('mousemove', { clientX: 450, clientY: 320 });
    t.fire('mouseup', {});
    expect(stage.placement).toEqual({ x: 450, y: 120, height: 400 });
    expect(h.saved).toEqual([{ x: 450, y: 120, height: 400 }]);
    t.fire('wheel', { deltaY: -1, clientX: 450, clientY: 320 });
    expect(stage.placement.height).toBeCloseTo(424);
    expect(scaleAround({ x: 0, y: 0, height: 10 }, 2, { x: 5, y: 5 })).toEqual({ x: -5, y: -5, height: 20 });
    // the desktop moves her (the tray's sizes): placed, not saved again by the page
    h.push!({ x: 1, y: 2, height: 3 });
    expect(e.at).toEqual({ x: 1, y: 2, height: 3 });
  });
});
