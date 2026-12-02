# aicser

Aicser from your terminal, scripts, CI and any AI coding agent: ask questions of governed data,
run pipelines, build dashboards, documents and slides, train models, or hand Aicser Agent a whole
task — as you, with your permissions.

```bash
pip install aicser            # add [mcp] for the local MCP bridge: pip install "aicser[mcp]"
aicser login --url https://api.aicser.com      # paste an API key from Settings → API keys
aicser tools                                   # your everyday tools
aicser tools "run a pipeline"                  # search every tool by need
aicser ask "revenue by region last quarter"
aicser run docs_create title="Q3 review" markdown=@review.md
aicser agent "build a weekly sales deck from the orders data"
aicser                                         # interactive
```

- **Changes ask first.** A tool that changes shared work or reaches outside the company shows what
  it will change and asks before it runs; scripts pass `--yes`. `aicser undo` takes the last change
  back. Payments, deletions and sign-in steps stay in Aicser.
- **Scripts and agents.** Every command takes `--json`. Exit codes: 0 done, 1 failed, 2 bad usage,
  3 needs confirmation. In CI set `AICSER_URL` and `AICSER_API_KEY` (and optionally `AICSER_ORG`,
  `AICSER_PROJECT`) instead of logging in. `aicser skill` prints a `SKILL.md` for AI agents.
- **AI coding tools.** `aicser mcp install --client vscode|cursor|claude-code|claude-desktop`
  connects them to Aicser's MCP server. By default they sign in with OAuth and nothing secret is
  written; `--with-key` refers to your key instead (VS Code asks for it, Cursor and Claude Code read
  `AICSER_API_KEY`). `--print` shows the configuration without writing it. `aicser mcp serve` runs
  Aicser as a local stdio server for clients that only start local servers.
- **Your key.** It is saved in `~/.config/aicser/config.json`, readable by you only, and swapped for
  a 15-minute session token for each use. `aicser logout` forgets it here; revoke it in Settings.

Standard library only (Python 3.9+); the MCP bridge needs the `mcp` extra. Licensed under Apache-2.0.
