/**
 * What an engine (one model format: VRM, PNG, ...) does. nimbi-body says how she should look now (a pose,
 * every frame); the engine turns that into its format's parameters and draws. It knows nothing of the window,
 * the character or the settings.
 */
import type { BodyState } from '@arklight/nimbi-kernel';

export interface Pose {
  /** How open the mouth is, 0 to 1. */
  mouth: number;
  /** Expressions by the model's own names, 0 to 1 each (during a change, the old one fading and the new one rising). */
  expressions: Readonly<Record<string, number>>;
  /** How closed the eyes are, 0 (open) to 1 (shut): blinking, drowsy lids, sleep. */
  eyesClosed: number;
  /** Breathing, 0 to 1 and back (in and out). */
  breath: number;
  state: BodyState;
  /** The owner is speaking (she is listening). */
  listening: boolean;
  /** She is speaking. */
  speaking: boolean;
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
}

/** Makes an engine to draw into a place (a canvas, a folder of images, ...) the engine knows. */
export type EngineFactory = (target: unknown) => Engine;
