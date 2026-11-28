/**
 * A body's settings (one JSON file; the GUI edits it later). How each feeling looks is here, not in the
 * persona: the names of expressions are the model's own.
 */

export type FeelingLook = { expression: string; weight?: number };

export interface BodyConfig {
  /** The core's window, and the token (a body needs only observe). */
  window: { url: string; token: string };
  /** Which engine, and the model it loads. */
  engine: string;
  model: string;
  /** The character's feeling words to the model's expressions. A feeling not listed shows `neutral`. */
  feelings: Record<string, FeelingLook>;
  /** The expression for no feeling (empty: none). */
  neutral: string;
  /** How long a change of expression takes (ms). */
  feelingFadeMs: number;
  /** speech.level x gain, opened quickly (attackMs) and closed more slowly (releaseMs). */
  mouth: { gain: number; attackMs: number; releaseMs: number };
  /** A blink every [min, max] seconds at random; how long it closes, stays shut and opens (ms). */
  blink: { everySec: [number, number]; closeMs: number; holdMs: number; openMs: number };
  /** Breaths a minute (slower asleep). */
  breath: { perMinute: number; asleepPerMinute: number };
  /** How closed the lids rest when drowsy (0 to 1). */
  drowsyLids: number;
}

export const DEFAULTS: Omit<BodyConfig, 'window' | 'engine' | 'model'> = {
  feelings: {},
  neutral: '',
  feelingFadeMs: 300,
  mouth: { gain: 4, attackMs: 40, releaseMs: 120 },
  // people blink about every 2 to 6 seconds; a blink lasts about 0.2 s
  blink: { everySec: [2, 6], closeMs: 60, holdMs: 40, openMs: 100 },
  breath: { perMinute: 15, asleepPerMinute: 10 },
  drowsyLids: 0.5,
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The settings with defaults filled in. Throws, naming the key, when something needed is missing or wrong. */
export function parseConfig(raw: unknown): BodyConfig {
  if (!isObj(raw)) throw new Error('the body settings are not an object');
  const w = raw.window;
  if (!isObj(w) || typeof w.url !== 'string' || typeof w.token !== 'string') throw new Error('window.url and window.token are needed');
  for (const k of ['engine', 'model'] as const) if (typeof raw[k] !== 'string' || !raw[k]) throw new Error(`${k} is needed`);
  const merged = { ...DEFAULTS, ...raw } as BodyConfig;
  for (const k of ['mouth', 'blink', 'breath'] as const) merged[k] = { ...DEFAULTS[k], ...(isObj(raw[k]) ? raw[k] : {}) } as never;
  const [lo, hi] = merged.blink.everySec;
  if (!(lo > 0 && hi >= lo)) throw new Error('blink.everySec wants [min, max] seconds, min above 0');
  for (const [f, look] of Object.entries(merged.feelings)) if (!isObj(look) || typeof look.expression !== 'string') throw new Error(`feelings.${f} wants { "expression": "<the model's name>" }`);
  return merged;
}
