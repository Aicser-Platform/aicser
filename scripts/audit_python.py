#!/usr/bin/env python3
"""Audit the server's Python packages for known vulnerabilities (pip-audit).

An advisory with no fixed release yet can be accepted here, with the reason and a review date. After that date it fails
again, so an exception is looked at rather than forgotten. Remove one as soon as a fixed version can be installed.
"""

from __future__ import annotations

import datetime
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REVIEW = datetime.date(2027, 1, 31)
_ORJSON = "no fixed orjson release; not called by our code, comes with the AI libraries"
ACCEPTED = {
    "PYSEC-2026-4403": _ORJSON,
    "PYSEC-2026-4404": _ORJSON,
    "PYSEC-2026-4405": _ORJSON,
    "PYSEC-2026-4406": _ORJSON,
    "CVE-2026-137940": "no fixed pillow release; only ImageMath is affected and nothing here uses it",
}


def main() -> int:
    cmd = ["uvx", "-q", "pip-audit", "-r", str(ROOT / "server/requirements-full.txt")]
    cmd += ["--progress-spinner", "off", "--desc", "off"]
    if datetime.date.today() <= REVIEW:
        for advisory, reason in ACCEPTED.items():
            print(f"accepted until {REVIEW}: {advisory} ({reason})")
            cmd += ["--ignore-vuln", advisory]
    else:
        print(f"The accepted advisories were due for review on {REVIEW}.")
    return subprocess.run(cmd).returncode


if __name__ == "__main__":
    sys.exit(main())
