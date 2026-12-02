"""Office files (zip archives of XML) from people, read within limits: total size unpacked, number of parts, and how
far a part may expand. XML is parsed without entities or external references (defusedxml)."""

from __future__ import annotations

import zipfile
from typing import Any

MAX_UNPACKED = 2 * 1024 * 1024 * 1024  # a million-row workbook stays well under this
MAX_PARTS = 20_000
# Office XML compresses 10–30×; a part over this and over a megabyte is a bomb, not a document.
MAX_RATIO = 250


class ArchiveRefused(ValueError):
    pass


def check_archive(source: Any) -> None:
    """Raise ArchiveRefused for an archive that would unpack into too much. Sizes come from its directory; reading
    a part never yields more than the size declared there."""
    if hasattr(source, "seek"):
        source.seek(0)
    try:
        with zipfile.ZipFile(source) as z:
            parts = z.infolist()
    except zipfile.BadZipFile as exc:
        raise ArchiveRefused("This file is damaged or isn't an Office file.") from exc
    finally:
        if hasattr(source, "seek"):
            source.seek(0)
    if len(parts) > MAX_PARTS or sum(p.file_size for p in parts) > MAX_UNPACKED:
        raise ArchiveRefused("This file unpacks into too much data to open.")
    for p in parts:
        if p.file_size > 1024 * 1024 and p.file_size > MAX_RATIO * max(1, p.compress_size):
            raise ArchiveRefused("This file unpacks into too much data to open.")


def is_zip(source: Any) -> bool:
    try:
        return zipfile.is_zipfile(source)
    finally:
        if hasattr(source, "seek"):
            source.seek(0)


def check_upload(source: Any) -> None:
    """Check a file's bytes, path or open file when it is an archive (Office files are); anything else passes."""
    import io

    if isinstance(source, (bytes, bytearray)):
        source = io.BytesIO(source)
    if is_zip(source):
        check_archive(source)
