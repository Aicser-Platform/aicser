#!/usr/bin/env python3
"""Format and lint what changed against main, here and in the Enterprise submodules when they are checked out.

A new file must be formatted, and a file that was formatted must stay so; older files are left as they are, so a small
change never turns into a reformat. Lines added or changed in Python must pass ruff ([tool.ruff] in
server/pyproject.toml); names that do not exist and syntax errors fail anywhere in a changed file, as they crash.

    python3 scripts/check_changed.py          # check
    python3 scripts/check_changed.py --fix    # format the files that must be formatted, then check
    python3 scripts/check_changed.py --base origin/main

Needs uv (for black and ruff, pinned below) and client/node_modules (for prettier).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONFIG = str(ROOT / "server" / "pyproject.toml")
BLACK = ["uvx", "-q", "black==26.12.0", "--config", CONFIG]
RUFF = ["uvx", "-q", "ruff==0.17.8", "check", "--config", CONFIG]
ALWAYS = ("F821", "F822", "F823", "E9", "invalid-syntax")
PRETTIER = [
    str(ROOT / "client" / "node_modules" / ".bin" / "prettier"),
    "--config",
    str(ROOT / "client" / ".prettierrc"),
    "--ignore-path",
    str(ROOT / "client" / ".prettierignore"),
]
WEB = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".css")


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, text=True, check=True
    ).stdout


def changed(repo: Path, base: str) -> tuple[str, list[str], set[str]]:
    """(the commit compared with, changed files, those of them that are new)."""
    commit = git(repo, "merge-base", base, "HEAD").strip()
    files = git(repo, "diff", "--name-only", "--diff-filter=d", commit).split("\n")
    files += git(repo, "ls-files", "--others", "--exclude-standard").split("\n")
    known = set(git(repo, "ls-tree", "-r", "--name-only", commit).split("\n"))
    found = sorted({f for f in files if f and (repo / f).is_file()})
    return commit, found, {f for f in found if f not in known}


def formatted(path: Path) -> bool:
    cmd = (
        [*BLACK, "--check", "-q"]
        if path.suffix == ".py"
        else [*PRETTIER, "--check", "--log-level", "silent"]
    )
    code = subprocess.run([*cmd, str(path)], capture_output=True).returncode
    if code not in (0, 1) and path.suffix == ".py" and code != 123:
        sys.exit(f"The formatter could not run on {path} (exit {code}).")
    return code == 0


def added_lines(repo: Path, commit: str, name: str) -> set[int]:
    out: set[int] = set()
    for m in re.finditer(
        r"^@@ -\S+ \+(\d+)(?:,(\d+))? @@",
        git(repo, "diff", "-U0", commit, "--", name),
        re.M,
    ):
        start = int(m[1])
        out.update(range(start, start + int(m[2] or 1)))
    return out


def lint(python: dict[Path, set[int] | None]) -> bool:
    """ruff on the files; for an old file only its added lines count (None: the whole file is new)."""
    run = subprocess.run(
        [*RUFF, "--output-format", "json", *map(str, python)],
        capture_output=True,
        text=True,
    )
    if run.returncode not in (0, 1):
        sys.exit(f"ruff could not run: {run.stderr[-2000:]}")
    bad = 0
    for x in json.loads(run.stdout):
        path, row = Path(x["filename"]), x["location"]["row"]
        lines, code = python[path], x["code"] or "invalid-syntax"
        if lines is None or row in lines or code.startswith(ALWAYS):
            bad += 1
            print(f"{path.relative_to(ROOT)}:{row}: {code} {x['message']}")
    return bad == 0


def must_format(
    repo: Path, base: str
) -> tuple[list[Path], dict[Path, set[int] | None]]:
    """(files that must be formatted, changed Python files with their added lines)."""
    commit, files, new = changed(repo, base)
    files = [f for f in files if f.endswith((".py", *WEB))]
    held = [repo / f for f in files if f in new]
    with tempfile.TemporaryDirectory() as tmp:
        for f in files:
            if f in new:
                continue
            before = Path(tmp) / f
            before.parent.mkdir(parents=True, exist_ok=True)
            before.write_text(git(repo, "show", f"{commit}:{f}"), encoding="utf-8")
            if formatted(before):
                held.append(repo / f)
    return held, {
        repo / f: None if f in new else added_lines(repo, commit, f)
        for f in files
        if f.endswith(".py")
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--fix", action="store_true")
    ap.add_argument("--base", default="origin/main")
    args = ap.parse_args()

    held: list[Path] = []
    python: dict[Path, set[int] | None] = {}
    for repo in (ROOT, ROOT / "server" / "ee", ROOT / "client" / "ee"):
        if repo != ROOT and not (repo / ".git").exists():
            continue
        h, p = must_format(repo, args.base)
        held += h
        python |= p
    py = [str(f) for f in held if f.suffix == ".py"]
    web = [str(f) for f in held if f.suffix != ".py"]
    if web and not Path(PRETTIER[0]).exists():
        sys.exit("Run `npm ci` in client first: prettier is missing.")

    failed = False
    for name, cmd, files in (
        ("black", [*BLACK, *([] if args.fix else ["--check"])], py),
        ("prettier", [*PRETTIER, "--write" if args.fix else "--check"], web),
    ):
        if files:
            code = subprocess.run([*cmd, *files]).returncode
            print(f"{name}: {len(files)} files, {'ok' if code == 0 else 'FAILED'}")
            failed = failed or code != 0
    if python:
        ok = lint(python)
        print(f"ruff: {len(python)} files, {'ok' if ok else 'FAILED'}")
        failed = failed or not ok
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
