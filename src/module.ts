/**
 * The body as a module of the core (like the brain): it follows the core's events and works out how she should
 * look, on a thread of its own, and sends it as `body.pose` about `fps` times a second. Engines (a page with
 * a model in it) follow `body.pose` through the window and only draw: nothing of this runs with a model's SDK.
 *
 *   [body]
 *   settings = "C:/.../hiyori.body.json"   # the body's settings (or NIMBI_BODY_SETTINGS, which the desktop sets)
 *   fps = 60
 *
 * In the core's config, the package is this file (not the package's main, which pages load):
 *   packages = [".../nimbi-body/src/module.ts"]  and  modules = ["body"]
 */
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { matches, parseSection, tsxExecArgv, z, type ModuleCatalog, type ModuleContext, type NimbiModule } from '@arklight/nimbi-kernel';
import { BODY_EVENTS } from './client.ts';
import { parseConfig } from './config.ts';
import type { Pose } from './engine.ts';
import type { ToWorker } from './worker.ts';

declare module '@arklight/nimbi-kernel' {
  interface NimbiEvents {
    /** How she looks now (nimbi-body's Pose), about `[body] fps` times a second. */
    'body.pose': Pose;
  }
}

export const SETTINGS_ENV = 'NIMBI_BODY_SETTINGS';

const bodySectionSchema = z.object({
  settings: z.string().optional(),
  fps: z.number().min(10).max(120).default(60),
});

export class BodyModule implements NimbiModule {
  readonly id = 'body';
  readonly provides = [] as const;
  readonly needs = [] as const;
  private worker: Worker | null = null;
  private offAny: (() => void) | null = null;

  async start(ctx: ModuleContext): Promise<void> {
    const cfg = parseSection(bodySectionSchema, ctx.config, 'body');
    const file = cfg.settings ?? process.env[SETTINGS_ENV];
    if (!file) throw new Error(`[body] settings is not set (nor ${SETTINGS_ENV}): the body's settings file (body.json)`);
    const settings = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    parseConfig(settings); // wrong settings: said here, not in the thread
    const w = new Worker(new URL('./worker.ts', import.meta.url), { workerData: { settings, fps: cfg.fps }, execArgv: tsxExecArgv() });
    this.worker = w;
    w.on('message', (pose: Pose) => ctx.bus.emit('body.pose', pose));
    w.on('error', (e) => ctx.log.error(`body: ${e.message}`));
    const send = (m: ToWorker) => w.postMessage(m);
    this.offAny = ctx.bus.onAny((name, data) => {
      if (name !== 'body.pose' && matches(BODY_EVENTS, name)) send({ type: 'event', e: { name, data: plain(data) } });
    });
    ctx.log.info(`body: ${file} at ${cfg.fps} frames a second`);
  }

  async stop(): Promise<void> {
    this.offAny?.();
    this.offAny = null;
    await this.worker?.terminate();
    this.worker = null;
  }
}

/** An event's data as the thread can take it (sound and other binary data left out, as the window does). */
function plain(data: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(data ?? null, (_k, v: unknown) => (ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? undefined : v)));
  } catch {
    return null;
  }
}

export const nimbiModules: ModuleCatalog = { body: () => new BodyModule() };
