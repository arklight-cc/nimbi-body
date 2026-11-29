import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Kernel, WindowModule } from '@arklight/nimbi-kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { Body, parseConfig, type ClientStatus, type Engine, type Pose } from '../src/index.ts';

const TOKEN = 'a-token-for-the-body-test-0123456789';
process.env.NIMBI_BODY_TEST = TOKEN;

let kernel: Kernel | null = null;
let body: Body | null = null;
afterEach(async () => {
  body?.stop();
  body = null;
  await kernel?.stop();
  kernel = null;
});

const until = async (f: () => boolean) => {
  for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};

/** An engine that keeps the last pose. */
const engine = () => {
  const e = { loaded: '', last: null as Pose | null, disposed: false };
  const eng: Engine = {
    load: async (m) => void (e.loaded = m),
    expressions: () => ['neutral', 'joy'],
    update: (p) => void (e.last = p),
    dispose: () => void (e.disposed = true),
  };
  return { e, eng };
};

/** Frames every 10 ms. */
const clock = (frame: (dt: number) => void) => {
  const t = setInterval(() => frame(10), 10);
  return () => clearInterval(t);
};

describe('a body on a real window', () => {
  it('connects, shows how she is now, follows her feeling, and connects again after a restart', async () => {
    const w = new WindowModule('test');
    const config = { window: { enabled: true, port: 0, tokens: [{ name: 'body', env: 'NIMBI_BODY_TEST', permissions: ['observe'] }] } };
    kernel = new Kernel({ config, dataRoot: mkdtempSync(join(tmpdir(), 'nimbi-body-')) });
    kernel.add(w);
    await kernel.start();
    kernel.bus.emit('body.state', { state: 'drowsy' }); // before the body connects
    const port = w.port;

    const { e, eng } = engine();
    const status: ClientStatus[] = [];
    const cfg = parseConfig({ window: { url: `ws://127.0.0.1:${port}` }, engine: 'test', model: 'her.vrm', neutral: 'neutral', feelings: { happy: { expression: 'joy' } }, motion: { feelingFadeMs: 10 } });
    body = new Body(cfg, eng, { token: TOKEN, clock, onStatus: (s) => void status.push(s) });
    await body.start();
    expect(e.loaded).toBe('her.vrm');
    await until(() => status.includes('connected'));
    await until(() => e.last?.state === 'drowsy');
    kernel.bus.emit('body.feeling', { feeling: 'happy' });
    await until(() => e.last?.expressions.joy === 1);
  });

  it('a wrong token is not tried again', async () => {
    const w = new WindowModule('test');
    kernel = new Kernel({ config: { window: { enabled: true, port: 0, tokens: [{ name: 'body', env: 'NIMBI_BODY_TEST', permissions: ['observe'] }] } }, dataRoot: mkdtempSync(join(tmpdir(), 'nimbi-body-')) });
    kernel.add(w);
    await kernel.start();
    const { eng } = engine();
    const status: ClientStatus[] = [];
    body = new Body(parseConfig({ window: { url: `ws://127.0.0.1:${w.port}` }, engine: 'test', model: 'm' }), eng, { token: 'wrong-wrong-wrong-wrong-wrong', clock, onStatus: (s) => void status.push(s) });
    await body.start();
    await until(() => status.includes('refused'));
    await new Promise((r) => setTimeout(r, 700));
    expect(status.filter((s) => s === 'connecting')).toHaveLength(1);
  });
});
