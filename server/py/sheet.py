"""Build one product-sheet image from the standard product shots: rows of equal-height tiles on white."""
import sys
from PIL import Image
out, files = sys.argv[1], sys.argv[2:]
H, GAP, MAXW = 520, 12, 2200
ims = []
for f in files:
    try:
        im = Image.open(f).convert('RGB'); ims.append(im.resize((max(1, int(im.width * H / im.height)), H)))
    except Exception:
        pass
rows, row, w = [], [], 0
for im in ims:
    if row and w + im.width > MAXW: rows.append(row); row, w = [], 0
    row.append(im); w += im.width + GAP
if row: rows.append(row)
W = max(sum(i.width for i in r) + GAP * (len(r) + 1) for r in rows) if rows else 10
sheet = Image.new('RGB', (W, len(rows) * (H + GAP) + GAP), 'white')
y = GAP
for r in rows:
    x = GAP
    for im in r: sheet.paste(im, (x, y)); x += im.width + GAP
    y += H + GAP
sheet.save(out, quality=90)
print(out)
