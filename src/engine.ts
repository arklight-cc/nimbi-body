/**
 * What an engine (one model format: VRM, PNG, ...) does. nimbi-body says how she should look now (a pose,
 * every frame); the engine turns that into its format's bones and parameters and draws. It knows nothing of
 * the window, the character or the settings.
 */
import type { BodyState } from '@arklight/nimbi-kernel';

/** Turns in degrees: yaw (positive: to her left), pitch (positive: down), roll (positive: tilted to her left). */
export type Turn = { yaw: number; pitch: number; roll: number };

export interface Pose {
  /** How open the mouth is, 0 to 1. */
  mouth: number;
  /** Expressions by the model's own names, 0 to 1 each (during a change, the old one fading and the new one rising). */
  expressions: Readonly<Record<string, number>>;
  /** How closed the eyes are, 0 (open) to 1 (shut): blinking, drowsy lids, sleep. */
  eyesClosed: number;
  /** Where the eyes look, -1 to 1 each way (x positive: to her left, as seen facing her: your right; y positive: up). */
  gaze: { x: number; y: number };
  head: Turn;
  /** The upper body (swaying, moving her weight). */
  body: Turn;
  /** Arms: -1 (down) to 1 (up), 0 resting, each side. */
  arms: { left: number; right: number };
  /** Shoulders raised, 0 to 1. */
  shoulders: number;
  /** Breathing, 0 to 1 and back (in and out). */
  breath: number;
  state: BodyState;
  /** The owner is speaking (she is listening). */
  listening: boolean;
  /** She is speaking. */
  speaking: boolean;
  /** After the owner finished and before she speaks. */
  thinking: boolean;
  /** Whether she is there to be seen (not when away). */
  visible: boolean;
}

export interface Engine {
  /** Loads a model: a path or URL the engine understands. */
  load(model: string): Promise<void>;
  /** The expression names the loaded model has (for the settings, to map feelings to). */
  expressions(): string[];
  /** Shows the pose (called every frame). dtMs: since the last call. */
  update(pose: Pose, dtMs: number): void;
  dispose(): void;
  /**
   * Where she stands in the canvas (for a stage over the whole screen): engines that can place her take it,
   * and from then on keep her there instead of fitting her to the canvas.
   */
  place?(p: Placement): void;
  /** Whether a point of the canvas (CSS pixels) is on her (for letting clicks through everywhere else). */
  hit?(x: number, y: number): boolean;
}

/** Where she stands: the middle of her (x) and the top of her (y), and her whole height, in CSS pixels. */
export type Placement = { x: number; y: number; height: number };

/** Makes an engine to draw into a place (a canvas, a folder of images, ...) the engine knows. */
export type EngineFactory = (target: unknown) => Engine;
