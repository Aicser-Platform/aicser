"""Tests for structured web page extraction in web_tools.py."""

from __future__ import annotations

from ee.modules.ai.web_tools import page_text


def test_page_text_preserves_main_headings_and_markdown_tables():
    html = """
    <html>
      <head><title>Pricing</title></head>
      <body>
        <nav>Home | Docs | Login</nav>
        <main>
          <h1>Enterprise Plans</h1>
          <p>Transparent annual pricing for teams.</p>
          <table>
            <tr><th>Plan</th><th>Price</th></tr>
            <tr><td>Pro</td><td>$49</td></tr>
          </table>
        </main>
        <footer>Copyright 2026</footer>
      </body>
    </html>
    """
    out = page_text(html)
    assert out["title"] == "Pricing"
    assert "Home | Docs | Login" not in out["text"]
    assert "# Enterprise Plans" in out["text"]
    assert "| Plan | Price |" in out["text"]
    assert "| --- | --- |" in out["text"]
    assert "| Pro | $49 |" in out["text"]
