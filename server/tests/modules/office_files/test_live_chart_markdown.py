"""A live Aicser chart in a document is one Markdown line, both ways."""

from src.modules.office_files import markdown_doc as M


def test_chart_lines_become_live_chart_blocks_and_back():
    md = "# Sales\n\nIntro.\n\n[[chart:3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90|Revenue by month]]\n\n- a"
    blocks = M.markdown_to_blocks(md)
    assert [b["type"] for b in blocks] == ["heading", "paragraph", "liveChart", "bulletList"]
    assert blocks[2]["attrs"] == {"chartId": "3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90", "caption": "Revenue by month"}
    assert M.doc_to_markdown({"type": "doc", "content": blocks}) == md


def test_chart_lines_in_code_and_odd_ids_stay_text():
    blocks = M.markdown_to_blocks("```\n[[chart:abcdefgh12]]\n```\n\n[[chart:../x]]")
    assert [b["type"] for b in blocks] == ["codeBlock", "paragraph"]


def test_title_subtitle_contents_and_page_breaks_round_trip():
    md = ("[[title: Q3 *Board* Review]]\n\n[[subtitle: Prepared for the board]]\n\n[[toc:2]]\n\n# Summary\n\n"
          "Text.\n\n[[pagebreak]]\n\n# Detail")
    blocks = M.markdown_to_blocks(md)
    assert blocks[0]["attrs"] == {"blockStyle": "title"} and blocks[0]["content"][1]["marks"] == [{"type": "italic"}]
    assert blocks[2] == {"type": "tableOfContents", "attrs": {"maxLevel": 2}}
    assert {"type": "pageBreak"} in blocks
    assert M.doc_to_markdown({"type": "doc", "content": blocks}) == md


def test_page_setup_keeps_only_what_the_editor_offers():
    from src.modules.office_files.agent_tools import _split_page_ops, page_setup

    page = page_setup({"size": "letter", "orientation": "landscape", "margins": "huge", "header": "Acme · Confidential",
                       "pageNumbers": "footer", "pageNumberStyle": "pageOf", "differentFirstPage": True, "x": 1})
    assert page == {"size": "letter", "margins": "normal", "orientation": "landscape", "header": "Acme · Confidential",
                    "pageNumbers": "footer", "pageNumberStyle": "pageOf", "differentFirstPage": True}
    assert "header" not in page_setup({"header": ""}, page)
    doc_ops, page_ops = _split_page_ops([{"op": "append", "markdown": "x"}, {"op": "set_page", "page": {}}])
    assert [o["op"] for o in doc_ops] == ["append"] and len(page_ops) == 1
