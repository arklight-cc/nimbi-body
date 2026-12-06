/**
 * A body's settings: one body.json per model (the GUI edits it later). What the model is, how each feeling
 * looks on it, and how it moves (`motion`): movement suits a model, so it lives with it; to give another model
 * the same manner, copy `motion`. The token is never in it (the file may be passed on): it is given at start.
 */

import { CURVE_FORMULAS, CURVE_NAMES, defaultCurves, type SwingCurves, type SwingSettings } from './swing.ts';
import { expectAt, formula } from './expr.ts';
import type { TurnLimits } from './limit.ts';

export type FeelingLook = { expression: string; weight?: number };

/** How a feeling changes the movement (on top of the rest). */
export type FeelingMotion = {
  /** How far she swings x this. */
  sway?: number;
  /** The head lowered (degrees; negative: raised). */
  headDown?: number;
  /** The head tilted (degrees). */
  tilt?: number;
  /** The head turned away (degrees; to her left positive), as when sulking. */
  turn?: number;
  /** The arms' swing with her voice x this (livelier when glad). */
  lively?: number;
  /** How quickly she swings x this. */
  tempo?: number;
};

/** The swing axes (motion.swing.<axis>). */
export const SWING_AXES = ['lean', 'neck', 'turn', 'nod', 'bob', 'sway'] as const;
export type SwingAxis = (typeof SWING_AXES)[number];

/** The eyes resting on you and looking away now and then (motion.gaze.quietGlance, talkGlance). */
export type Glance = { centre: number; upDown: number; awaySec: [number, number]; centreSec?: [number, number]; awayFrom?: number };

export interface Motion {
  /** How long a change of expression takes (ms). */
  feelingFadeMs: number;
  /** speech.level x gain, opened quickly (attackMs) and closed more slowly (releaseMs). */
  mouth: { gain: number; attackMs: number; releaseMs: number };
  /** A blink every [min, max] seconds at random; how long it closes, stays shut and opens (ms). */
  /** `withTurn`: the chance she blinks as her head turns at least `turnDeg` or her eyes go away and back (people blink as they look elsewhere). */
  blink: { everySec: [number, number]; closeMs: number; holdMs: number; openMs: number; withTurn: number; turnDeg: number };
  /** Breaths a minute (slower asleep). */
  breath: { perMinute: number; asleepPerMinute: number };
  /** How closed the lids rest when drowsy (0 to 1). */
  drowsyLids: number;
  /**
   * How she moves, measured (2026-11-29) from a stream of an AI VTuber the owner chose, every 0.1 s over ten
   * minutes on the stream's fixed frame: six axes, each swinging back and forth across a middle that drifts,
   * each swing its own size and length, at a nearly even speed, now and then a moment's pause (src/swing.ts).
   * `lean`: how far the head is over to a side of her chest (degrees, the line from chest to head; her
   * shoulders stay nearly level: checked 2026-11-30, the chest hardly turns with it); `neck`: the head's own tilt
   * on top of it; `turn` and `nod`: the head's turn and nod (degrees); `bob` and `sway`: the whole avatar up and
   * down and across (head widths, `whole.headWidth`). `tiltWithLean`: the neck bends with the body, so the head tilts this x the lean as well (on the
   * stream the head's tilt went with the lean, 0.82; `neck` is only what it does on its own). `turnWithLean`:
   * the face turns this x the lean as well
   * (measured against it). `cornerSec` rounds the turns; `ease` (0 to 1) slows her into the end of a swing and out of its start. `leanTo`: where the lean goes: `body` x it bends the
   * upper body (the model's own body tilt, from the hips), `whole` x it turns the whole avatar about
   * `whole.pivot` (0 by default: turning her whole looked too much and not natural).
   * Not speaking she swings less (`quiet`: size and slowness), asleep much less. `quiet.byAxis` sets one axis's
   * size while quiet apart from the rest (e.g. `{ "neck": 1.25 }`: her head tilts more while quiet though she
   * moves less otherwise; 1 is its size while speaking).
   */
  swing: {
    lean: SwingSettings;
    neck: SwingSettings;
    turn: SwingSettings;
    nod: SwingSettings;
    bob: SwingSettings;
    sway: SwingSettings;
    cornerSec: number;
    ease: number;
    /** Past the end of a swing by this much of it, and back over settleSec (0: none). */
    overshoot: number;
    settleSec: number;
    /**
     * The body follows the head a moment later (motion tips for 2D avatars: head and body at once looks robotic):
     * `sec` the lag (0.02 or less: none), `yaw` how much of the head's turn the body turns too; the whole avatar
     * (`leanTo.whole`) follows the body `wholeSec` later still: head, upper body, all of her, in that order.
     */
    /** `pitch`: how much of the head's nods the upper body bends forward and back too (0: none). */
    follow: { sec: number; yaw: number; wholeSec: number; pitch: number };
    /** Her weight shifts slowly as well: the lean's middle drifts by `deg` over about `sec` (irregular, not a rhythm). */
    drift: { deg: number; sec: number };
    turnWithLean: number;
    tiltWithLean: number;
    /**
     * The head as one motion: it tilts `tilt` x its turn at once (degrees per degree; on the owner's video 1 the
     * tilt left after the lean went against the turn, r -0.91), and nods `nod` x its turn as it will be
     * `nodLeadSec` later (the nod a little ahead of the turn there, r +0.36 at 0.33 s), so the head's path is a
     * loop, not a line. Left out: none.
     */
    withTurn?: { tilt: number; nod: number; nodLeadSec: number };
    /** The whole avatar slides a little with the lean, the same way: head widths per degree (the stream's chest: 0.003). */
    slideWithLean: number;
    leanTo: { whole: number; body: number };
    /** The nod smoothed over this (seconds; 0.02 or less: not smoothed), the way `curves.follow` says. */
    pitchSmoothSec: number;
    /**
     * Which formula each part uses, by name (swing.ts SHAPES and SwingCurves): written in the settings so a
     * saved one keeps its formulas as new ones are added. Left out: the ones of 2026-12-02 (`defaultCurves`).
     */
    curves: SwingCurves;
    quiet: { size: number; slow: number; byAxis?: Partial<Record<SwingAxis, number>> };
    asleep: { size: number; slow: number };
  };
  /**
   * Arms (-1 down to 1 up, 0 resting) and shoulders (0 to 1, raised): a little drift of their own (`drift`,
   * a turn about every `everySec`), a swing with each stressed word (`beat`), the shoulders with each breath.
   */
  arms: { drift: number; everySec: number; beat: number; decayMs: number; chance: number; minGapMs: number; spring: { hz: number; damping: number } };
  shoulders: { breath: number; beat: number };
  /**
   * Her head moves with her voice (heads go with stressed words: Munhall et al. 2004): on a stressed word, with
   * `chance`, a small nod down of `nodDeg` over `ms`, and the lean sets off if she was staying; `minGapMs` apart.
   */
  accent: { chance: number; nodDeg: number; ms: number; minGapMs: number };
  /**
   * The whole avatar in its frame: it turns (with `swing.leanTo.whole`) about `pivot` of the way down the
   * frame's middle (0: top, 1: bottom), and `headWidth` is her head's width as a share of the
   * frame's height (for `bob` and `sway`; 0: the whole avatar does not move up, down or across).
   */
  whole: { pivot: number; headWidth: number };
  /**
   * The eyes jump (saccades) every [min, max] seconds by up to `saccade` (of the way to the edge); while she
   * thinks (after the owner finished, before she speaks) she looks away with chance lookAwayThinking, by `away`.
   */
  /**
   * `contact` (0 to 1): how much the eyes stay on you while the head drifts (they turn back against it, as
   * people keep eye contact; `contactDeg`: the head's turn the eyes can fully make up for); `quietContact`: the
   * same while she is not speaking (left out: as `contact`), so her eyes can be freer then; `quietSaccade`: the
   * eyes' jumps while she is not speaking (left out: as `saccade`). `centreBias` (1 or more, left out: 1): how
   * much the jumps keep near the middle; each lands at saccade x r^centreBias of the way out, r even from 0 to 1,
   * so 1 is even and 2 lands within half the range three times in four, now and then out to the edge. Not
   * during a glance aside or while thinking.
   *
   * `quietGlance` (left out: none), while she is not speaking: the eyes rest on you and look away now and then.
   * Across and up and down jump together, as one move. Each jump goes back to the middle with chance `centre`
   * (held `centreSec`, left out: saccadeEverySec), or away (held `awaySec`): across by quietSaccade, and up or down
   * too only with chance `upDown`; how far across: evenly from `awayFrom` of the way to the edge (left out: as
   * centreBias says, which already keeps near the middle what the jumps back to it keep there); up and down: as
   * centreBias says.
   *
   * `talkGlance` (left out: none, the eyes' own jumps across and up and down apart): the same while she speaks,
   * by `saccade`.
   */
  gaze: { saccadeEverySec: [number, number]; saccade: number; lookAwayThinking: number; away: number; contact: number; quietContact?: number; quietSaccade?: number; centreBias?: number; contactDeg: number; quietGlance?: Glance; talkGlance?: Glance };
  /**
   * A quick turn aside, held (as on video 1): every `everySec` [min, max] seconds the head turns `deg` [min, max]
   * degrees to a side in `turnSec` (an S curve starting and ending gently), stays `holdSec` [min, max] and comes back the same way. The eyes
   * go with the head: gaze.contact does not turn them back against it, only `contact` (0 to 1) of it. The head's
   * own turning swings ease down by `calm` (0 to 1) while it is over. The upper body follows it as it follows
   * the head's other turns (swing.follow). Awake, not while thinking. Off with deg [0, 0].
   */
  snap: { everySec: [number, number]; deg: [number, number]; turnSec: number; holdSec: [number, number]; contact: number; calm: number };
  /** Listening: a nod when they stop with chance nodChance, and now and then while they go on; the head tilted. */
  listening: { nodChance: number; nodEverySec: [number, number]; tilt: number };
  /** A nod: how deep (degrees) and how long (ms). */
  nod: { deg: number; ms: number };
  /** The head lowered when drowsy and asleep (degrees). */
  drowsyHeadDown: number;
  asleepHeadDown: number;
  /**
   * Not speaking (listening, thinking, quiet), the head a little lower (degrees); she counts as speaking until
   * `quietAfterMs` after her voice stops, so it does not bob between words.
   */
  quietHeadDown: number;
  quietAfterMs: number;
  /** By the character's feeling words. */
  byFeeling: Record<string, FeelingMotion>;
}

/** "clamp", "tanh" from a share, or a formula of x (how far the turn is, x its limit) to how far it goes (x its limit). */
/** `fromFor` ("tanh" only): another `from` for some turns, by "head.yaw", "body.yaw" and so on. */
export type SoftLimit = { curve: 'clamp' } | { curve: 'tanh'; from: number; fromFor?: Record<string, number> } | { curve: string };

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
  /**
   * How turns meet the model's own limits, for engines whose models have limits. `curve` names the formula, so a
   * saved setting keeps moving the same way when new ones are added: "tanh" eases in from `from` of the way to the
   * limit (0 to 1; e.g. 0.6), "clamp" stops them flat at it (the model's own way), or a formula of x written out
   * (how far the turn is, 1 its limit, to how far it goes, 1 the limit; it must give 0 at 0), e.g.
   * "min(x, 0.6 + 0.4*tanh(max(0, x-0.6)/0.4))", the same as "tanh" from 0.6. Left out: "clamp".
   */
  softLimit?: SoftLimit;
  /**
   * The model's own limits for the head's and the body's turns, in the pose's degrees, [least, most] each
   * (Hiyori: the head 30 each way, the body 10). softLimit eases the turns into them; left out, none.
   */
  limits?: { head?: TurnLimits; body?: TurnLimits };
}

export const defaultMotion: Motion = {
  feelingFadeMs: 300,
  mouth: { gain: 4, attackMs: 40, releaseMs: 120 },
  // people blink about every 2 to 6 seconds; a blink lasts about 0.2 s
  blink: { everySec: [2, 6], closeMs: 60, holdMs: 40, openMs: 100, withTurn: 0.5, turnDeg: 5 },
  breath: { perMinute: 15, asleepPerMinute: 10 },
  drowsyLids: 0.5,
  // measured on the reference stream (see swing above); the generator's settings that give back its numbers
  swing: {
    lean: { reach: 4.4, reachSpread: 0.6, sec: 0.4, secSpread: 0.9, link: 0.6, centre: 3.8, centreKeep: 0.2, pause: 0.22 },
    // the head's own tilt beyond the lean (the stream's tilt less the lean: sd 4.5)
    neck: { reach: 2.7, reachSpread: 0.65, sec: 0.32, secSpread: 0.9, link: 0.6, centre: 3.1, centreKeep: 0.5, pause: 0.16 },
    turn: { reach: 1.8, reachSpread: 0.7, sec: 0.24, secSpread: 0.6, link: 0.7, centre: 7.6, centreKeep: 0.6, pause: 0.12 },
    nod: { reach: 1.8, reachSpread: 0.7, sec: 0.2, secSpread: 0.65, link: 0.3, centre: 4.6, centreKeep: 0.4, pause: 0.1 },
    // up and down: slow and small (2026-11-30, the owner: too sudden; the stream's quick bob was mostly the ribbons' own swing)
    bob: { reach: 0.025, reachSpread: 0.5, sec: 0.9, secSpread: 0.5, link: 0.4, centre: 0.015, centreKeep: 0.3, pause: 0.3 },
    // the whole avatar does not slide across by itself (2026-11-30, the owner: it slid against her bending), only a
    // little with her lean (slideWithLean). Give it a reach to have it.
    sway: { reach: 0, reachSpread: 0.6, sec: 0.42, secSpread: 0.9, link: 0.5, centre: 0, centreKeep: 0, pause: 0.2 },
    // turns rounded over 0.15 s (2026-11-30, the owner: jerky; at 0.02 s she started and stopped at once)
    cornerSec: 0.15,
    // slowing into the end of a swing, staying, then out the other way, as a spring settles (2026-11-30, the owner)
    ease: 0.8,
    // a little past the end and back (2026-11-30, the owner asked to try what the motion tips for 2D avatars say)
    overshoot: 0.08,
    settleSec: 0.3,
    // head, then the upper body 0.15 s later, then the whole of her another 0.15 s later (2026-11-30, the owner)
    follow: { sec: 0.15, yaw: 0.65, wholeSec: 0.15, pitch: 0 },
    drift: { deg: 1.5, sec: 25 },
    turnWithLean: -0.5,
    tiltWithLean: 1,
    slideWithLean: 0.003,
    leanTo: { whole: 0.4, body: 1 },
    pitchSmoothSec: 0.08,
    curves: defaultCurves,
    // not speaking, she moves less (2026-11-30, the owner: like the second character of the game stream, who
    // moved 1.2 to 1.45 times as much while speaking)
    quiet: { size: 0.78, slow: 1.15 },
    asleep: { size: 0.3, slow: 1.5 },
  },
  gaze: { saccadeEverySec: [0.5, 2.5], saccade: 0.08, lookAwayThinking: 0.6, away: 0.5, contact: 0, contactDeg: 30 },
  // off unless the settings give it degrees; video 1: about every 3 s, in 0.2 to 0.3 s, held 1 to 1.5 s
  snap: { everySec: [2, 4], deg: [0, 0], turnSec: 0.25, holdSec: [1, 1.5], contact: 0.15, calm: 0 },
  listening: { nodChance: 0.6, nodEverySec: [2, 5], tilt: 3 },
  nod: { deg: 8, ms: 450 },
  drowsyHeadDown: 6,
  asleepHeadDown: 15,
  // that character also held her head a little lower while she listened or nobody spoke
  quietHeadDown: 5,
  quietAfterMs: 800,
  arms: { drift: 0.1, everySec: 6, beat: 0.3, decayMs: 600, chance: 0.4, minGapMs: 700, spring: { hz: 1.2, damping: 0.8 } },
  shoulders: { breath: 0.2, beat: 0.3 },
  accent: { chance: 0.5, nodDeg: 2.5, ms: 350, minGapMs: 600 },
  whole: { pivot: 1, headWidth: 0 },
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
    ...(raw.softLimit !== undefined ? { softLimit: raw.softLimit as SoftLimit } : {}),
    ...(raw.limits !== undefined ? { limits: raw.limits as BodyConfig['limits'] } : {}),
  };
  if (cfg.limits !== undefined) {
    if (!isObj(cfg.limits)) throw new Error('limits wants { "head": { "yaw": [-30, 30], ... }, "body": { ... } }');
    for (const [part, turns] of Object.entries(cfg.limits)) {
      if (part !== 'head' && part !== 'body') throw new Error(`limits.${part}: only head and body`);
      if (!isObj(turns)) throw new Error(`limits.${part} wants { "yaw": [-30, 30], ... }`);
      for (const [axis, l] of Object.entries(turns)) {
        if (!['yaw', 'pitch', 'roll'].includes(axis)) throw new Error(`limits.${part}.${axis}: only yaw, pitch and roll`);
        if (!Array.isArray(l) || l.length !== 2 || !(typeof l[0] === 'number' && typeof l[1] === 'number' && l[0] <= 0 && l[1] >= 0)) throw new Error(`limits.${part}.${axis} wants [least, most] (least 0 or below, most 0 or above)`);
      }
    }
  }
  const sl = cfg.softLimit as Record<string, unknown> | undefined;
  if (sl !== undefined) {
    if (!isObj(sl) || typeof sl.curve !== 'string') throw new Error('softLimit wants { "curve": "tanh", "from": 0.6 }, { "curve": "clamp" } or { "curve": "<a formula of x>" }');
    if (sl.curve !== 'clamp' && sl.curve !== 'tanh') {
      try {
        formula(sl.curve);
      } catch (e) {
        throw new Error(`softLimit.curve wants "tanh", "clamp" or a formula of x: ${(e as Error).message}`);
      }
      expectAt(sl.curve, 0, 0, 'softLimit.curve');
    }
    if (sl.curve === 'tanh' && !(typeof sl.from === 'number' && sl.from > 0 && sl.from < 1)) throw new Error('softLimit.from wants a share between 0 and 1 (e.g. 0.6)');
    if (sl.fromFor !== undefined) {
      if (sl.curve !== 'tanh' || !isObj(sl.fromFor)) throw new Error('softLimit.fromFor goes with "tanh": { "body.yaw": 0.5, ... }');
      for (const [k, v] of Object.entries(sl.fromFor)) {
        if (!/^(head|body)\.(yaw|pitch|roll)$/.test(k)) throw new Error(`softLimit.fromFor.${k}: name a turn as "head.yaw", "body.roll" and so on`);
        if (!(typeof v === 'number' && v > 0 && v < 1)) throw new Error(`softLimit.fromFor.${k} wants a share between 0 and 1`);
      }
    }
  }
  for (const [f, look] of Object.entries(cfg.feelings)) if (!isObj(look) || typeof look.expression !== 'string') throw new Error(`feelings.${f} wants { "expression": "<the model's name>" }`);
  const m = cfg.motion;
  range(m.blink.everySec, 'motion.blink.everySec');
  range(m.gaze.saccadeEverySec, 'motion.gaze.saccadeEverySec');
  if (m.gaze.quietSaccade !== undefined && !(m.gaze.quietSaccade >= 0 && m.gaze.quietSaccade <= 1)) throw new Error('motion.gaze.quietSaccade wants a share, 0 to 1');
  if (m.gaze.centreBias !== undefined && !(m.gaze.centreBias >= 1 && m.gaze.centreBias <= 5)) throw new Error('motion.gaze.centreBias wants 1 to 5');
  for (const name of ['quietGlance', 'talkGlance'] as const) {
    const qg = m.gaze[name];
    if (qg === undefined) continue;
    if (!isObj(qg) || !(qg.centre >= 0 && qg.centre <= 1) || !(qg.upDown >= 0 && qg.upDown <= 1)) throw new Error(`motion.gaze.${name} wants { "centre": 0 to 1, "upDown": 0 to 1, "awaySec": [min, max] }`);
    range(qg.awaySec, `motion.gaze.${name}.awaySec`);
    if (qg.centreSec !== undefined) range(qg.centreSec, `motion.gaze.${name}.centreSec`);
    if (qg.awayFrom !== undefined && !(qg.awayFrom >= 0 && qg.awayFrom <= 1)) throw new Error(`motion.gaze.${name}.awayFrom wants a share, 0 to 1`);
  }
  if (m.gaze.quietContact !== undefined && !(m.gaze.quietContact >= 0 && m.gaze.quietContact <= 1)) throw new Error('motion.gaze.quietContact wants a share, 0 to 1');
  range(m.listening.nodEverySec, 'motion.listening.nodEverySec');
  const sn = m.snap;
  range(sn.everySec, 'motion.snap.everySec');
  range(sn.holdSec, 'motion.snap.holdSec');
  if (!(Array.isArray(sn.deg) && sn.deg.length === 2 && sn.deg[0] >= 0 && sn.deg[1] >= sn.deg[0] && sn.deg[1] <= 45)) throw new Error('motion.snap.deg wants [min, max] degrees, 0 to 45');
  if (!(sn.turnSec > 0 && sn.turnSec <= 2)) throw new Error('motion.snap.turnSec wants seconds above 0, at most 2');
  if (!(sn.contact >= 0 && sn.contact <= 1)) throw new Error('motion.snap.contact wants a share, 0 to 1');
  if (!(sn.calm >= 0 && sn.calm <= 1)) throw new Error('motion.snap.calm wants a share, 0 to 1');
  for (const k of ['lean', 'neck', 'turn', 'nod', 'bob', 'sway'] as const) {
    const w = m.swing[k];
    for (const f of ['reach', 'reachSpread', 'sec', 'secSpread', 'link', 'centre', 'centreKeep', 'pause'] as const) if (typeof w[f] !== 'number' || !(w[f] >= 0)) throw new Error(`motion.swing.${k}.${f} wants a number, 0 or more`);
    if (!(w.sec > 0)) throw new Error(`motion.swing.${k}.sec wants seconds above 0`);
  }
  if (!(m.swing.cornerSec > 0)) throw new Error('motion.swing.cornerSec wants seconds above 0');
  const wt = m.swing.withTurn;
  if (wt !== undefined && !(isObj(wt) && Math.abs(wt.tilt) <= 2 && Math.abs(wt.nod) <= 2 && wt.nodLeadSec >= 0 && wt.nodLeadSec <= 1)) throw new Error('motion.swing.withTurn wants { "tilt": -2 to 2, "nod": -2 to 2, "nodLeadSec": 0 to 1 }');
  for (const [k, names] of Object.entries(CURVE_NAMES)) {
    const v = (m.swing.curves as Record<string, unknown>)[k];
    if (names.includes(v as string)) continue;
    const ends = CURVE_FORMULAS[k as keyof SwingCurves];
    if (!ends || typeof v !== 'string') throw new Error(`motion.swing.curves.${k} wants one of: ${names.join(', ')}`);
    try {
      formula(v);
    } catch (e) {
      throw new Error(`motion.swing.curves.${k} wants one of ${names.join(', ')}, or a formula of x: ${(e as Error).message}`);
    }
    expectAt(v, 0, ends[0], `motion.swing.curves.${k}`);
    expectAt(v, 1, ends[1], `motion.swing.curves.${k}`);
  }
  const by = m.swing.quiet.byAxis;
  if (by !== undefined) {
    if (!isObj(by)) throw new Error('motion.swing.quiet.byAxis wants { "neck": 1.25, ... }');
    for (const [k, v] of Object.entries(by)) {
      if (!(SWING_AXES as readonly string[]).includes(k)) throw new Error(`motion.swing.quiet.byAxis.${k}: no such axis (${SWING_AXES.join(', ')})`);
      if (typeof v !== 'number' || !(v >= 0)) throw new Error(`motion.swing.quiet.byAxis.${k} wants a size, 0 or more (1: as while speaking)`);
    }
  }
  for (const k of Object.keys(m.swing.curves)) if (!(k in CURVE_NAMES)) throw new Error(`motion.swing.curves.${k}: no such part (${Object.keys(CURVE_NAMES).join(', ')})`);
  return cfg;
}
