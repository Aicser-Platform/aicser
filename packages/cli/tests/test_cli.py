"""The aicser CLI against a fake Aicser API: sign-in, typed arguments, confirming changes, undo,
JSON output and exit codes, and connecting AI coding tools."""

from __future__ import annotations

import io
import json
import stat
import urllib.error

import pytest

from aicser_cli import cli
from aicser_cli import config as C
from aicser_cli.args import ArgumentError, parse
from aicser_cli.client import AicserClient
from aicser_cli.mcp_install import InstallError, install, snippet

KEY = "aicser_" + "a" * 32 + "_secret"
SCHEMA = {"type": "object", "properties": {
    "pipeline_id": {"type": "string"}, "limit": {"type": "integer"}, "dry_run": {"type": "boolean"},
    "tags": {"type": "array"}, "options": {"type": "object"}}, "required": ["pipeline_id"]}


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeAicser:
    """Answers like the Aicser API and records every request."""

    def __init__(self):
        self.requests = []
        self.exchanges = 0
        self.expire_next = False

    def __call__(self, req, timeout=None):
        path = req.full_url.split("://", 1)[1].split("/", 1)[1]
        path = "/" + path
        body = json.loads(req.data.decode()) if req.data else None
        self.requests.append((req.get_method(), path, body, dict(req.header_items())))
        auth = req.get_header("Authorization") or ""
        if path == "/auth/token/api-key":
            self.exchanges += 1
            return self._json({"access_token": f"tok{self.exchanges}", "expires_in": 900, "organization_id": "o1"})
        if auth != f"Bearer tok{self.exchanges}" or self.expire_next:
            self.expire_next = False
            raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, io.BytesIO(b'{"detail":"expired"}'))
        if path == "/auth/me":
            return self._json({"id": "u1", "email": "ada@example.com"})
        if path.startswith("/api/tools?") or path == "/api/tools":
            return self._json({"tools": [
                {"name": "list_data_sources", "effect": "reads only", "description": "Sources.", "core": True},
                {"name": "pipeline__trigger_run", "effect": "changes shared work (asks first)",
                 "description": "Start a run.", "core": False}], "total": 2})
        if path == "/api/tools/pipeline__trigger_run":
            return self._json({"name": "pipeline__trigger_run", "effect": "changes shared work (asks first)",
                               "description": "Start a run.", "input_schema": SCHEMA})
        if path == "/api/tools/pipeline__trigger_run/call":
            if not body.get("confirm"):
                return self._json({"status": "confirmation_required", "effect": "changes shared work (asks first)",
                                   "preview": {"title": "Run p1", "changes": []}})
            return self._json({"status": "ok", "result": {"run_id": "r1"},
                               "undo": {"handler": "cancel_run", "args": {"run_id": "r1"}}})
        if path == "/api/tools/undo":
            return self._json({"status": "ok", "result": {"cancelled": "r1"}})
        raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, io.BytesIO(b'{"detail":"There is no tool"}'))

    @staticmethod
    def _json(data):
        return Resp(json.dumps(data).encode())


@pytest.fixture
def api(monkeypatch, tmp_path):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setenv("AICSER_URL", "http://aicser.test")
    monkeypatch.setenv("AICSER_API_KEY", KEY)
    for var in ("AICSER_ORG", "AICSER_PROJECT"):
        monkeypatch.delenv(var, raising=False)
    fake = FakeAicser()
    monkeypatch.setattr("aicser_cli.client.urllib.request.urlopen", fake)
    monkeypatch.setattr(cli, "_interactive", lambda: False)
    return fake


# ── arguments ──

def test_arguments_follow_the_schema(tmp_path):
    md = tmp_path / "r.md"
    md.write_text("# Q3")
    got = parse(["pipeline_id=p1", "limit=5", "dry_run=yes", "tags=a,b", 'options={"x":1}', f"note=@{md}"], SCHEMA)
    assert got == {"pipeline_id": "p1", "limit": 5, "dry_run": True, "tags": ["a", "b"], "options": {"x": 1},
                   "note": "# Q3"}
    assert parse([], SCHEMA, '{"pipeline_id": "p2"}') == {"pipeline_id": "p2"}
    with pytest.raises(ArgumentError, match="Missing: pipeline_id"):
        parse(["limit=1"], SCHEMA)
    with pytest.raises(ArgumentError, match="must be a number"):
        parse(["pipeline_id=p", "limit=many"], SCHEMA)
    with pytest.raises(ArgumentError, match="key=value"):
        parse(["oops"], SCHEMA)


# ── sign-in ──

def test_the_key_is_swapped_once_and_the_token_reused_and_renewed(api):
    client = AicserClient(C.load())
    client.whoami()
    AicserClient(C.load()).whoami()  # a new process: the cached token is reused
    assert api.exchanges == 1
    key_sent = [r for r in api.requests if r[1] == "/auth/token/api-key"]
    assert key_sent[0][3]["Authorization"] == f"Bearer {KEY}"
    assert all(KEY not in (r[3].get("Authorization") or "") for r in api.requests if r[1] != "/auth/token/api-key")
    api.expire_next = True
    AicserClient(C.load()).whoami()  # the token ran out: renewed once, transparently
    assert api.exchanges == 2
    cache = next((C.cache_dir()).glob("token-*.json"))
    assert stat.S_IMODE(cache.stat().st_mode) == 0o600


def test_login_saves_a_private_config(api, monkeypatch):
    monkeypatch.delenv("AICSER_API_KEY")
    assert cli.main(["login", "--url", "http://aicser.test", "--key", KEY]) == 0
    path = C.config_dir() / "config.json"
    assert json.loads(path.read_text())["api_key"] == KEY
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert cli.main(["login", "--key", "not-a-key"]) == cli.EXIT_USAGE


# ── tools and runs ──

def test_tools_lists_everyday_tools_unless_all(api, capsys):
    assert cli.main(["tools", "--json"]) == 0
    assert [t["name"] for t in json.loads(capsys.readouterr().out)] == ["list_data_sources"]
    assert cli.main(["tools", "--all", "--json"]) == 0
    assert len(json.loads(capsys.readouterr().out)) == 2


def test_a_change_needs_confirmation_and_exits_3_without_a_person(api, capsys):
    assert cli.main(["run", "pipeline__trigger_run", "pipeline_id=p1", "--json"]) == cli.EXIT_CONFIRM
    out = json.loads(capsys.readouterr().out)
    assert out["status"] == "confirmation_required"
    calls = [r for r in api.requests if r[1].endswith("/call")]
    assert calls[-1][2] == {"arguments": {"pipeline_id": "p1"}, "confirm": False}


def test_yes_confirms_and_undo_takes_it_back(api, capsys):
    assert cli.main(["run", "pipeline__trigger_run", "pipeline_id=p1", "--yes", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == {"run_id": "r1"}
    calls = [r[2] for r in api.requests if r[1].endswith("/call")]
    assert calls[-1] == {"arguments": {"pipeline_id": "p1"}, "confirm": True}
    assert cli.main(["undo", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == {"cancelled": "r1"}
    assert cli.main(["undo"]) == cli.EXIT_FAIL  # nothing left to undo


def test_a_person_at_the_terminal_is_asked(api, monkeypatch, capsys):
    monkeypatch.setattr(cli, "_interactive", lambda: True)
    monkeypatch.setattr("builtins.input", lambda prompt="": "n")
    assert cli.main(["run", "pipeline__trigger_run", "pipeline_id=p1"]) == 0
    assert "Nothing changed." in capsys.readouterr().err
    assert all(not (r[2] or {}).get("confirm") for r in api.requests if r[1].endswith("/call"))


def test_errors_are_json_with_json_and_exit_1(api, capsys):
    assert cli.main(["describe", "nope", "--json"]) == cli.EXIT_FAIL
    assert json.loads(capsys.readouterr().out) == {"error": "There is no tool", "status": 404}


def test_skill_prints_the_agent_guide(api, capsys):
    assert cli.main(["skill"]) == 0
    text = capsys.readouterr().out
    assert text.startswith("---\nname: aicser") and "Never add\n`--yes` on your own" in text


# ── AI coding tools ──

def test_vscode_project_config_is_merged_and_holds_no_secret(tmp_path):
    existing = tmp_path / ".vscode" / "mcp.json"
    existing.parent.mkdir()
    existing.write_text(json.dumps({"servers": {"other": {"type": "stdio", "command": "x"}}}))
    install("vscode", "http://aicser.test/mcp", scope="project", cwd=tmp_path, which=lambda _: None)
    data = json.loads(existing.read_text())
    assert data["servers"]["other"]["command"] == "x"
    assert data["servers"]["aicser"] == {"type": "http", "url": "http://aicser.test/mcp"}
    install("vscode", "http://aicser.test/mcp", scope="project", with_key=True, cwd=tmp_path, which=lambda _: None)
    data = json.loads(existing.read_text())
    assert data["servers"]["aicser"]["headers"]["Authorization"] == "Bearer ${input:aicser-api-key}"
    assert data["inputs"][0]["password"] is True and KEY not in existing.read_text()


def test_vscode_and_claude_code_use_their_own_commands_when_installed(tmp_path):
    ran = []
    install("vscode", "http://a/mcp", which=lambda name: f"/usr/bin/{name}", run=lambda cmd, check: ran.append(cmd),
            cwd=tmp_path)
    install("claude-code", "http://a/mcp", which=lambda name: f"/usr/bin/{name}",
            run=lambda cmd, check: ran.append(cmd), cwd=tmp_path)
    assert ran[0][:2] == ["code", "--add-mcp"] and json.loads(ran[0][2])["url"] == "http://a/mcp"
    assert ran[1] == ["claude", "mcp", "add", "--transport", "http", "aicser", "http://a/mcp", "--scope", "user"]


def test_cursor_with_key_reads_it_from_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    install("cursor", "http://a/mcp", with_key=True)
    data = json.loads((tmp_path / ".cursor" / "mcp.json").read_text())
    assert data["mcpServers"]["aicser"]["headers"]["Authorization"] == "Bearer ${env:AICSER_API_KEY}"


def test_a_broken_config_file_is_left_alone(tmp_path):
    broken = tmp_path / ".mcp.json"
    broken.write_text("{not json")
    with pytest.raises(InstallError, match="isn't valid JSON"):
        install("claude-code", "http://a/mcp", scope="project", cwd=tmp_path, which=lambda _: None)
    assert broken.read_text() == "{not json"


def test_snippets_for_people_who_configure_by_hand():
    assert '"url": "http://a/mcp"' in snippet("cursor", "http://a/mcp", False)
    assert snippet("claude-code", "http://a/mcp", True).endswith('--header "Authorization: Bearer $AICSER_API_KEY"')
    assert json.loads(snippet("claude-desktop", "http://a/mcp", False))["mcpServers"]["aicser"]["args"] == ["mcp", "serve"]


def test_ask_without_a_source_shows_the_sources_to_pick_from(api, monkeypatch, capsys):
    def call(self, name, arguments, confirm=False):
        assert name == "ask" and arguments == {"question": "How did revenue do?"}
        return {"status": "ok", "result": {"answer": "General guidance.", "data_source_needed": {
            "note": "…", "sources": [{"id": "ds1", "name": "Sales", "type": "postgres"}], "total": 1}}}

    monkeypatch.setattr(AicserClient, "call", call)
    assert cli.main(["ask", "How did revenue do?"]) == 0
    captured = capsys.readouterr()
    assert "General guidance." in captured.out and "ds1  Sales  (postgres)" in captured.err
