# Local changes

The bundled `rolling-number.min.js` includes one local addition on top of
upstream commit `5acea33e5a16326f887f6c8966c3ddea029257e7`.

## `rollEasing: "linear"`

`createRollingNumber` and `createRollingText` accept
`rollEasing: "linear"`. The default remains `"spring"`. Linear mode advances a
wheel at constant speed so every intermediate face is equally visible.

Patch:

- `src/motion.ts` adds `linear(from, target, duration)`.
- `src/index.ts` adds `rollEasing?: "spring" | "linear"` to `MotionOptions` and
  uses `linear()` for changed wheels when requested.

`rolling-number.min.js` SHA256:
`b970b6600dd92ed80be1ba733a9ceedb7a4b8bfc02df60e621e39396cb7e4117`

Rebuild by applying the patch before running the esbuild command in
`rolling-number.README.md`. The stylesheet and license are unchanged.
