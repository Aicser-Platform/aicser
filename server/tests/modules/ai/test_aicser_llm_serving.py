"""How Aicser's own model is started: the compose service and the script that runs it on a computer's graphics chip."""

import os
import shlex
import subprocess
from pathlib import Path

import pytest
import yaml

DEPLOY = Path(__file__).resolve().parents[4] / "deploy"
pytestmark = pytest.mark.skipif(not (DEPLOY / "docker-compose.ee.yml").exists(), reason="deploy/ is not in this image")


def _service():
    return yaml.safe_load((DEPLOY / "docker-compose.ee.yml").read_text(encoding="utf-8"))["services"]["aicser-llm"]


def _compose_args(tmp_path, **env):
    """The arguments the service's shell line gives llama-server."""
    service = _service()
    defaults = {k: "" for k in service["environment"]}
    defaults.update(AICSER_LLM_BASE="m.gguf", AICSER_LLM_NAME="n", AICSER_LLM_CONTEXT="32768", AICSER_LLM_SLOTS="2",
                    AICSER_LLM_KV_TYPE="q8_0", AICSER_LLM_DRAFT_TOKENS="2", AICSER_LLM_CACHE_RAM="1024")
    fake = tmp_path / "llama-server"
    fake.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
    fake.chmod(0o755)
    line = service["command"][0].replace("$$", "$").replace("/app/llama-server", shlex.quote(str(fake)))
    out = subprocess.run(["sh", "-c", line], env={"PATH": os.environ["PATH"], **defaults, **env}, capture_output=True,
                         text=True, check=True)
    return out.stdout.splitlines()


def test_the_drafter_is_used_only_when_named(tmp_path):
    assert "-md" not in _compose_args(tmp_path) and "--spec-type" not in _compose_args(tmp_path)
    args = _compose_args(tmp_path, AICSER_LLM_DRAFT="mtp e4b.gguf")
    assert args[args.index("-md") + 1] == "/models/mtp e4b.gguf"
    assert args[args.index("--spec-type") + 1] == "draft-mtp"
    assert args[args.index("--spec-draft-n-max") + 1] == "2"


def test_kept_prompts_leave_room_in_the_memory_limit(tmp_path):
    args = _compose_args(tmp_path)
    assert args[args.index("--cache-ram") + 1] == "1024"
    assert _service()["environment"]["AICSER_LLM_CACHE_RAM"] == "${AICSER_LLM_CACHE_RAM:-1024}"


def _native(model, **env):
    out = subprocess.run(["bash", str(DEPLOY / "scripts/aicser-llm-native.sh"), str(model)], capture_output=True, text=True,
                         env={"PATH": os.environ["PATH"], "LLAMA_SERVER": "llama-server", "CHECK": "1", **env})
    assert out.returncode == 0, out.stderr
    return out.stdout


def test_native_start_finds_the_drafter_of_the_same_size(tmp_path):
    model = tmp_path / "gemma-4-E4B-it-qat-UD-Q4_K_XL.gguf"
    model.touch()
    (tmp_path / "MTP").mkdir()
    (tmp_path / "MTP" / "mtp-gemma-4-E2B-it.gguf").touch()
    assert "-md" not in _native(model)  # another size's drafter doesn't fit this model
    (tmp_path / "MTP" / "mtp-gemma-4-E4B-it.gguf").touch()
    assert "MTP/mtp-gemma-4-E4B-it.gguf --spec-type draft-mtp" in _native(model)
    assert "-md" not in _native(model, DRAFT="none")


def test_native_start_listens_on_this_computer_only(tmp_path):
    model = tmp_path / "model.gguf"
    model.touch()
    assert "--host 127.0.0.1 --port 8080" in _native(model)
