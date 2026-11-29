import { describe, expect, it } from 'vitest';
import { clickThrough } from '../src/index.ts';

describe('clicks through the empty parts of her window', () => {
  it('takes the mouse only on her, telling the host only on a change', () => {
    const on: Record<string, ((e: unknown) => void)[]> = {};
    const target = { addEventListener: (type: string, f: (e: unknown) => void) => void (on[type] ??= []).push(f) };
    const fire = (type: string, e: object) => on[type]?.forEach((f) => f(e));
    const told: boolean[] = [];
    // her: a box from 100 to 200 across
    clickThrough({ hit: (x) => x >= 100 && x <= 200 }, { setInteractive: (v) => void told.push(v) }, target);
    fire('mousemove', { clientX: 50, clientY: 10 });
    fire('mousemove', { clientX: 150, clientY: 10 });
    fire('mousemove', { clientX: 160, clientY: 10 });
    fire('mouseout', { relatedTarget: null });
    expect(told).toEqual([true, false]);
  });
});
