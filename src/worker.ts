/**
 * The body's own thread in the core (module.ts): the events in, a pose out about `fps` times a second, each
 * after the time that really went by. A thread of its own, so the core being busy does not hold her still.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { parseConfig } from './config.ts';
import { limitPose } from './limit.ts';
import { Signals, type BodyEvent } from './signals.ts';

export type ToWorker = { type: 'event'; e: BodyEvent } | { type: 'offline' };

const port = parentPort!;
const { settings, fps } = workerData as { settings: unknown; fps: number };
const cfg = parseConfig(settings);
const signals = new Signals(cfg);

port.on('message', (m: ToWorker) => {
  if (m.type === 'event') signals.apply(m.e);
  else signals.offline();
});

const every = 1000 / fps;
let last = performance.now();
let next = last + every;
const frame = () => {
  const now = performance.now();
  port.postMessage(limitPose(signals.tick(now - last), cfg));
  last = now;
  next += every;
  // behind by more than a frame (a pause): start again from now, no catching up
  if (next < now) next = now + every;
  setTimeout(frame, Math.max(0, next - performance.now()));
};
setTimeout(frame, every);
