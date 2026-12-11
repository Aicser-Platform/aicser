"""Many pictures as one numbered grid, nothing lost but the pictures that couldn't be read."""

import io

from PIL import Image

from src.core.storyboard import sheets


def _jpeg(color):
    buf = io.BytesIO()
    Image.new("RGB", (1280, 720), color).save(buf, "JPEG")
    return buf.getvalue()


def test_slides_become_numbered_sheets_of_nine():
    images = [_jpeg("red") for _ in range(11)]
    images[3] = None  # couldn't be drawn
    images[5] = b"not a picture"
    out = sheets(images)
    assert [nums for nums, _ in out] == [[1, 2, 3, 5, 7, 8, 9, 10, 11]]
    sheet = Image.open(io.BytesIO(out[0][1]))
    assert sheet.format == "JPEG" and sheet.width < 3 * 1280  # smaller than the slides side by side


def test_more_than_one_sheet_and_nothing_to_show():
    out = sheets([_jpeg("blue") for _ in range(12)], per_sheet=9)
    assert [nums for nums, _ in out] == [list(range(1, 10)), [10, 11, 12]]
    assert sheets([None, None]) == []
