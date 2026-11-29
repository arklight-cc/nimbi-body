/**
 * A stage over the whole screen (the desktop's window is the size of the screen, transparent): she stands
 * somewhere on it, clicks go through everywhere but on her, and she is dragged to move and wheeled to resize.
 * The host (the desktop, through its preload) keeps where she stands and lets clicks through or not.
 */
import type { Engine, Placement } from './engine.ts';

/** What the desktop gives the page. */
export interface StageHost {
  /** Where she stood last time (null: the first time). */
  placement(): Promise<Placement | null>;
  savePlacement(p: Placement): void;
  /** true: the window takes the mouse (the pointer is on her); false: clicks go through to what is under. */
  setInteractive(on: boolean): void;
  /** The desktop moved or resized her (the tray's sizes). */
  onPlacement(f: (p: Placement) => void): void;
}

/** Her height and place the first time: as tall as share x the screen, at the bottom right, her waist on the edge. */
export function firstPlacement(screenW: number, screenH: number, share = 1.1, waist = 0.48): Placement {
  const height = screenH * share;
  // a standing figure is about 0.6 of her height wide at most
  return { x: screenW - height * 0.3 - 20, y: screenH - height * waist, height };
}

/** Resizes by a factor around a point (the pointer), so what is under it stays there. */
export function scaleAround(p: Placement, k: number, at: { x: number; y: number }): Placement {
  return { x: at.x + (p.x - at.x) * k, y: at.y + (p.y - at.y) * k, height: p.height * k };
}

export class Stage {
  private p: Placement;
  private interactive = false;
  private drag: { x: number; y: number; from: Placement } | null = null;

  constructor(
    private readonly engine: Engine & Required<Pick<Engine, 'place' | 'hit'>>,
    private readonly host: StageHost,
    initial: Placement,
    private readonly target: Pick<Window, 'addEventListener'> = window,
  ) {
    this.p = initial;
    engine.place(initial);
    host.onPlacement((p) => this.set(p, false));
    const t = this.target;
    // the mouse still moves over us while clicks go through: whether it is on her decides
    t.addEventListener('mousemove', (e) => this.move(e as MouseEvent));
    t.addEventListener('mousedown', (e) => {
      const m = e as MouseEvent;
      if (m.button === 0 && this.engine.hit(m.clientX, m.clientY)) this.drag = { x: m.clientX, y: m.clientY, from: this.p };
    });
    t.addEventListener('mouseup', () => {
      if (!this.drag) return;
      this.drag = null;
      this.host.savePlacement(this.p);
    });
    t.addEventListener('wheel', (e) => {
      const w = e as WheelEvent;
      if (!this.engine.hit(w.clientX, w.clientY)) return;
      this.set(scaleAround(this.p, w.deltaY < 0 ? 1.06 : 1 / 1.06, { x: w.clientX, y: w.clientY }), true);
    });
  }

  get placement(): Placement {
    return this.p;
  }

  private move(m: MouseEvent) {
    if (this.drag) {
      this.set({ ...this.drag.from, x: this.drag.from.x + m.clientX - this.drag.x, y: this.drag.from.y + m.clientY - this.drag.y }, false);
      return;
    }
    const on = this.engine.hit(m.clientX, m.clientY);
    if (on !== this.interactive) {
      this.interactive = on;
      this.host.setInteractive(on);
    }
  }

  private set(p: Placement, save: boolean) {
    this.p = p;
    this.engine.place(p);
    if (save) this.host.savePlacement(p);
  }
}
