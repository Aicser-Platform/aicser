"""What one AI task may use, on top of what its person may: a limit that travels with the task.

A task runs as a person, with that person's access. Some tasks are held below it: an assistant with its own data and
documents, a read-only sub-task, a task whose person switched some tools off. The envelope says so once and the Kernel
enforces it wherever the work happens: which tools are offered or callable (tool_access.entitled_tools), which
connections can be read (DataSourceAccessService) and which document libraries (knowledge access). It only ever takes
away: nothing here grants anything.

The task sets it for its own asyncio task (``use``); the sandbox keeps a copy for its callbacks (``dump``/``load``).
Work that isn't an AI task has no envelope and is unaffected.
"""

from __future__ import annotations

import contextvars
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Dict, FrozenSet, Iterator, Optional

READ_ONLY = 0
EVERYTHING = 4


@dataclass(frozen=True)
class Envelope:
    max_tier: int = EVERYTHING
    disabled: FrozenSet[str] = frozenset()  # tools switched off for this task
    tools: Optional[FrozenSet[str]] = None  # only these tools (None: any)
    sources: Optional[FrozenSet[str]] = None  # only these connections (None: any the person may use)
    libraries: Optional[FrozenSet[str]] = None  # only these document libraries (None: any)

    def allows_tool(self, name: str, tier: int) -> bool:
        return int(tier) <= self.max_tier and name not in self.disabled and (self.tools is None or name in self.tools)

    def allows_source(self, source_id: Any) -> bool:
        return self.sources is None or str(source_id) in self.sources or str(source_id) in (self.libraries or ())

    def allows_library(self, source_id: Any) -> bool:
        return self.libraries is None or str(source_id) in self.libraries


def _some(value: Any) -> Optional[FrozenSet[str]]:
    return None if value is None else frozenset(str(v) for v in value)


def from_context(context: Optional[Dict[str, Any]]) -> Optional[Envelope]:
    """The envelope a task's context describes; None when nothing holds it below its person."""
    c = context or {}
    skill = (c.get("skill") or {}).get("tools") or None
    only = _some(c.get("tools_only"))
    if skill:
        only = frozenset(skill) if only is None else only & frozenset(skill)
    tier = c.get("max_tier")
    limits = c.get("limits") if isinstance(c.get("limits"), dict) else {}
    out = Envelope(max_tier=EVERYTHING if tier is None else int(tier), disabled=_some(c.get("disabled_tools") or ()) or frozenset(),
                   tools=only, sources=_some(limits.get("sources")), libraries=_some(limits.get("libraries")))
    return None if out == Envelope() else out


def narrowed(env: Optional[Envelope], *, tools: Any, sources: Any, max_tier: int) -> Envelope:
    """The envelope for a part of the task that may use only these tools and connections: what both allow, never more."""
    base = env or Envelope()
    only_tools = frozenset(str(t) for t in tools)
    # A library can also be read as a connection (allows_source), so a name counts as a library only if it passes both.
    only_sources = frozenset(str(s) for s in sources if base.allows_source(s))
    return Envelope(max_tier=min(base.max_tier, int(max_tier)), disabled=base.disabled,
                    tools=only_tools if base.tools is None else only_tools & base.tools,
                    sources=only_sources, libraries=frozenset(s for s in only_sources if base.allows_library(s)))


def dump(env: Optional[Envelope]) -> Optional[Dict[str, Any]]:
    if env is None:
        return None
    return {"max_tier": env.max_tier, "disabled_tools": sorted(env.disabled),
            "tools_only": None if env.tools is None else sorted(env.tools),
            "limits": {"sources": None if env.sources is None else sorted(env.sources),
                       "libraries": None if env.libraries is None else sorted(env.libraries)}}


load = from_context  # a dumped envelope reads like a task's context

_current: "contextvars.ContextVar[Optional[Envelope]]" = contextvars.ContextVar("ai_task_envelope", default=None)


def current() -> Optional[Envelope]:
    return _current.get()


@contextmanager
def use(env: Optional[Envelope]) -> Iterator[None]:
    """The envelope for what runs inside; always set, so a task never works under the one that started it."""
    token = _current.set(env)
    try:
        yield
    finally:
        _current.reset(token)
