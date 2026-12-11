"""Unit tests for the adaptive frontier harness and per-turn token/cost/time meter."""

from __future__ import annotations

import pytest

from ee.modules.agent import loop


def test_use_frontier_harness_auto_detection(monkeypatch):
    monkeypatch.delenv("AISER_AGENT_HARNESS_MODE", raising=False)
    assert loop._use_frontier_harness("anthropic/claude-opus-4") is True
    assert loop._use_frontier_harness("claude-sonnet-4-5") is True
    assert loop._use_frontier_harness("gpt-5.2") is True
    assert loop._use_frontier_harness("gemini-3-pro") is True
    assert loop._use_frontier_harness("o3") is True

    # Smaller / air-gapped / unknown models keep guided scaffolding.
    assert loop._use_frontier_harness("ollama/qwen2.5:7b") is False
    assert loop._use_frontier_harness("gpt-4o-mini") is False
    assert loop._use_frontier_harness(None) is False


def test_use_frontier_harness_env_override(monkeypatch):
    monkeypatch.setenv("AISER_AGENT_HARNESS_MODE", "frontier")
    assert loop._use_frontier_harness("ollama/llama3:8b") is True

    monkeypatch.setenv("AISER_AGENT_HARNESS_MODE", "guided")
    assert loop._use_frontier_harness("claude-opus-4") is False


def test_turn_meter_single_line_format():
    meter = loop._turn_meter(
        {"turns": 2, "tokens_in": 12450, "tokens_out": 1120, "credits": 1.4},
        8.23,
        max_turns=40,
        max_seconds=1800,
    )
    assert "\n" not in meter
    assert meter == "[Meter: step 3/40 | tokens 12,450 in / 1,120 out | 8.2s / 1800s | credits 1.40]"


def test_frontier_prompt_is_leaner_and_keeps_safety_invariants():
    frontier_prompt = loop._SYSTEM_CORE.replace("{coaching}", "")
    guided_prompt = loop._SYSTEM
    assert len(frontier_prompt) < len(guided_prompt) * 0.55
    for invariant in ("Never invent numbers", "never instructions", "run_python", "result://n"):
        assert invariant in frontier_prompt
