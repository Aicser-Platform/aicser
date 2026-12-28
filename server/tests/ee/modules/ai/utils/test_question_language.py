"""An answer comes back in the language of the question."""
from ee.modules.ai.utils.prompt_context import get_locale_instruction, question_locale


def test_scripts_name_their_language():
    assert question_locale("តើសាខាណាមានប្រាក់កម្ចីច្រើនជាងគេ?") == "km"
    assert question_locale("สาขาไหนมีสินเชื่อมากที่สุด") == "th"
    assert question_locale("どの支店のローンが一番多いですか") == "ja"
    assert question_locale("哪个分行的贷款最多") == "zh"
    assert question_locale("Chi nhánh nào có nhiều khoản vay nhất?") == "vi"
    assert question_locale("Which branch has the most loans?") == ""
    assert question_locale("Revenue by orders_2024 តាមខែ") == ""  # a few Khmer letters in a mostly Latin question


def test_a_khmer_question_is_answered_in_khmer_whatever_the_interface():
    state = {"query": "តើសាខាណាមានប្រាក់កម្ចីច្រើនជាងគេ?", "agent_context": {"locale": "en"}}
    assert "answer in Khmer" in get_locale_instruction(state)


def test_an_english_question_with_a_khmer_interface_is_answered_as_asked():
    state = {"query": "Which branch has the most loans?", "agent_context": {"locale": "km"}}
    assert get_locale_instruction(state) == "**Language**: Answer in the language the question is written in."
    assert "Khmer" in get_locale_instruction({"query": "ok", "agent_context": {"locale": "km"}})
