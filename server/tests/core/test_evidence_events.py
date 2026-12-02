"""Every security event the evidence pack lists is one the code really writes. A renamed or never-written event
silently empties that part of the pack an auditor reads (this happened: 12 of 17 names were never written)."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_every_evidence_event_is_written_somewhere():
    from ee.modules.platform.evidence import SECURITY_EVENTS

    code = "\n".join(p.read_text(encoding="utf-8", errors="ignore") for base in ("src", "ee")
                     for p in (ROOT / base).rglob("*.py") if p.name != "evidence.py" and "tests" not in p.parts)
    missing = [e for e in SECURITY_EVENTS if not re.search(r"[\"']" + re.escape(e) + r"[\"']", code)]
    assert not missing, f"Listed in the evidence pack but never written: {missing}"
