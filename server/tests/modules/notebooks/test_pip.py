"""Cell commands shared by the web and scheduled Python runtimes."""

import json
import runpy
import sys
from pathlib import Path

import pytest


@pytest.fixture
def runtime(monkeypatch):
    path = Path(__file__).resolve().parents[4] / "client/public/notebook/aicser_helpers.py"
    if not path.exists():
        pytest.skip("Web notebook helpers require the client checkout")
    monkeypatch.setitem(sys.modules, "aicser", None)
    return runpy.run_path(str(path))


def test_install_and_list(runtime, capsys):
    source = "# setup\r\n%pip install -q scikit_learn pandas\r\n!pip list\nimport pandas"
    request = json.loads(runtime["_aicser_pip"](source))
    assert request["packages"] == ["scikit-learn", "pandas"]
    assert request["code"].splitlines()[3] == "import pandas"
    runtime["_aicser_check_packages"](["pandas"])
    runtime["_aicser_list_packages"]()
    assert "Available: pandas==" in capsys.readouterr().out


@pytest.mark.parametrize("source", ['doc = """\n%pip install rich\n"""', "if False:\n    !pip install rich", "pip is None"])
def test_ordinary_python_never_requests_packages(runtime, source):
    assert json.loads(runtime["_aicser_pip"](source)) == {"code": source, "packages": []}


@pytest.mark.parametrize("spec", ["https://example.com/a.whl", "pandas[excel]", '"foo bar"', "-r req.txt", ""])
def test_rejects_unsupported_requirements(runtime, spec):
    with pytest.raises(ValueError):
        runtime["_aicser_pip"]("%pip install " + spec)


def test_checks_installed_distribution(runtime):
    with pytest.raises(ValueError, match="admin"):
        runtime["_aicser_check_packages"](["aicser-nonexistent-example"])
    with pytest.raises(ValueError, match="provides pandas"):
        runtime["_aicser_check_packages"](["pandas==0.0"])
