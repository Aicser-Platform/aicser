"""Jupyter's own commands in a cell (!pip install, %magics, name?) become Python notebooks can run. The helpers are
the ones the browser and the scheduled runner load (client/public/notebook/aicser_helpers.py)."""

import pathlib

import pytest

from ee.modules.notebook_runs import packages as P

HELPERS = pathlib.Path(__file__).resolve().parents[5] / "client" / "public" / "notebook" / "aicser_helpers.py"
pytestmark = pytest.mark.skipif(not HELPERS.is_file(), reason="the server image has no client folder")


@pytest.fixture(scope="module")
def helpers():
    space = {"__name__": "cell"}
    exec(compile(HELPERS.read_text(), str(HELPERS), "exec"), space)  # noqa: S102 - our own file
    import sys

    sys.modules.pop("IPython", None)
    sys.modules.pop("IPython.display", None)
    return space


@pytest.mark.parametrize("cell, code, packages", [
    ("x = 1\nx % 2", "x = 1\nx % 2", []),
    ("!pip install -q rapidfuzz 'pendulum==3.0.0'\nimport rapidfuzz", "pass\nimport rapidfuzz", ["rapidfuzz", "pendulum==3.0.0"]),
    ("%pip install requests[socks]", "pass", ["requests"]),
    ("!python -m pip install --upgrade pip2pi", "pass", ["pip2pi"]),
    ("pip install rapidfuzz", "pass", ["rapidfuzz"]),
    ("!pip list", "_aicser_packages()", []),
    ("if True:\n    !pip install rapidfuzz", "if True:\n    pass", ["rapidfuzz"]),
    ("%matplotlib inline\nimport matplotlib", "pass\nimport matplotlib", []),
    ("%time sum(range(3))", "sum(range(3))", []),
    ("%%time\nx = 1", "pass\nx = 1", []),
    ("df.head?", "help(df.head)", []),
    ("%%html\n<b>hi</b>", "display(HTML('<b>hi</b>'))", []),
    ('s = """\n!pip install x\n"""', 's = """\n!pip install x\n"""', []),
])
def test_jupyter_commands(helpers, cell, code, packages):
    assert helpers["_aicser_jupyter"](cell) == (code, packages)


@pytest.mark.parametrize("cell, words", [
    ("!ls -la", "Shell commands"), ("!pip install -r requirements.txt", "Name the packages"),
    ("!pip install git+https://x/y", "package names"), ("%%bash\nls", "%%bash"), ("%%sql\nselect 1", "SQL cell"),
])
def test_what_cannot_run_says_so(helpers, cell, words):
    with pytest.raises(SyntaxError, match=words):
        helpers["_aicser_jupyter"](cell)


def test_display_shows_tables_rich_objects_and_text_in_order(helpers):
    import pandas as pd

    class Rich:
        def _repr_html_(self):
            return "<i>rich</i>"

    helpers["display"](pd.DataFrame({"a": [1]}), Rich(), "<plain>")
    html = helpers["_aicser_take_shown"]()
    assert html.index("<table") < html.index("<i>rich</i>") < html.index("&lt;plain&gt;")
    assert helpers["_aicser_take_shown"]() is None


def test_only_dependencies_that_apply_in_a_browser_are_needed():
    assert P._needed(["a>=1", "colorama; platform_system == 'Windows'", "pytest; extra == 'dev'", "b; python_version < '3.9'"]) == ["a>=1"]


async def test_a_bare_name_takes_the_newest_release_that_runs_here(monkeypatch):
    import json

    def wheel(name, **kw):
        return {"packagetype": "bdist_wheel", "filename": name, **kw}

    async def fetch(url):
        assert url.endswith("/pypi/thing/json")
        return json.dumps({"releases": {
            "1.0": [wheel("thing-1.0-py3-none-any.whl")], "1.5": [wheel("thing-1.5-py3-none-any.whl")],
            "2.0": [wheel("thing-2.0-cp313-cp313-linux_x86_64.whl")], "3.0rc1": [wheel("thing-3.0rc1-py3-none-any.whl")],
            "1.9": [wheel("thing-1.9-py3-none-any.whl", yanked=True)],
            "1.8": [wheel("thing-1.8-py3-none-any.whl", requires_python=">=3.14")]}}).encode()

    monkeypatch.setattr(P, "_fetch", fetch)
    assert await P.resolve("thing") == "thing==1.5"
    assert await P.resolve("thing<1.2") == "thing==1.0"
    assert await P.resolve("thing==2.0") == "thing==2.0"  # an exact version is checked when it's added
    with pytest.raises(P.PackageError):
        await P.resolve("thing>2.5")
