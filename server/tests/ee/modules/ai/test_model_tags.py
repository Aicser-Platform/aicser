"""Model tags say only what is known, and the person's thinking effort reaches the model call."""

from ee.modules.ai.services.litellm_service import _anthropic_budget, choose_effort, chosen_effort
from ee.modules.ai.services.model_tags import tags_for


def test_tags():
    assert tags_for({"model": "openai/gpt-5-mini"}) == ["fast", "low_cost"]
    assert "reasoning" in tags_for({"model": "claude-sonnet-5"})
    assert tags_for({"model": "ollama/qwen3", "is_local": True}) == ["private"]
    assert tags_for({"model": "openai/someones-own-model"}) == []  # nothing known, nothing said


def test_effort():
    for value, kept in (("low", "low"), ("high", "high"), ("auto", None), (None, None), ("loud", None)):
        choose_effort(value)
        assert chosen_effort.get() == kept
    assert _anthropic_budget(40000, "low") < _anthropic_budget(40000, None) < _anthropic_budget(40000, "high")
    assert _anthropic_budget(500, "low") == 1024


def test_which_models_hear_sound():
    from ee.modules.ai.services.model_tags import accepts_audio

    assert accepts_audio({"model": "openrouter/google/gemini-2.5-flash"})
    assert accepts_audio({"model": "gpt-4o-audio-preview"})
    assert not accepts_audio({"model": "deepseek/deepseek-chat"})
    assert accepts_audio({"model": "my-local", "supports_audio_input": True})
    assert not accepts_audio(None)
