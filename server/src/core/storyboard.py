"""Many pictures as one: a numbered grid (a contact sheet) for a model to look at.

One sheet of nine slides costs about what one slide costs to send, and the model sees them side by side, which is
how a designer checks a deck: the same style throughout, no slide repeating another, a story that flows. Used by the
agent's visual review (agent/work_review.py); anything drawn as pictures (slides, dashboards, pages) can use it.
"""

from __future__ import annotations

import io
from typing import List, Optional, Sequence, Tuple

CELL_WIDTH = 480
GAP = 12
LABEL = 28


def sheets(images: Sequence[Optional[bytes]], *, per_sheet: int = 9, cols: int = 3, start: int = 1,
           quality: int = 72) -> List[Tuple[List[int], bytes]]:
    """[(the numbers on it, a JPEG)] per sheet; pictures that couldn't be drawn are left out, their numbers too.
    [] when Pillow isn't installed or nothing could be read (the caller then sends the pictures one by one)."""
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return []
    numbered = []
    for i, raw in enumerate(images):
        if not raw:
            continue
        try:
            img = Image.open(io.BytesIO(raw)).convert("RGB")
        except Exception:  # noqa: BLE001 - a broken picture is left out
            continue
        img.thumbnail((CELL_WIDTH, CELL_WIDTH * 2))
        numbered.append((start + i, img))
    out: List[Tuple[List[int], bytes]] = []
    for at in range(0, len(numbered), per_sheet):
        group = numbered[at:at + per_sheet]
        n_cols = min(cols, len(group))
        rows = -(-len(group) // n_cols)
        cell_h = max(img.height for _, img in group)
        sheet = Image.new("RGB", (n_cols * CELL_WIDTH + (n_cols + 1) * GAP, rows * (cell_h + LABEL) + (rows + 1) * GAP), "white")
        draw = ImageDraw.Draw(sheet)
        for k, (number, img) in enumerate(group):
            x = GAP + (k % n_cols) * (CELL_WIDTH + GAP)
            y = GAP + (k // n_cols) * (cell_h + LABEL + GAP)
            draw.rectangle([x, y, x + 34, y + LABEL - 6], fill=(17, 24, 39))
            draw.text((x + 8, y + 5), str(number), fill="white")
            sheet.paste(img, (x, y + LABEL))
            draw.rectangle([x - 1, y + LABEL - 1, x + img.width, y + LABEL + img.height], outline=(203, 213, 225))
        buf = io.BytesIO()
        sheet.save(buf, "JPEG", quality=quality)
        out.append(([n for n, _ in group], buf.getvalue()))
    return out
