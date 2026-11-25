"""Exports can't run formulas on the reader's computer; uploads can't unpack into a bomb; keys can be rotated."""

import io
import json
import uuid
import zipfile

import pytest
from cryptography.fernet import Fernet

from src.shared import safe_archive as Z
from src.shared import spreadsheet_safe as C


@pytest.mark.parametrize("value", ["=1+1", "=HYPERLINK(\"http://x\",\"a\")", "+cmd|' /C calc'!A0", "-2+3+cmd|' /C calc'!A0", "@SUM(A1)", "\t=1+1"])
def test_text_that_would_run_is_kept_as_text(value):
    assert C.csv_cell(value) == "'" + value


@pytest.mark.parametrize("value", [-5, 3.2, None, "", "-", "-5", "+12.5%", "+855 12 345 678", "(1,234.00)", "plain", "a=b", "2026-01-02"])
def test_ordinary_values_are_untouched(value):
    assert C.csv_cell(value) == value


@pytest.mark.parametrize("write_only", [True, False])
def test_excel_files_store_formula_text_as_text(write_only):
    from openpyxl import Workbook, load_workbook

    wb = Workbook(write_only=write_only)
    ws = wb.create_sheet("Data")
    ws.append(C.sheet_row(ws, ["=1+1", "x", 5]))
    buf = io.BytesIO()
    wb.save(buf)
    cell = load_workbook(io.BytesIO(buf.getvalue()))["Data"]["A1"]
    assert cell.value == "=1+1" and cell.data_type != "f"


def _zip(**parts):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts.items():
            z.writestr(name, data)
    return buf.getvalue()


def test_a_zip_bomb_is_refused_and_documents_pass():
    with pytest.raises(Z.ArchiveRefused):
        Z.check_upload(_zip(sheet=b"0" * (20 * 1024 * 1024)))
    Z.check_upload(_zip(sheet=json.dumps([str(uuid.uuid4()) for _ in range(20_000)])))
    Z.check_upload(b"just,a,csv\n1,2,3\n")


def test_a_real_large_workbook_passes():
    import pandas as pd

    buf = io.BytesIO()
    pd.DataFrame({"a": range(60_000), "b": ["same text in every row"] * 60_000, "c": [0.0] * 60_000}).to_excel(buf, index=False)
    Z.check_upload(buf.getvalue())


def test_xml_entities_are_refused(tmp_path):
    from src.shared import office_text

    xml = b'<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><p>&b;</p>'
    path = tmp_path / "x.pptx"
    path.write_bytes(_zip(**{"ppt/slides/slide1.xml": xml}))
    with pytest.raises(Exception, match="Entit|entity|EntitiesForbidden"):
        office_text.pptx_slides(str(path))


async def test_brokers_must_be_public_on_saas(monkeypatch):
    from src.shared import datasource_target as T

    monkeypatch.setattr(T, "private_targets_allowed", lambda: False)
    for bad in ("redis:6379", "10.0.0.5:9092", "PLAINTEXT://127.0.0.1:9092", "[::1]:9092", "8.8.8.8:9092,postgres:5432", ""):
        assert await T.brokers_refusal(bad), bad
    assert await T.brokers_refusal("8.8.8.8:9092,1.1.1.1") is None
    assert await T.datasource_target_refusal({"host": "10.0.0.5:9092"}, "kafka")


def test_rotating_the_key_keeps_old_secrets_readable(monkeypatch):
    from src.modules.data.utils import credentials as K

    old, new = Fernet.generate_key().decode(), Fernet.generate_key().decode()
    monkeypatch.setenv("ENCRYPTION_KEY", old)
    monkeypatch.delenv("ENCRYPTION_KEYS_OLD", raising=False)
    stored = K.encrypt_credentials({"host": "h", "password": "p"})
    secret = K.encrypt_text("token")
    monkeypatch.setenv("ENCRYPTION_KEY", new)
    with pytest.raises(Exception):
        K.decrypt_text(secret)
    monkeypatch.setenv("ENCRYPTION_KEYS_OLD", old)
    assert K.decrypt_text(secret) == "token" and K.decrypt_credentials(stored)["password"] == "p"

    from src.core.rotate_encryption_key import Rotator

    r = Rotator()
    moved = r.walk({"connection": {**stored, "list": [secret]}, "note": "gAAAAA not a token", "n": 1})
    monkeypatch.delenv("ENCRYPTION_KEYS_OLD")
    assert K.decrypt_text(moved["connection"]["list"][0]) == "token"
    assert K.decrypt_credentials(moved["connection"])["password"] == "p"
    assert moved["note"] == "gAAAAA not a token" and r.unreadable == 1
    assert Rotator().walk(moved) == moved  # running it again changes nothing


def test_a_secret_that_cannot_be_encrypted_is_never_stored_in_the_clear(monkeypatch):
    from src.modules.data.utils import credentials as K

    class Broken:
        def encrypt(self, _):
            raise ValueError("x")

    monkeypatch.setattr(K, "_get_fernet", lambda: Broken())
    with pytest.raises(RuntimeError, match="nothing was saved"):
        K.encrypt_credentials({"password": "p"})
