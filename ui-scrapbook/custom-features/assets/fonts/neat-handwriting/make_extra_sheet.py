# /// script
# dependencies = ["pillow"]
# ///
"""Guide sheet for more versions of each letter in "Neat Handwriting".

Neat Handwriting has one version of each letter, so a word like "little" shows the same two t's.
Draw two more versions of every small letter and one more of every capital on this sheet, and the
font can take turns between them as you type (like Divya's Handwriting does), so repeated letters
look hand written.

    uv run make_extra_sheet.py      -> extra-sheet-dark.png, extra-sheet-light.png

Same boxes, guide lines and colours as the main guide sheet (make_sheet.py): draw in white on the
dark sheet or black on the light one, one letter per box, and make each version a little different
from the others (a different curve, tail or slant), but the same size and pen.

Not built into the font yet: once the drawn sheet comes back, build_font.py gets a step that cuts
these boxes (EXTRA_CELLS, named like "a.alt1") and turns on the turn taking.
"""
from pathlib import Path

from PIL import Image, ImageDraw

import make_sheet as guide

HERE = Path(__file__).parent
LOWER = "abcdefghijklmnopqrstuvwxyz"
UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
# (title, [(character, version)]): version 1 is the letter already in the font.
GROUPS = [
    ("small letters, version 2", [(ch, 2) for ch in LOWER]),
    ("small letters, version 3", [(ch, 3) for ch in LOWER]),
    ("capitals, version 2", [(ch, 2) for ch in UPPER]),
]
GROUP_GAP = 90  # room for each group's title
TOP = 330       # the heading and the note above the boxes


def layout():
    """[(character, version, (x0, y0, x1, y1))] for every box, the group titles, and the sheet height."""
    cells, titles, y = [], [], TOP
    for title, chars in GROUPS:
        titles.append((title, y + 20))
        y += GROUP_GAP
        for i, (ch, version) in enumerate(chars):
            r, c = divmod(i, guide.COLS)
            cells.append((ch, version, (c * guide.CELL_W, y + r * guide.CELL_H, (c + 1) * guide.CELL_W, y + (r + 1) * guide.CELL_H)))
        y += -(-len(chars) // guide.COLS) * guide.CELL_H
    return cells, titles, y + 80


EXTRA_CELLS, TITLES, H = layout()


def draw(theme):
    t = guide.THEMES[theme]
    im = Image.new("RGB", (guide.W, H), t["bg"])
    d = ImageDraw.Draw(im)
    d.text((60, 50), "Neat Handwriting  ·  extra versions of each letter", font=guide.font(84, True), fill=t["label"])
    tip = ("Draw each letter again in its box, a little differently each time: a different curve, loop, tail or slant. "
           "Keep the same size, pen and thickness as your first sheet, and stay inside the lines. Letters sit on the "
           "thick baseline; small letters reach the dashed line; capitals and tall letters reach the top line; tails "
           "reach the bottom line. Upload the full size image.")
    words, line, y = tip.split(), "", 168
    for w in words:
        if d.textlength(line + " " + w, font=guide.font(40)) > guide.W - 120:
            d.text((60, y), line, font=guide.font(40), fill=t["label"])
            line, y = w, y + 52
        else:
            line = (line + " " + w).strip()
    d.text((60, y), line, font=guide.font(40), fill=t["label"])
    for title, ty in TITLES:
        d.text((60, ty), title, font=guide.font(52, True), fill=t["label"])
    for ch, version, (x0, y0, x1, y1) in EXTRA_CELLS:
        d.rectangle([x0 + 8, y0 + 8, x1 - 8, y1 - 8], outline=t["soft"], width=2)
        guide.guides(d, (x0, y0, x1, y1), t)
        d.text((x0 + 24, y0 + 18), ch, font=guide.font(46), fill=t["label"])
        d.text((x1 - 70, y0 + 26), f"v{version}", font=guide.font(30), fill=t["label"])
    out = HERE / f"extra-sheet-{theme}.png"
    im.save(out, optimize=True)
    print(out.name, im.size)


if __name__ == "__main__":
    for theme in guide.THEMES:
        draw(theme)
