# Folding Box Maker: notes for working on it

- `lib/box-net.cjs`: styles build panels (polygons with a parent and a fold angle); shared edges become folds, the
  rest cuts (`classify`), chained into loops. `fold()` folds the panels in 3D for the preview and the tests.
- `lib/box-layout.cjs`: nets on the sheet (shelves, turn to fit, copies); `strokes()` in sheet coordinates.
- `lib/box-gcode.cjs`: the four heads. Folds first, inside cuts, outlines last. The knife writes the tip path and runs
  `DragKnife.process` (lib/drag-knife.cjs, the Drag Knife plugin's, copied unchanged).
- `config.html` runs inline in ncSender: `.scripts/inline.cjs` copies unit-input, clipper-lib and lib/*.cjs between
  BEGIN/END markers; `npm test` fails when a copy is stale.
- G-code rules: 79 characters, ASCII, no `! ? ~`; G21 throughout; Grbl, grblHAL and FluidNC.
- Release: bump manifest.json and package.json, CHANGELOG "Unreleased" to `## <version>: <words>`, tag `v<version>`
  (release.yml builds, publishes, announces on Discord when the secret exists). Only when the user asks.
