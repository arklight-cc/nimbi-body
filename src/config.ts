/**
 * A body's settings: one body.json per model (the GUI edits it later). What the model is, how each feeling
 * looks on it, and how it moves (`motion`): movement suits a model, so it lives with it; to give another model
 * the same manner, copy `motion`. The token is never in it (the file may be passed on): it is given at start.
 */

export type FeelingLook = { expression: string; weight?: number };

/** How a feeling changes the movement (on top of the rest). */
export type FeelingMotion = {
  /** How far her poses go x this. */
  sway?: number;
  /** The head lowered (degrees; negative: raised). */
  headDown?: number;
  /** The head tilted (degrees). */
  tilt?: number;
  /** The head turned away (degrees; to her left positive), as when sulking. */
  turn?: number;
  /** Beats with her voice x this (bouncier when glad). */
  lively?: number;
  /** How often her pose changes x this. */
  tempo?: number;
};

export interface Motion {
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
  /**
   * Poses (2026-11-29, from clips of an AI VTuber looked at frame by frame): the head is always on its way to a
   * pose, never swinging past (`hz`: how quickly it gets there; about 0.9 takes some 0.7 s), and a new pose
   * comes every `everySec` [min, max] seconds while she speaks, listens, or nobody talks, so she flows from
   * one to the next; a little `drift` (degrees) on top. `head`: the furthest pose (degrees), all of it while she speaks,
   * `quiet` of it when nobody talks (listening: halfway). `centre`: the chance a new pose faces you nearly
   * straight; `flip`: the chance a tilt goes over to the other side (else the same side, deeper or shallower). The body leans the same way, `body` of the
   * head's turn, more slowly (`bodyHz`).
   */
  pose: {
    everySec: { speaking: [number, number]; listening: [number, number]; quiet: [number, number] };
    hz: number;
    head: { yaw: number; pitch: number; roll: number };
    quiet: number;
    centre: number;
    flip: number;
    body: { yaw: number; pitch: number; roll: number };
    bodyHz: number;
    drift: number;
  };
  /**
   * Arms (-1 down to 1 up, 0 resting) and shoulders (0 to 1, raised): a little drift of their own (`drift`,
   * a turn about every `everySec`), a swing with each stressed word (`beat`), the shoulders with each breath.
   */
  arms: { drift: number; everySec: number; beat: number; decayMs: number; chance: number; minGapMs: number; spring: { hz: number; damping: number } };
  shoulders: { breath: number; beat: number };
  /**
   * The whole avatar follows the body a little in its frame: tilted by `roll` x the body's tilt and moved
   * across by `x` (of the frame's height per degree of it), about `pivot` of the way down the frame's middle
   * (0: top, 1: bottom). All 0: it stays put.
   */
  whole: { roll: number; x: number; pivot: number };
  /**
   * The eyes jump (saccades) every [min, max] seconds by up to `saccade` (of the way to the edge); while she
   * thinks (after the owner finished, before she speaks) she looks away with chance lookAwayThinking, by `away`.
   */
  /**
   * `contact` (0 to 1): how much the eyes stay on you while the head drifts (they turn back against it, as
   * people keep eye contact; `contactDeg`: the head's turn the eyes can fully make up for). Not during a glance
   * aside or while thinking.
   */
  gaze: { saccadeEverySec: [number, number]; saccade: number; lookAwayThinking: number; away: number; contact: number; contactDeg: number };
  /** Speaking: the head moves with her voice (degrees at full level), and nods at the end of a sentence with chance. */
  speaking: { headGain: number; nodAtBreaks: number };
  /** Listening: a nod when they stop with chance nodChance, and now and then while they go on; the head tilted. */
  listening: { nodChance: number; nodEverySec: [number, number]; tilt: number };
  /** A nod: how deep (degrees) and how long (ms). */
  nod: { deg: number; ms: number };
  /** The head lowered when drowsy and asleep (degrees). */
  drowsyHeadDown: number;
  asleepHeadDown: number;
  /**
   * Beats with her voice: each rise in her voice (a stressed word) nudges the head a little, more the louder
   * (degrees at full level, any direction for yaw and roll, mostly down for pitch); at most one each minGapMs.
   */
  beats: { yaw: number; pitch: number; roll: number; minGapMs: number; decayMs: number };
  /** Now and then, when nobody is talking, she glances aside: head and eyes, every [min, max] s with chance, held for a while. */
  glance: { everySec: [number, number]; chance: number; yaw: [number, number]; holdSec: [number, number] };
  /** By the character's feeling words. */
  byFeeling: Record<string, FeelingMotion>;
}

export interface BodyConfig {
  /** The core's window. */
  window: { url: string };
  /** Which engine, and the model it loads. */
  engine: string;
  model: string;
  /** The character's feeling words to the model's expressions. A feeling not listed shows `neutral`. */
  feelings: Record<string, FeelingLook>;
  /** The expression for no feeling (empty: none). */
  neutral: string;
  /** Gestures by name, for later (the files are the model's). */
  gestures: Record<string, { file: string }>;
  motion: Motion;
  /**
   * How she is framed in her window, for engines that frame by zoom: zoom x the height that fits her whole,
   * top: where the top of the model is, as a share of the height (each engine reads what it can).
   */
  frame?: { zoom?: number; top?: number };
}

export const defaultMotion: Motion = {
  feelingFadeMs: 300,
  mouth: { gain: 4, attackMs: 40, releaseMs: 120 },
  // people blink about every 2 to 6 seconds; a blink lasts about 0.2 s
  blink: { everySec: [2, 6], closeMs: 60, holdMs: 40, openMs: 100 },
  breath: { perMinute: 15, asleepPerMinute: 10 },
  drowsyLids: 0.5,
  pose: {
    everySec: { speaking: [0.5, 1.3], listening: [0.7, 1.6], quiet: [0.8, 1.9] },
    hz: 0.9,
    head: { yaw: 10, pitch: 5, roll: 12 },
    quiet: 0.6,
    centre: 0.3,
    flip: 0.3,
    body: { yaw: 0.3, pitch: 0.3, roll: 0.35 },
    bodyHz: 0.6,
    drift: 1.5,
  },
  gaze: { saccadeEverySec: [0.5, 2.5], saccade: 0.08, lookAwayThinking: 0.6, away: 0.5, contact: 0, contactDeg: 30 },
  speaking: { headGain: 6, nodAtBreaks: 0.5 },
  listening: { nodChance: 0.6, nodEverySec: [2, 5], tilt: 3 },
  nod: { deg: 8, ms: 450 },
  drowsyHeadDown: 6,
  asleepHeadDown: 15,
  beats: { yaw: 2, pitch: 3, roll: 2, minGapMs: 180, decayMs: 250 },
  glance: { everySec: [4, 10], chance: 0.5, yaw: [10, 22], holdSec: [1, 3] },
  arms: { drift: 0.1, everySec: 6, beat: 0.3, decayMs: 600, chance: 0.4, minGapMs: 700, spring: { hz: 1.2, damping: 0.8 } },
  shoulders: { breath: 0.2, beat: 0.3 },
  whole: { roll: 0, x: 0, pivot: 1 },
  byFeeling: {},
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Objects merged key by key (arrays and values replaced). */
function merge<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return (over === undefined ? base : over) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(out[k]) && isObj(v) && k !== 'byFeeling' ? merge(out[k], v) : v;
  return out as T;
}

const range = (r: unknown, path: string) => {
  if (!Array.isArray(r) || r.length !== 2 || !(r[0] > 0) || !(r[1] >= r[0])) throw new Error(`${path} wants [min, max] seconds, min above 0`);
};

/** The settings with defaults filled in. Throws, naming the key, when something needed is missing or wrong. */
export function parseConfig(raw: unknown): BodyConfig {
  if (!isObj(raw)) throw new Error('the body settings are not an object');
  for (const k of ['engine', 'model'] as const) if (typeof raw[k] !== 'string' || !raw[k]) throw new Error(`${k} is needed`);
  if (isObj(raw.window) && 'token' in raw.window) throw new Error('window.token does not go in the settings (they may be passed on); it is given at start');
  const cfg: BodyConfig = {
    window: { url: 'ws://127.0.0.1:7461', ...(isObj(raw.window) ? raw.window : {}) } as BodyConfig['window'],
    engine: raw.engine as string,
    model: raw.model as string,
    feelings: (isObj(raw.feelings) ? raw.feelings : {}) as BodyConfig['feelings'],
    neutral: typeof raw.neutral === 'string' ? raw.neutral : '',
    gestures: (isObj(raw.gestures) ? raw.gestures : {}) as BodyConfig['gestures'],
    motion: merge(defaultMotion, raw.motion),
    ...(isObj(raw.frame) ? { frame: raw.frame as BodyConfig['frame'] } : {}),
  };
  for (const [f, look] of Object.entries(cfg.feelings)) if (!isObj(look) || typeof look.expression !== 'string') throw new Error(`feelings.${f} wants { "expression": "<the model's name>" }`);
  const m = cfg.motion;
  range(m.blink.everySec, 'motion.blink.everySec');
  range(m.gaze.saccadeEverySec, 'motion.gaze.saccadeEverySec');
  range(m.listening.nodEverySec, 'motion.listening.nodEverySec');
  range(m.glance.everySec, 'motion.glance.everySec');
  range(m.glance.holdSec, 'motion.glance.holdSec');
  for (const k of ['speaking', 'listening', 'quiet'] as const) range(m.pose.everySec[k], `motion.pose.everySec.${k}`);
  if (!(m.pose.hz > 0) || !(m.pose.bodyHz > 0)) throw new Error('motion.pose wants hz and bodyHz above 0');
  return cfg;
}
