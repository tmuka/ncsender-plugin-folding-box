# Folding Box Maker: plan

A new ncSender plugin that makes custom-sized cardboard and paper boxes. You give the box's size and the material's
thickness. It draws the flat, unfolded box (the "net") and writes G-code that cuts it out and marks or scores the
fold lines, with a laser, a drag knife, an end mill, or a pen.

- Name: **Folding Box Maker**, id `com.tmuka.folding-box`, repo and folder `ncsender-plugin-folding-box`
  (tmuka/ncsender-plugin-folding-box, public).
- Status: plan only (2026-11-27).

**The user's decisions (2026-11-27):**
- **Name:** Folding Box Maker.
- **Repo:** public.
- **First style:** the regular slotted carton.
- **Tools in M1:** pen, laser and drag knife; the end mill later.
- **Materials:** all three (paper, paperboard and corrugated), so presets for each.
- **Creasing:** no creasing tool yet, but open to one (see 4.1).
- **Joint:** tape by default; a glue tab is an option (see 3).
- License: GPL-3.0, since it copies GPL-3.0 code from Drag Knife, Carved Box and ncCut2D.

## 1. What exists, and what to reuse

No existing plugin makes folded boxes. Carved Box carves a box out of a wooden board, and BoxJoints makes joints for
wooden boxes.

| Source | What we take | How |
| --- | --- | --- |
| Carved Box | The plugin's layout: `manifest.json` (category `gcode-generator`, `toolMenu`, `clientOnly`), `lib/*.cjs` files that work as browser globals and in node, `.scripts/inline.cjs` (copies the lib files into `config.html` between BEGIN/END markers; `--check` fails a stale copy), `.scripts/build.sh`, `test.yml`, the tag-driven `release.yml` (with Discord), `node --test`, the inline SVG preview with a full-window button, and the outside-to-inside size conversion (`outsideInput`) | Copy |
| Drag Knife `lib/drag-knife.cjs` | Blade offset, swivel at corners, lead-in into sharp corners, ramps: `DragKnife.process(text, settings)` rewrites G-code written for the blade tip | Copy the file unchanged and inline it. Folding Box Maker writes the tip path, then runs `process()` on it |
| Laser Toolbox `lib/laser-tests.cjs`, `lib/laser-setup.cjs` | Power as S (`ltS`, % of `$30`/`$31`), M4 only, start and end blocks (`ltStart`/`ltEnd`), air assist and module power outputs (`ltOutput`: M7/M8/aux), S0 rapids (`ltBurn`), passes with an optional Z step, and laser checks (`$32`, Pro's `laserMode`/`laserSpindle`, `setupChecks`) | Copy the functions we need, with a note naming the source (keep them in step by hand) |
| ncCut2D `src/core/clip.js`, `geom.js`, `paths.js` | Kerf offset by the bit's radius (clipper-lib), `depthLevels`, `rampAndLap`, `makeTabs`/`tabSpots`, cut ordering. It is end mill only: no laser, knife or pen output | Learn from it. A box net is made of rectangles and simple polygons, so an offset of straight segments with mitred corners (and round outer corners for an end mill) is enough. We don't need clipper-lib |
| QuickCut | Straight entry for a pen, drag knife or laser (`straightEntry`, `toolSpins`), `penMaxPlunge` (the tool's Max plunge), the comment rules (`comment()`, 79 characters, ASCII, no `! ? ~`), `toolChangeLine`, safe Z (`G53 G0 Z<safeZHeight>`; `$SAFEZ` once PR #58 is in), the tool picker (`/api/tools`, `bitToolInfo`, probes dropped) and the firmware reads (`$110`–`$112`, `$120`/`$121`, `$130`–`$132`, `$22`/`$23` for where the travel starts) | Learn from it and copy small helpers |
| `ncsender-unit-input` v0.1.5 | Unit fields (mm, in, fractions, math, decimal comma), `wireUnitFields` | Pin it as a devDependency (`github:tmuka/ncsender-unit-input#v0.1.5`), inline `dist/unit-input.global.js` as Drag Knife does |
| `ncsender-feeds` v0.1.1 | `startingFeeds` for the end mill only (cardboard isn't one of its materials) | Pin it if the end mill needs it. Otherwise use a small table of our own for paper and board (see 5.3) |
| Test kit | `openLocal`, `audit`, `testzip.py`, `install.sh`, `pi.sh`; WORKING.md's G-code and release rules | Use it |

## 2. Box styles, simplest first

Sizes follow FEFCO (corrugated) and ECMA (folding carton) style codes, so users can look a style up.

1. **Regular slotted carton (RSC, FEFCO 0201).** Four side panels in a row (L, W, L, W) plus a glue tab, and top and
   bottom flaps of half the width, so the long flaps meet in the middle. It's the plainest net and the commonest box.
   **Build it first.**
2. **Tray with lid / telescope (FEFCO 0300 family, e.g. 0320 base + lid).** Two trays: one for the base and one
   slightly bigger for the lid (inside = base outside + clearance). Each tray is a base panel with four walls and
   corner flaps that glue or tuck. It's simple and very useful.
3. **Reverse tuck end (ECMA A20) / straight tuck end (ECMA A15).** The common folding-carton box: four panels, a glue
   tab, tuck flaps with locking slits and dust flaps. It needs small rounded and slanted cuts (tuck shoulders, dust flap
   bevels). This is the style for thin paperboard.
4. **Mailer (roll end tuck front, FEFCO 0427).** One piece with double side walls, a hinged lid, and a front tuck with
   ears. It's the most complex net: many folds, some folded twice. Build it last.

Each style is a function, `net(style, inputs) -> { panels, segments, labels }`, so new styles plug in without
touching the tool output.

## 3. Inputs

- **Size:** Length, Width, Height, with a switch for **Inside** or **Outside** (as Carved Box does). Inside is the
  default, since you usually size a box for what goes in it.
- **Material thickness (t)** (the "caliper"). Presets to start from: printer paper 0.1 mm, cardstock 0.3 mm,
  paperboard or cereal-box board 0.5 mm, chipboard 1–2 mm, single-wall corrugated E/B/C flute 1.6/3/4 mm, double wall
  7 mm. A value typed in wins over a preset.
- **Fold allowance.** Each fold makes the panels on its outside wider by about t. Rules to start from, to be checked
  against test folds:
  - A wall panel, between folds or score to score, is inside + t.
  - The depth between the top and bottom flap folds is H + 2t on an RSC (the flaps lie over each other) and H + t on a
    tray.
  - Flap height on an RSC is (W + t) / 2, so the flaps meet. A small gap setting (default 0) lets them leave a gap.
  - A lid that slides over a base (telescope) gets a clearance (default t + 0.5 mm).
  - An advanced setting "allowance per fold, in t" (default 1) lets users tune it for their material.
- **Joint:** **Tape** (the default) or a **glue tab**.
  - With tape, the last panel's edge meets the first, and tape covers the seam.
  - A glue tab (the "manufacturer's joint") is a strip on the end of the last panel, glued or stapled inside the first.
    It is standard on factory-made RSCs, since a glued tab is stronger and squarer than tape. For a box made by hand,
    tape is quicker.
  - Glue tab width: default 15 mm for paper, 30–35 mm for corrugated; taper angle default 15°.
- **Flute direction** (corrugated only): flutes run along the height (the strong way) by default; the net turns to
  match the sheet's flutes.
- **Units** through `ncsender-unit-input`: fractions, math and inch or mm, following ncSender's units setting.

## 4. Lines

Each segment of the net has a kind:

- **cut:** the outline, slots, notches, and the locking slits of tucks.
- **fold:** where a panel bends. Each fold has a direction, mountain or valley (seen from the printed side); most
  folds on these styles go one way.
- **perf (optional):** a tear strip or a dashed line.

How a fold is made depends on the tool and the material. The user picks the **Fold method**, offered per tool:

| Tool | Thin paper / cardstock | Paperboard / chipboard | Corrugated |
| --- | --- | --- | --- |
| Laser | Dashed cut (e.g. 3 mm on, 2 mm off, full power) or a low-power line | Low-power line (part depth), or dashed | Low-power line that cuts the top liner only |
| Drag knife | Dashed through cut | Score: blade at part depth (e.g. 40% of t) | Score of the top liner at part depth, or a crease (below) |
| End mill | Not useful (too thin) | V-bit or small end mill groove, part depth | V-groove (a V-bit at 90 deg or less) part depth, so it folds flat |
| Pen | Mark the fold for hand folding (the cleanest result on thin stock) | Mark | Mark |
| Crease (non-spinning) | - | A round tip pressed into the board along the fold with the spindle off: a pen-type tool with a ball tip, or a ball end mill that isn't spinning | Same (best fold, no cut fibres) |

### 4.1 Creasing without a creasing tool

A crease (pressed, not cut) gives the cleanest fold in paperboard and corrugated, because it doesn't cut fibres or the
liner. Options, cheapest first:
- **A ball-tip embossing stylus** (3–5 mm ball, sold for paper crafts) in the pen holder. The spring holder sets the
  pressure. On paperboard it gives a good crease.
- **A smooth round rod** (a 6 mm steel dowel or the shank of a broken bit, end rounded) held in the collet with the
  **spindle off**, pressed about 30–50% of t into the board. On corrugated it crushes a fold line like a creasing rule.
- **A creasing wheel** (a small bearing on a pin, 3D-printed holder) in the pen holder: the best for long folds in
  corrugated. It rolls rather than drags.

The dialog offers **Crease** as a fold method for the pen head, with a "crease depth" setting. Until the user has one
of these tools, M1's defaults are a **Mark** (pen) for paper and paperboard and a **Score** (drag knife, part depth)
for corrugated.

The order the lines run in matters, so the sheet stays put and a mark or score lines up with the cut:

1. Fold lines (mark, score, crease or dashed) and every inside cut (slits, hand holes).
2. Then the outer outline, last, so the net doesn't come loose while anything else is still being cut. With the
   laser and the drag knife this needs no tabs; with the end mill there are tabs on the outline (5.3).
3. With two tools (a pen for the folds, then a knife for the cut), the folds run first, then the tool change (`M6 T`
   when the tool changer has both) or a pause (`M0` with a comment saying which tool to fit), then the cut.

Folds and cuts each get their own pass list and their own Z: a fold is never a full-depth cut.

## 5. Tool output

One writer, `lib/box-gcode.cjs`, takes the net's segments (already placed on the sheet) and a **Head**:
`laser | knife | endmill | pen`. Arcs are written as G2/G3 (a line-plus-arc segment model, like Carved Box's
`box-shape.cjs`).

### 5.1 Laser
- `M4` (dynamic power) only, `S` as % of `$30`/`$31`, `S0` on every rapid. Air assist on the output the user picks
  (M7, M8 or aux).
- Separate Cut and Fold settings: power, feed, passes, and an optional Z step per pass.
- Z0 is the sheet's top. The program cuts at the focus Z the user sets (Laser Toolbox's `focusZ`).
- Checks: refuse when grblHAL `$32` isn't 1 or ncSender Pro's `laserMode` is off, and say which. This uses Laser
  Toolbox's `setupChecks`.
- Safety in the header: power, passes, and "never leave a laser on cardboard unattended". The dialog says the same.

### 5.2 Drag knife
- Write the blade tip's path. Cuts and scores are separate strokes with their own depths (score at part depth). Then
  run `DragKnife.process()` (copied, unchanged) for the blade offset, the swivel at corners and the lead-in. Its
  settings come from the tool's entry or are typed in, as in the Drag Knife plugin.
- No spindle (`M3`/`M5`), straight entry, Z capped at the tool's Max plunge (`flute_length`), as QuickCut's
  `penMaxPlunge` does.

### 5.3 End mill
- Kerf: the outline is offset out by the bit's radius and inside cuts are offset in. Inside corners stay as sharp
  as the bit allows, outside corners are rounded.
- Depth passes (`depthLevels`), a short ramp in on the line (`rampAndLap`), and tabs on the outline (from ncCut2D's
  `makeTabs`): thin sheets lift easily.
- A Total Depth just past the thickness, into a **sacrificial board** (the dialog says so).
- Feeds: a short table of our own for paper and board, since `startingFeeds` has no cardboard. Corrugated cuts best
  with a small single-flute bit at high feed and low RPM.
- A V-bit groove for folds (its depth sets the groove's width).

### 5.4 Pen
- Z up/down only, no spindle, Z down = the tool's Max plunge (or a typed "pen down" Z), slow plunge feed.
- Used either alone, to mark folds (or the whole net, to cut by hand), or before another tool (section 4 step 3).

### 5.5 Every program
- The header comments say the style, the inside and outside size, t, the tool and fold method, and the sheet size.
- Safe Z between strokes uses QuickCut's helpers.
- Lines are 79 characters or fewer, printable ASCII, with no `!`, `?` or `~`. Use only G-code that Grbl, grblHAL and
  FluidNC all take: G0/G1/G2/G3, G4, G17, G20/G21, G53 G0, G90, G94, M0, M3/M4/M5, M6 T, M7/M8/M9, M30.

## 6. Placement and nesting

- **Sheet size** (W × H) and a **margin**. X0 Y0 is a corner of the sheet, picked with QuickCut-style origin buttons.
- **MVP:** one net, placed at the margin, turned 90° when it fits better (or to follow the flute direction).
- **Later:** **Copies** in a grid (rows × columns, a gap), then a simple shelf nesting of several nets. A program
  that is bigger than the sheet, or than the machine's travel (`$130`/`$131` from where the travel starts), is refused
  at the field, as QuickCut's travel check does.

## 7. Preview

- The flat net in SVG: cuts solid, folds dashed (mountain and valley in two colours), glue tab hatched, the panel
  sizes as dimensions, the sheet outline, and X0 Y0. It updates as you type.
- A **folded view** (later milestone): a simple 3D box drawn in isometric SVG from the same panels, the flaps animating
  closed. It shows the box at a glance and catches wrong fold allowances. No WebGL.
- The full-window button and zoom, as in Carved Box and QuickCut.

## 8. Code layout

```
manifest.json         com.tmuka.folding-box, gcode-generator, toolMenu "Folding Box Maker"
config.html           the dialog; lib files inlined between BEGIN/END markers
lib/box-net.cjs       styles -> panels and segments (cut / fold / perf), inside->outside, allowances
lib/box-layout.cjs    placement on the sheet, rotation, copies, travel check
lib/box-gcode.cjs     the writer: heads (laser, knife, end mill, pen), fold methods, line order, header/footer
lib/drag-knife.cjs    copied from Drag Knife, unchanged
.scripts/inline.cjs   copied from Drag Knife (also inlines ncsender-unit-input)
.scripts/build.sh     copied from Carved Box
.github/workflows     test.yml + release.yml (tag v*, version check, Discord when the secret exists)
tests/*.test.cjs      node --test
docs/PLAN.md          this file
CLAUDE.md, .claude/CLAUDE.md   public and local notes
```

## 9. Tests

- **Geometry:**
  - every style's outline is one closed loop with no crossing;
  - each fold line ends on the outline or on another fold;
  - panel sizes equal the inputs plus the allowances (inside and outside);
  - the flaps meet (RSC);
  - the lid's inside is the base's outside plus the clearance.
- **A paper fold model:** fold the net's panels about their fold lines (in a test, not the UI) and check that the box's
  inside comes out at L × W × H.
- **Every tool:**
  - laser: M4 only, S0 on every rapid, no Z move with power on, passes counted;
  - knife: output equals `DragKnife.process` of the tip path; no M3;
  - end mill: the outline offset by r, tabs present, depth passes, no plunge deeper than Total Depth;
  - pen: only Z up/down, no spindle;
  - two-tool programs: the M6 or M0 sits between the folds and the cut;
  - folds always run before the outline.
- **G-code rules:** every line is 79 characters or fewer, ASCII, with no `! ? ~`. mm and inch give the same box.
- **Inline copies:** `inline.cjs --check` passes.
- **Dialog:** the harness at 1920 × 1174, every style and tool, mm and in, `audit`, no page errors.
- Mutation-check new tests (break the code, see them fail).

## 10. Milestones

1. **M0, scaffold:** copy Carved Box's layout, the manifest, an empty dialog, CI, the harness running.
2. **M1, MVP: RSC with the pen, laser and drag knife.**
   - Inside/outside size, thickness, glue tab or tape.
   - The SVG preview.
   - Fold methods: mark, dashed, score, low-power line.
   - One net on a sheet, with the travel check.
   - Test build on the Pi; the user cuts paper and a box from corrugated.
3. **M2, tray with lid (telescope).** Two nets in one program, the lid's clearance.
4. **M3, end mill:** kerf, tabs, passes, V-groove folds, a feeds table for board.
5. **M4, tuck end boxes (reverse and straight):** tuck slits, dust flap bevels, small rounded corners.
6. **M5, layout:** copies in a grid and a shelf nest; the sheet's flute direction.
7. **M6, folded 3D preview, the mailer box,** then a Help page and the README with photos.

A release happens after M1 or M2, at the user's word. Then a registry PR, once.

## 11. Risks

- **Fold allowance varies by material.** Mitigation: the "allowance per fold" setting, plus a **calibration strip**
  program (a strip with three folds and its size printed in the header) to fold and measure.
- **A laser on cardboard can start a fire.** Air assist, low passes, and a warning in the dialog and the header.
  Refuse when laser mode is off.
- **A drag knife crushes corrugated** and needs a blade longer than the board. The dialog says so, and the score depth
  is capped at the tool's Max plunge.
- **Hold-down:** paper lifts. Use tabs (end mill), a vacuum table or tape. The outline runs last.
- **Pen Z:** a spring-loaded pen holder needs a "pen down" Z that doesn't drag. This is set per tool.
- **Copied code drifts:** `drag-knife.cjs` is an exact copy with a test that compares it with the Drag Knife repo's
  latest tag. The laser helpers note their source.

## 12. Open questions for the user

Answered on 2026-11-27 (see the top). Still open:
1. Which creasing option to try (4.1), once M1's fold methods work.
2. The laser's settings for cardboard (power, feed, passes): found by test cuts on the machine. Laser Toolbox's test
   patterns can help.
