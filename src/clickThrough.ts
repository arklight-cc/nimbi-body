/**
 * Clicks through the empty parts of her window: as the mouse moves over the window (the desktop still tells
 * the page while clicks go through), the engine says whether it is on her, and the host (the desktop) lets
 * clicks through or takes them. Only on a change.
 */
import type { Engine } from './engine.ts';

/** What the desktop gives the page for it. */
export interface ClickHost {
  /** true: the window takes the mouse (the pointer is on her); false: clicks go through to what is under. */
  setInteractive(on: boolean): void;
}

export function clickThrough(engine: Required<Pick<Engine, 'hit'>>, host: ClickHost, target: Pick<Window, 'addEventListener'> = window): void {
  let on = false;
  const check = (x: number, y: number) => {
    const now = engine.hit(x, y);
    if (now === on) return;
    on = now;
    host.setInteractive(now);
  };
  target.addEventListener('mousemove', (e) => {
    const m = e as MouseEvent;
    check(m.clientX, m.clientY);
  });
  // leaving the window: nothing of her under the pointer
  target.addEventListener('mouseout', (e) => {
    if (!(e as MouseEvent).relatedTarget) check(-1, -1);
  });
}
