# Changelog

## 0.1.3: no Laser menu, steadier - + buttons

- The Laser menu is gone: Folding Box no longer reads Laser Toolbox's saved lasers. Max Power (S) starts from the
  machine's PWM maximum (or 1000) and Focus Z is typed.
- ncsender-unit-input 0.1.8: a touch on - or + that turns into a scroll no longer changes the value; - leaves a
  blank (auto) field blank; the buttons are named after their field for screen readers.

## 0.1.2: the 3D Preview plays again next time

- The 3D Preview remembers only the play/pause button: moving Fold or Turn by hand pauses it for this time, and it
  plays again next time.

## 0.1.1: switches, - + steppers, no scrolling

- On/off options are switches, like ncSender's visualizer (Spindle View, Auto-Fit).
- Number fields have - and + buttons for the touch screen (hold to repeat), as in ncSender's probe dialog. Tab still
  goes from field to field; the arrow keys step by the same amount.
- Balanced cards, no scrolling on a 1920 x 1200 screen: Box, Extras and Material on the left, Tool and Sheet on the
  right; saved boxes and Load in the header, Also save to File Manager by Generate.

## 0.1.0: first release

- Boxes: regular slotted carton, half slotted, full overlap, tray, tray with lid, reverse and straight tuck end,
  mailer, snap-lock bottom, pillow box and dividers.
- Inside or outside sizes, material presets, allowance per fold, tape or glue tab, flap slot; size a box from the
  item that goes in it.
- Pen, laser, drag knife and end mill output; folds marked, dashed, creased, scored, lined or grooved; the pen first
  with a pause or a tool change.
- Extras: print side (mountain or valley folds), lettering, hand holes, a window, a tear strip, tuck lock slits.
- Nets nested on the sheet by their outlines (turned to interlock), copies or Fill the Sheet, shared cuts, the share
  of the sheet used. Sheet Size: Auto shows the sheet the nets need within the machine's travel and your stock.
- Placement checked against the machine's travel and keepout zones from where X0 Y0 is.
- An animated 3D Preview that folds the box up and turns it round, with a play/pause button.
- Calibration strip and laser test grid; saved boxes; File Manager save and Load; Help.
