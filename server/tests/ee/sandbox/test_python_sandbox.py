"""Model-written Python can't leave its sandbox: checked against the kernel, with the import block bypassed."""

import os
import platform

import pandas as pd
import pytest

from ee.modules.ai.services import sandboxed_python_executor as X

pytestmark = pytest.mark.skipif(platform.system() != "Linux", reason="kernel sandbox")
DF = pd.DataFrame({"region": ["a", "b", "a"], "v": [1.0, 2.5, 3.0], "d": pd.to_datetime(["2026-01-01", "2026-01-02", "2026-02-01"])})
# What an attacker would do: pandas' own modules hand out the real os, sys and builtins.
ESCAPE = "import pandas.io.common as c\nos = c.os\nimport_ = c.os.sys.modules['builtins'].__import__\n"


@pytest.fixture(autouse=True)
def required(monkeypatch):
    monkeypatch.setattr(X, "is_development", lambda: False)


async def run(code, **kw):
    return await X.execute_sandboxed_python(code, DF, **kw)


async def test_ordinary_analysis_works():
    out = await run("result = df.groupby('region')['v'].sum().reset_index()")
    assert out == {"success": True, "result": [{"region": "a", "v": 4.0}, {"region": "b", "v": 2.5}]}
    out = await run("g = df.set_index('d')['v'].resample('ME').mean(); result = float(g.iloc[0] + np.linalg.norm([3, 4]))")
    assert out["success"] and out["result"] == pytest.approx(6.75), out


async def test_the_import_block_alone_is_bypassed():
    """Why the kernel is the boundary: the real os module is one attribute away."""
    out = await run(ESCAPE + "result = os.getpid() > 0 and import_('subprocess').__name__")
    assert out == {"success": True, "result": "subprocess"}


@pytest.mark.parametrize("what", [
    "result = open_('/proc/%d/environ' % os.getppid(), 'rb').read()",
    "result = open_('/proc/1/environ', 'rb').read()",
    "result = open_('/proc/self/environ', 'rb').read()",
    "result = os.listdir('/app/src')",
    "result = os.listdir('/code/src')",
    "result = os.listdir('/')",
    "result = open_('/etc/passwd').read()",
    "result = os.listdir('/app/uploads')",
    "open_('/tmp/escaped', 'w').write('x'); result = 1",
    "result = import_('socket').create_connection(('127.0.0.1', 5432), timeout=2)",
    "result = import_('socket').socket(2, 2).fileno()",
    "result = import_('socket').socket(1, 1).fileno()",
    "result = import_('os').posix_spawn('/bin/true', ['true'], {})",
    "result = os.fork()",
    "result = import_('subprocess').check_output(['id'])",
    "os.kill(os.getppid(), 0); result = 'signalled'",
    "result = import_('ctypes').CDLL(None, use_errno=True).ptrace(16, os.getppid(), 0, 0); result = None if result == 0 else 1/0",
    "import_('resource').prlimit(os.getppid(), 7); result = 1",
])
async def test_escapes_are_refused_by_the_kernel(what):
    import re

    listed = re.search(r"os\.listdir\('([^']+)'\)", what)
    if listed and not os.path.exists(listed.group(1)):
        pytest.skip(f"{listed.group(1)} exists only in the server container")
    out = await run(ESCAPE + "open_ = import_('builtins').open\n" + what)
    assert out["success"] is False, out
    # The kernel's refusal, not a broken attempt or the import block.
    assert any(w in out["error"] for w in ("PermissionError", "ProcessLookupError", "ZeroDivisionError")), out["error"]
    assert not os.path.exists("/tmp/escaped")


async def test_code_is_not_run_where_the_kernel_cannot_confine_it(monkeypatch, tmp_path):
    broken = tmp_path / "os_sandbox.py"
    broken.write_text("def lock(read, write):\n    raise RuntimeError('no landlock')\n")
    monkeypatch.setattr(X, "SANDBOX_FILE", broken)
    out = await run("result = 1")
    assert out["success"] is False and "isn't available on this server" in out["error"]


async def test_limits_still_hold():
    assert "timed out" in (await run("while True:\n    pass", timeout_seconds=3))["error"]
    assert (await run("result = 'x' * (100 * 1024 * 1024)"))["success"] is False
