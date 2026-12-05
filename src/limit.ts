/**
 * How the turns meet the model's own limits (body.json `limits`, in the pose's degrees, and `softLimit`): eased
 * into a limit, by name or by a formula written out, so the model never stops them flat. Here, not in an
 * engine, so every engine gets the same and none needs the formula reader.
 */
import type { BodyConfig } from './config.ts';
import type { Pose, Turn } from './engine.ts';
import { formula } from './expr.ts';

/** A limit each way, in the pose's degrees: [least, most]. */
export type Limit = [number, number];
export type TurnLimits = Partial<Record<keyof Turn, Limit>>;

/**
 * Towards a limit softly: as it is up to `knee` of the way, then easing into the limit (no flat stop where the
 * model would clamp it).
 */
export const soft = (v: number, lim: number, knee = 0.6): number => {
  const a = Math.abs(v);
  if (lim <= 0 || a <= knee * lim) return v;
  const k = knee * lim;
  return Math.sign(v) * (k + (lim - k) * Math.tanh((a - k) / (lim - k)));
};

/** One turn by the settings' softLimit, within [least, most] (each side its own); `name` as "body.yaw" (fromFor). */
export function limitTurn(v: number, l: Limit | undefined, how: BodyConfig['softLimit'], name?: string): number {
  if (!l || !how || how.curve === 'clamp') return v;
  const lim = v >= 0 ? l[1] : -l[0];
  if (!(lim > 0)) return v;
  if (how.curve === 'tanh' && 'from' in how) return soft(v, lim, (name && 'fromFor' in how && how.fromFor?.[name]) || how.from);
  return Math.sign(v) * lim * formula(how.curve)(Math.abs(v) / lim);
}

/** The pose with its head and body turns eased into the settings' limits (as it is without them). */
export function limitPose(p: Pose, cfg: Pick<BodyConfig, 'limits' | 'softLimit'>): Pose {
  if (!cfg.limits || !cfg.softLimit || cfg.softLimit.curve === 'clamp') return p;
  const turn = (t: Turn, l: TurnLimits | undefined, part: string): Turn =>
    l ? { yaw: limitTurn(t.yaw, l.yaw, cfg.softLimit, `${part}.yaw`), pitch: limitTurn(t.pitch, l.pitch, cfg.softLimit, `${part}.pitch`), roll: limitTurn(t.roll, l.roll, cfg.softLimit, `${part}.roll`) } : t;
  return { ...p, head: turn(p.head, cfg.limits.head, 'head'), body: turn(p.body, cfg.limits.body, 'body') };
}
