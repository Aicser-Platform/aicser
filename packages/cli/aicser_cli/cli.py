"""The ``aicser`` command.

    aicser login                      sign in with an API key (Settings → API keys)
    aicser tools [words…]             what you can do here, or search by need
    aicser describe <tool>            a tool's arguments
    aicser run <tool> key=value…      run a tool (changes ask you to confirm; --yes for scripts)
    aicser ask "question"             a business question, answered on governed data
    aicser agent "goal"               hand Aicser Agent a whole task and follow it
    aicser undo                       take back the last change you made from here
    aicser mcp install --client …     connect VS Code, Cursor, Claude Code or Claude Desktop
    aicser mcp serve                  Aicser as a local (stdio) MCP server
    aicser                            interactive: type commands, or just a question

Every command takes --json for exact output (for scripts and AI agents). Exit codes: 0 done,
1 failed, 2 bad usage, 3 needs your confirmation (non-interactive, without --yes).
"""

from __future__ import annotations

import argparse
import getpass
import json
import shlex
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from aicser_cli import __version__
from aicser_cli import config as C
from aicser_cli.args import ArgumentError, parse
from aicser_cli.client import AicserClient, AicserError
from aicser_cli.mcp_install import CLIENTS, InstallError, install, mcp_url, snippet
from aicser_cli.output import emit_json, pretty, schema_lines, tools_table

EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_CONFIRM = 0, 1, 2, 3
UNDO_CACHE = "last_undo.json"
TERMINAL = ("completed", "failed", "cancelled")


def _out(text: str = "") -> None:
    sys.stdout.write(text + "\n")


def _err(text: str) -> None:
    sys.stderr.write(text + "\n")


def _client() -> AicserClient:
    return AicserClient(C.load())


def _interactive() -> bool:
    return sys.stdin.isatty() and sys.stdout.isatty()


# ── commands ─────────────────────────────────────────────────────────────────

def cmd_login(a: argparse.Namespace) -> int:
    s = C.load()
    if a.url:
        s.url = a.url.rstrip("/")
    key = a.key or (getpass.getpass("Aicser API key (Settings → API keys): ").strip() if _interactive() else "")
    if not key.startswith("aicser_"):
        _err("That isn't an Aicser API key (they start with aicser_). Create one in Settings → API keys.")
        return EXIT_USAGE
    s.api_key = key
    if a.org:
        s.organization_id = a.org
    client = AicserClient(s)
    me = client.whoami()  # proves the key works before saving it
    s.organization_id = s.organization_id or client.settings.organization_id
    path = C.save(s)
    if a.json:
        emit_json({"signed_in": True, "url": s.url, "user": me, "config": str(path)})
    else:
        _out(f"Signed in to {s.url} as {me.get('email') or me.get('name') or me.get('id')}. Saved to {path}.")
    return EXIT_OK


def cmd_logout(a: argparse.Namespace) -> int:
    s = C.load()
    s.api_key = None
    C.save(s)
    for f in C.cache_dir().glob("token-*.json") if C.cache_dir().exists() else []:
        f.unlink(missing_ok=True)
    _out("Signed out here. The key itself still works until you revoke it in Settings → API keys.")
    return EXIT_OK


def cmd_whoami(a: argparse.Namespace) -> int:
    client = _client()
    me = client.whoami()
    info = {"url": client.settings.url, "organization_id": client.settings.organization_id,
            "project_id": client.settings.project_id, "user": me}
    if a.json:
        emit_json(info)
    else:
        _out(f"{me.get('email') or me.get('id')} on {client.settings.url}"
             + (f" (organization {client.settings.organization_id})" if client.settings.organization_id else ""))
    return EXIT_OK


def cmd_tools(a: argparse.Namespace) -> int:
    query = " ".join(a.words).strip() or None
    body = _client().tools(query, limit=a.limit)
    tools = body.get("tools") or []
    if not a.all and not query:
        core = [t for t in tools if t.get("core")]
        tools = core or tools
    if a.json:
        emit_json(tools)
        return EXIT_OK
    if not tools:
        _out("Nothing matches. Try other words." if query else "No tools available to you here.")
        return EXIT_OK
    _out(tools_table(tools))
    if not query and not a.all:
        _out(f"\n{len(tools)} everyday tools of {body.get('total', len(tools))}. "
             "Search by need (`aicser tools run a pipeline`) or list all with --all.")
    return EXIT_OK


def cmd_describe(a: argparse.Namespace) -> int:
    t = _client().tool(a.tool)
    if a.json:
        emit_json(t)
        return EXIT_OK
    _out(f"{t['name']} — {t.get('effect', '')}\n{t.get('description', '')}\n\nArguments (? = optional):")
    _out("\n".join(schema_lines(t.get("input_schema") or {})))
    return EXIT_OK


def _confirm(response: Dict[str, Any], assume_yes: bool) -> Optional[bool]:
    """True to go ahead, False declined, None when nobody can be asked (not a terminal, no --yes)."""
    if assume_yes:
        return True
    if not _interactive():
        return None
    preview = response.get("preview") or {}
    _err(f"\nThis {response.get('effect') or 'changes shared work'}.")
    if preview.get("title"):
        _err(f"  {preview['title']}")
    for change in (preview.get("changes") or [])[:12]:
        before, after = change.get("before"), change.get("after")
        detail = f": {before} → {after}" if before not in (None, "") or after not in (None, "") else ""
        _err(f"  • {change.get('field')}{detail}")
    answer = input("Go ahead? [y/N] ").strip().lower()
    return answer in ("y", "yes")


def run_tool(name: str, arguments: Dict[str, Any], *, assume_yes: bool, as_json: bool, quiet: bool = False) -> int:
    client = _client()
    response = client.call(name, arguments)
    if response.get("status") == "confirmation_required":
        decision = _confirm(response, assume_yes)
        if decision is None:
            if as_json:
                emit_json(response)
            else:
                _err(f"{name} {response.get('effect')}: run it again with --yes to confirm.")
            return EXIT_CONFIRM
        if not decision:
            _err("Nothing changed.")
            return EXIT_OK
        response = client.call(name, arguments, confirm=True)
    if response.get("undo"):
        C.write_cache(UNDO_CACHE, {"tool": name, **response["undo"], "at": time.time()})
    if as_json:
        emit_json(response)
    elif not quiet:
        _out(pretty(response.get("result")))
        if response.get("undo"):
            _err("Changed. `aicser undo` takes it back.")
    return EXIT_OK


def cmd_run(a: argparse.Namespace) -> int:
    schema = None
    if a.words or not a.args:
        schema = (_client().tool(a.tool) or {}).get("input_schema")
    arguments = parse(a.words, schema, a.args)
    return run_tool(a.tool, arguments, assume_yes=a.yes, as_json=a.json)


def cmd_ask(a: argparse.Namespace) -> int:
    question = " ".join(a.question).strip()
    if not question:
        _err('Ask something, e.g. aicser ask "revenue by region last quarter"')
        return EXIT_USAGE
    args: Dict[str, Any] = {"question": question}
    if a.source:
        args["data_source_id"] = a.source
    response = _client().call("ask", args)
    if a.json:
        emit_json(response)
        return EXIT_OK
    result = response.get("result") or {}
    _out(str(result.get("answer") or result.get("message") or pretty(result)))
    for finding in (result.get("findings") or result.get("insights") or [])[:6]:
        _out(f"  • {finding.get('text') if isinstance(finding, dict) else finding}")
    if result.get("sql"):
        _err(f"\nSQL: {result['sql']}")
    needed = result.get("data_source_needed") or {}
    if needed.get("sources"):
        _err("\nThat answer isn't from your data: pick the source it's about and ask again with --source:")
        for src in needed["sources"][:10]:
            _err(f"  {src['id']}  {src.get('name') or ''}  ({src.get('type') or ''})")
    return EXIT_OK


def cmd_agent(a: argparse.Namespace) -> int:
    goal = " ".join(a.goal).strip()
    if not goal:
        _err('Give the task, e.g. aicser agent "build a weekly sales deck from the orders data"')
        return EXIT_USAGE
    client = _client()
    started = client.call("agent__start_task", {"goal": goal, **({"data_source_id": a.source} if a.source else {})})
    task = (started.get("result") or {}).get("data") or {}
    task_id = task.get("id")
    if not a.watch or not task_id:
        if a.json:
            emit_json(task)
        else:
            _out(f"Started task {task_id}. Follow it with `aicser run agent__get_task run_id={task_id}`.")
        return EXIT_OK
    seen_steps = 0
    shown_wait = False
    while True:
        task = (client.call("agent__get_task", {"run_id": task_id}).get("result") or {}).get("data") or {}
        plan = task.get("plan") or []
        if not a.json:
            done = [p for p in plan if p.get("status") == "done"]
            for p in done[seen_steps:]:
                _err(f"  ✓ {p.get('label')}" + (f" — {p['result']}" if p.get("result") else ""))
            seen_steps = len(done)
        status = task.get("status")
        if status == "waiting_approval" and not shown_wait:
            pending = task.get("pending") or {}
            kind = pending.get("type")
            if kind == "plan":
                _err("\nThe agent drafted a plan; it starts on its own unless you change it in Automations.")
            elif kind == "question":
                _err(f"\nThe agent asks: {pending.get('question')}\nAnswer it in Automations; this keeps following.")
            else:
                tool = (pending.get("tool_call") or {}).get("name") or pending.get("tool") or "a change"
                _err(f"\nThe agent wants to run {tool} and waits for your approval in Automations.")
            shown_wait = True
        if status in TERMINAL:
            break
        time.sleep(a.interval)
    if a.json:
        emit_json(task)
    elif task.get("status") == "completed":
        _out("\n" + str((task.get("result") or {}).get("answer") or "Done."))
    else:
        _err(f"\nThe task {task.get('status')}: {task.get('error') or ''}".rstrip(": "))
        return EXIT_FAIL
    return EXIT_OK


def cmd_undo(a: argparse.Namespace) -> int:
    last = C.read_cache(UNDO_CACHE)
    if not last or not last.get("handler"):
        _err("Nothing to undo from here.")
        return EXIT_FAIL
    response = _client().undo(last["handler"], last.get("args") or {})
    C.clear_cache(UNDO_CACHE)
    if a.json:
        emit_json(response)
    else:
        _out(f"Took back the last change ({last.get('tool')}).")
    return EXIT_OK


def cmd_mcp(a: argparse.Namespace) -> int:
    if a.mcp_command == "serve":
        from aicser_cli.mcp_bridge import serve

        return serve()
    url = mcp_url(C.load().url)
    if a.print:
        _out(snippet(a.client, url, a.with_key))
        return EXIT_OK
    for line in install(a.client, url, scope=a.scope, with_key=a.with_key):
        _out(line)
    return EXIT_OK


def cmd_skill(a: argparse.Namespace) -> int:
    _out((Path(__file__).with_name("SKILL.md")).read_text(encoding="utf-8"))
    return EXIT_OK


# ── parser ───────────────────────────────────────────────────────────────────

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="aicser", description="Aicser from your terminal, scripts, CI and AI agents.")
    p.add_argument("--version", action="version", version=f"aicser {__version__}")
    sub = p.add_subparsers(dest="command")

    def add(name: str, func, help_text: str) -> argparse.ArgumentParser:
        sp = sub.add_parser(name, help=help_text, description=help_text)
        sp.add_argument("--json", action="store_true", help="exact JSON output")
        sp.set_defaults(func=func)
        return sp

    sp = add("login", cmd_login, "Sign in with an API key and save it (readable by you only).")
    sp.add_argument("--url", help="your Aicser API, e.g. https://api.aicser.com")
    sp.add_argument("--key", help="the API key (otherwise asked for, hidden)")
    sp.add_argument("--org", help="organization id to act in")
    add("logout", cmd_logout, "Forget the saved key on this machine.")
    add("whoami", cmd_whoami, "Who you are signed in as, and where.")
    sp = add("tools", cmd_tools, "List your everyday tools, or search all tools by need.")
    sp.add_argument("words", nargs="*", help="what you want to do")
    sp.add_argument("--all", action="store_true", help="every tool you may use")
    sp.add_argument("--limit", type=int, default=10)
    sp = add("describe", cmd_describe, "A tool's description and arguments.")
    sp.add_argument("tool")
    sp = add("run", cmd_run, "Run a tool with key=value arguments.")
    sp.add_argument("tool")
    sp.add_argument("words", nargs="*", metavar="key=value", help="arguments; value @file reads a file")
    sp.add_argument("--args", help="arguments as a JSON object (or @file.json)")
    sp.add_argument("--yes", "-y", action="store_true", help="confirm changes without asking")
    sp = add("ask", cmd_ask, "Ask a business question on governed data.")
    sp.add_argument("question", nargs="*")
    sp.add_argument("--source", help="data source id")
    sp = add("agent", cmd_agent, "Hand Aicser Agent a task and follow it.")
    sp.add_argument("goal", nargs="*")
    sp.add_argument("--source", help="data source id to start from")
    sp.add_argument("--no-watch", dest="watch", action="store_false", help="start it and return")
    sp.add_argument("--interval", type=float, default=3.0, help=argparse.SUPPRESS)
    add("undo", cmd_undo, "Take back the last change made from this machine.")
    sp = add("mcp", cmd_mcp, "Use Aicser from AI coding tools over MCP.")
    msub = sp.add_subparsers(dest="mcp_command", required=True)
    inst = msub.add_parser("install", help="connect an AI tool to Aicser")
    inst.add_argument("--client", required=True, choices=CLIENTS)
    inst.add_argument("--scope", choices=("user", "project"), default="user",
                      help="user-wide (default) or this folder")
    inst.add_argument("--with-key", action="store_true",
                      help="sign in with your API key (referenced, never stored) instead of OAuth")
    inst.add_argument("--print", action="store_true", help="show the configuration instead of writing it")
    msub.add_parser("serve", help="run as a local stdio MCP server (needs aicser[mcp])")
    add("skill", cmd_skill, "Print the SKILL.md that teaches an AI agent to use this CLI.")
    return p


def dispatch(argv: List[str]) -> int:
    parser = build_parser()
    try:
        a = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code or 0)
    if not getattr(a, "func", None):
        parser.print_help()
        return EXIT_OK
    try:
        return a.func(a)
    except ArgumentError as exc:
        _err(str(exc))
        return EXIT_USAGE
    except InstallError as exc:
        _err(str(exc))
        return EXIT_FAIL
    except AicserError as exc:
        if getattr(a, "json", False):
            emit_json({"error": exc.message, "status": exc.status})
        else:
            _err(exc.message)
        return EXIT_FAIL
    except KeyboardInterrupt:
        _err("Stopped.")
        return EXIT_FAIL


COMMANDS = {"login", "logout", "whoami", "tools", "describe", "run", "ask", "agent", "undo", "mcp", "skill", "help"}


def repl() -> int:
    _out(f"aicser {__version__} — type a command (tools, run, ask, agent…), or just ask a question. Ctrl-D to leave.")
    while True:
        try:
            line = input("aicser> ").strip()
        except (EOFError, KeyboardInterrupt):
            _out()
            return EXIT_OK
        if not line:
            continue
        if line in ("exit", "quit"):
            return EXIT_OK
        try:
            words = shlex.split(line)
        except ValueError as exc:
            _err(str(exc))
            continue
        if words[0] == "help":
            build_parser().print_help()
            continue
        dispatch(words if words[0] in COMMANDS else ["ask", line])


def main(argv: Optional[List[str]] = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if not argv and _interactive():
        return repl()
    return dispatch(argv)
