"""One JWT library: PyJWT (requirements.txt). python-jose was imported by four modules without
being a dependency, so the production image failed to load delegated agent tokens, the desktop
device socket, Teams verification and the Excel add-in token. Keep it out."""

from pathlib import Path

SERVER = Path(__file__).resolve().parents[2]


def test_no_module_imports_python_jose():
    offenders = []
    for root in ("src", "ee"):
        for path in (SERVER / root).rglob("*.py"):
            text = path.read_text(errors="ignore")
            if "from jose" in text or "import jose" in text:
                offenders.append(str(path.relative_to(SERVER)))
    assert not offenders, "Use PyJWT (import jwt) instead of python-jose in: " + ", ".join(offenders)


def test_pyjwt_is_a_declared_dependency():
    requirements = (SERVER / "requirements.txt").read_text().lower()
    assert any(line.startswith("pyjwt") for line in requirements.splitlines())
