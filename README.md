# Folding Box Maker

An [ncSender](https://github.com/siganberg/ncSender) plugin that makes custom-sized cardboard and paper boxes. Give the
box's inside (or outside) size and the material's thickness; it draws the flat box on your sheet, shows it folding up
in an animated 3D preview, and writes G-code that cuts it out and marks, scores, creases, dashes or grooves the fold lines, with a **pen**, a
**laser**, a **drag knife** or an **end mill**.

![The dialog: a carton with lettering, hand holes and a tear strip](docs/images/carton.png)

## Boxes

| Style | What it is |
| --- | --- |
| Regular slotted carton (FEFCO 0201) | The plain shipping box: four walls in a row, flaps top and bottom that meet in the middle |
| Tray (FEFCO 0300 family) | A base with four walls, corner flaps with a glue tab joint |
| Tray with lid | A tray and a lid that slides over it with a clearance; a lid as tall as the tray makes a telescope box |
| Reverse tuck end (ECMA A20) | A folding carton: tuck flaps top (back) and bottom (front), dust flaps |
| Straight tuck end (ECMA A15) | The same, both tucks on the back |
| Mailer (FEFCO 0427 style) | One piece: double side and front walls locking into the base, a hinged lid with a front tuck |
| Half slotted carton (FEFCO 0200) | A slotted carton with bottom flaps only: an open top, for a separate lid |
| Full overlap carton (FEFCO 0203) | The long flaps are the full width and overlap: stronger |
| Snap-lock bottom carton | A tuck top; the bottom snaps shut, the front flap's tongue through a slot in the back flap |
| Pillow box | Two faces and curved ends that flex closed |
| Dividers | Slotted strips that fit together into rows and columns inside a box |

The **3D Preview** folds the box up and turns it round (on by default; the round button pauses it, and moving
**Fold** or **Turn** by hand stops it there). A pillow box closes into its shape and dividers stand up into their grid.

<table>
  <tr>
    <td width="50%"><img src="docs/images/rsc-folding.png" alt="A slotted carton half folded"></td>
    <td width="50%"><img src="docs/images/mailer-folded.png" alt="A mailer folded up"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/pillow-3d.png" alt="A pillow box closed"></td>
    <td width="50%"><img src="docs/images/dividers-3d.png" alt="Dividers, 3 rows by 4 columns, standing up"></td>
  </tr>
</table>

- **Joint:** tape (the default; the last wall meets the first and tape covers the seam) or a glue tab.
- **Material:** presets from paper (0.1 mm) to double-wall corrugated (7 mm). Each fold makes the panels on its outside
  about one thickness wider: **Allowance per Fold** (in thicknesses, default 1) sets that. Fold a test piece and tune it.
- **Flap Slot:** the gap between flaps (auto: twice the thickness, at least 1 mm; with an end mill, at least the bit).

## Extras

- **Print Side:** *Inside Up* (the face you see becomes the box's inside; folds bend toward you) or *Outside Up*
  (lettering shows outside; folds bend away).
- **Lettering** in a single-stroke font on the front, back, sides, all walls or the lid: drawn by the pen, marked by the
  laser at Fold Power, or engraved shallow by an end mill.
- **Hand holes** in the side walls, a **window** in the front, a **tear strip** (two perforated lines round the walls),
  and **lock slits** on tuck flaps so they click shut.
![A carton's net with FRAGILE on every wall, hand holes and a tear strip](docs/images/carton-net.png)

- **Size from an item:** its length, width and height plus room around it become the inside size.

## Getting the size right

- **Calibration Strip:** a strip with two folds in your material and tool. Fold it into a U and measure the inside; the
  program's header gives the new Allowance per Fold.
- **Laser Test Grid:** short lines at 10–100% power and four feeds, to find the fold line's power on a scrap.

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
![The laser settings, with a mailer on the sheet](docs/images/mailer-laser.png)

- **Mark the folds with the pen first** (laser, knife, end mill): the pen draws the folds, then the program pauses (M0)
  to fit the cutting tool, or changes tools (M6) with a tool changer.

Folds and inside cuts run first and each net's outline last, so the net stays put.

## Sheet

![Tuck-end cartons with windows nested on a sheet](docs/images/tuck-nested.png)

X0 Y0 is the sheet's front left corner, Z0 its top. Nets are nested by their real outlines, not their boxes: each goes
as far to the front and left as it fits, turned whichever way interlocks best (or only 0/180 or 90/270 degrees, to
keep corrugated flutes one way), Gap apart. Ask for a number of copies, or **Fill the sheet**; the dialog says how much
of the sheet the nets cover. With an end mill the gap and margin are kept at least the bit wide. A layout that doesn't
fit the sheet is refused. Once the machine is homed, the cut is checked from where X0 Y0 is now against the machine's
travel and every keepout zone that's on (drawn on the sheet). **Shared cuts** (laser, knife, pen) lets nets touch and
cuts their common edges once.

**Sheet Size: Auto** lays the nets out within the machine's travel (`$130`, `$131`) and, if you give it, your stock's
size, then shows the sheet they need, margins included. It tries narrower rows for a few copies and keeps the smallest
sheet. More than the travel stops Generate; more than your stock is a warning.

<table>
  <tr>
    <td width="45%"><img src="docs/images/auto-sheet.png" alt="The Sheet card set to Auto: six trays need 688 x 877 mm"></td>
    <td width="55%"><img src="docs/images/auto-sheet-net.png" alt="The six trays laid out on the sheet Auto chose"></td>
  </tr>
</table>

## Keep and reuse

**Saved boxes** (at the top of the dialog) keep whole setups by name. **Also save to File Manager**, by Generate, keeps
each program in File Manager › FoldingBox, with its settings after M30, and **Load from File Manager** brings them back. **Help** in the dialog
explains it all.

![The Help page](docs/images/help.png)

## Programs

G21 (mm) throughout, lines of 79 characters or fewer, plain ASCII, no `!`, `?` or `~`: they run on Grbl, grblHAL and
FluidNC.

## Development

`npm install`, then `npm test` (it checks the libraries copied into `config.html` too; `npm run inline` updates them).
`npm run build` makes the install zip. The plan is in [docs/PLAN.md](docs/PLAN.md).

License: GPL-3.0. `lib/drag-knife.cjs` is the Drag Knife plugin's (GPL-3.0); clipper-lib is Angus Johnson's (Boost).
