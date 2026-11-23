"""The organization's own fonts: only real font files, the family read from the file, served for every page."""

import struct

import pytest

F = pytest.importorskip("ee.modules.organizations.fonts")


def _ttf(names):
    """A minimal TrueType file with only a name table: {name_id: text} in UTF-16BE (platform 3)."""
    strings = b""
    records = b""
    for name_id, text in names.items():
        raw = text.encode("utf-16-be")
        records += struct.pack(">HHHHHH", 3, 1, 0x409, name_id, len(raw), len(strings))
        strings += raw
    name_table = struct.pack(">HHH", 0, len(names), 6 + 12 * len(names)) + records + strings
    offset = 12 + 16
    header = b"\x00\x01\x00\x00" + struct.pack(">HHHH", 1, 16, 0, 0)
    directory = struct.pack(">4sIII", b"name", 0, offset, len(name_table))
    return header + directory + name_table


def test_only_font_files_pass():
    assert F.font_format(_ttf({1: "Acme"})) == "ttf"
    assert F.font_format(b"OTTO" + b"\0" * 20) == "otf"
    assert F.font_format(b"wOFF" + b"\0" * 20) == "woff"
    assert F.font_format(b"wOF2" + b"\0" * 20) == "woff2"
    assert F.font_format(b"\x89PNG\r\n\x1a\n") is None
    assert F.font_format(b"<svg") is None


def test_family_name_from_the_file():
    assert F.family_name(_ttf({1: "Acme Sans"})) == "Acme Sans"
    assert F.family_name(_ttf({1: "Acme Sans Bold", 16: "Acme Sans"})) == "Acme Sans"  # typographic family wins
    assert F.family_name(b"\x00\x01\x00\x00garbage") is None


def test_listed_with_where_to_load_it():
    f = F.OrganizationFont(id="11111111-1111-1111-1111-111111111111", family="Acme Sans", weight=700,
                           style="normal", format="woff2", size=1234)
    d = F.as_dict(f)
    assert d["url"] == "/api/organizations/fonts/11111111-1111-1111-1111-111111111111/file"
    assert d["embeddable"] is False  # Word embeds TrueType and OpenType only
