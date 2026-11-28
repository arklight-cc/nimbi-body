# nimbi-body

The shared part of a body on screen: it connects to a running core's window (`docs/PROTOCOL.md` in the
kernel) with a token that needs only `observe`, turns her events into a pose every frame, and hands the pose
to an engine. It knows no model format; each engine is its own repository (`nimbi-body-vrm`, ...), and a
distribution chooses which ones it ships.

- The mouth follows `speech.level` (quick to open, slower to close).
- The expression fades to the look of `body.feeling`; which expression each feeling is, is the body's
  settings (`feelings`), since the names are the model's own.
- The eyes blink every 2 to 6 seconds, rest half shut when drowsy (`body.state`), and stay shut asleep;
  away, she is not shown.
- `listening` while the owner speaks; breathing goes on.

Settings (one JSON object; defaults in `src/config.ts`):

```json
{
  "window": { "url": "ws://127.0.0.1:7461", "token": "..." },
  "engine": "vrm",
  "model": "models/her.vrm",
  "neutral": "neutral",
  "feelings": { "happy": { "expression": "happy" }, "smug": { "expression": "relaxed", "weight": 0.7 } }
}
```

An engine implements `Engine` (`src/engine.ts`): `load(model)`, `expressions()`, `update(pose, dtMs)`,
`dispose()`.

Models are the user's own; nimbi ships none. Whether a model may be used this way is for its own terms to say.

A module of nimbi. It depends only on the kernel (`@arklight/nimbi-kernel`, for types and the tests), which
is expected next to this folder (`../nimbi-kernel`) during development.

```
pnpm install
pnpm test
```
