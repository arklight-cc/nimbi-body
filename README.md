# nimbi-body

The shared part of a body on screen: it connects to a running core's window (`docs/PROTOCOL.md` in the
kernel) with a token that needs only `observe`, turns her events into a pose every frame, and hands the pose
to an engine. It knows no model format; each engine is its own repository (`nimbi-vrm`, ...), and a
distribution chooses which ones it ships.

One `body.json` per model: what the model is, how each feeling looks on it, and how it moves (`motion`).
Movement suits a model, so it lives with it; to give another model the same manner, copy `motion`. The
window token is never in it (the file may be passed on): it is given at start (by the desktop, or after `#`
in the page's address for streaming software).

```json
{
  "engine": "vrm",
  "model": "models/her.vrm",
  "neutral": "neutral",
  "feelings": { "happy": { "expression": "happy" }, "smug": { "expression": "relaxed", "weight": 0.7 } },
  "motion": {
    "idle": { "sway": 1.2, "swaySec": 5 },
    "listening": { "nodChance": 0.6, "tilt": 3 },
    "byFeeling": { "deflated": { "headDown": 6 } }
  }
}
```

Every `motion` value and what it means is in `src/config.ts` (defaults there). What the pose does:

- The mouth follows `speech.level` (quick to open, slower to close); the head moves with her voice and nods
  at the end of a sentence now and then.
- The expression fades to the look of `body.feeling`; a feeling can change the movement too (`byFeeling`).
- The eyes blink every 2 to 6 seconds, rest half shut when drowsy (`body.state`), stay shut asleep; they jump
  a little now and then, and look away while she thinks (after the owner finished, before she speaks).
- Listening, the head tilts and nods now and then, and nods when they stop.
- She sways, moves her weight now and then, breathes; asleep, the head drops and she barely moves; away, she
  is not shown.

Movement has reasons and timing (her voice, their turn, her thinking); the random wander under it is only a
floor. Recorded idle motions and gestures (`gestures`) come later, as files the model's owner provides.

An engine implements `Engine` (`src/engine.ts`): `load(model)`, `expressions()`, `update(pose, dtMs)`,
`dispose()`.

Models are the user's own; nimbi ships none. Whether a model may be used this way is for its own terms to say.

A module of nimbi. It depends only on the kernel (`@arklight/nimbi-kernel`, for types and the tests), which
is expected next to this folder (`../nimbi-kernel`) during development.

```
pnpm install
pnpm test
```

## License

nimbi-body is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General
Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option)
any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the
implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE).

If you run a changed version for others to use over a network (a bot, a service), you must offer them its source
(the license's section 13).
