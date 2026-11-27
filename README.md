# Folding Box Maker

An [ncSender](https://github.com/siganberg/ncSender) plugin that makes custom-sized cardboard and paper boxes. Give the
box's inside (or outside) size and the material's thickness; it draws the flat box on your sheet, shows it folded,
and writes G-code that cuts it out and marks, scores, creases, dashes or grooves the fold lines, with a **pen**, a
**laser**, a **drag knife** or an **end mill**.

## Boxes

| Style | What it is |
| --- | --- |
| Regular slotted carton (FEFCO 0201) | The plain shipping box: four walls in a row, flaps top and bottom that meet in the middle |
| Tray (FEFCO 0300 family) | A base with four walls, corner flaps with a glue tab joint |
| Tray with lid | A tray and a lid that slides over it with a clearance; a lid as tall as the tray makes a telescope box |
| Reverse tuck end (ECMA A20) | A folding carton: tuck flaps top (back) and bottom (front), dust flaps |
| Straight tuck end (ECMA A15) | The same, both tucks on the back |
| Mailer (FEFCO 0427 style) | One piece: double side and front walls locking into the base, a hinged lid with a front tuck |

- **Joint:** tape (the default; the last wall meets the first and tape covers the seam) or a glue tab.
- **Material:** presets from paper (0.1 mm) to double-wall corrugated (7 mm). Each fold makes the panels on its outside
  about one thickness wider: **Allowance per Fold** (in thicknesses, default 1) sets that. Fold a test piece and tune it.
- **Flap Slot:** the gap between flaps (auto: twice the thickness, at least 1 mm; with an end mill, at least the bit).

## Tools and folds

- **Pen:** draws every line; folds can be marked, dashed, or **creased** (a round tip pressed in: an embossing stylus in
  the pen holder, or a creasing wheel). No spindle.
- **Laser:** M4 (dynamic power), S0 on every rapid, power as a % of Max Power (S), passes, air assist on M7 or M8,
  a focus Z and an optional Z step per pass. Folds as a low-power line or dashed. Refused while grblHAL's laser mode
  (`$32`) is off. **Never leave a laser alone while it cuts cardboard or paper.**
- **Drag knife:** the blade tip's path, run through the Drag Knife plugin's processor (blade offset, swivels at
  corners, ramps), with your saved Drag Knife settings when that plugin is installed. Folds are scored partway in.
- **End mill:** the outline cut outside by the bit's radius, depth passes, holding tabs on the last pass, into a
  sacrificial board. Folds as a shallow groove (a V-bit folds flattest) or dashed.
- **Mark the folds with the pen first** (laser, knife, end mill): the pen draws the folds, then the program pauses (M0)
  to fit the cutting tool, or changes tools (M6) with a tool changer.

Folds and inside cuts run first and each net's outline last, so the net stays put.

## Sheet

X0 Y0 is the sheet's front left corner, Z0 its top. Nets are nested by their real outlines, not their boxes: each goes
as far to the front and left as it fits, turned whichever way interlocks best (or only 0/180 or 90/270 degrees, to
keep corrugated flutes one way), Gap apart. Ask for a number of copies, or **Fill the sheet**; the dialog says how much
of the sheet the nets cover. With an end mill the gap and margin are kept at least the bit wide. A layout that doesn't
fit the sheet or the machine's travel is refused.

## Programs

G21 (mm) throughout, lines of 79 characters or fewer, plain ASCII, no `!`, `?` or `~`: they run on Grbl, grblHAL and
FluidNC.

## Development

`npm install`, then `npm test` (it checks the libraries copied into `config.html` too; `npm run inline` updates them).
`npm run build` makes the install zip. The plan is in [docs/PLAN.md](docs/PLAN.md).

License: GPL-3.0. `lib/drag-knife.cjs` is the Drag Knife plugin's (GPL-3.0); clipper-lib is Angus Johnson's (Boost).
