---
name: aicser
description: Use Aicser (governed analytics and business work) from the shell — ask questions of company data, run pipelines, build dashboards, documents and slides, train models, and hand whole tasks to Aicser Agent — as the signed-in person, under their permissions. Use when a task needs the organization's data, metrics, reports or Aicser assets.
---

# Aicser CLI

Everything runs as the person whose API key is configured, with their permissions, row-level
security and plan. Use `--json` for exact output.

## Find the right tool

```bash
aicser tools --json                       # everyday tools
aicser tools "run a pipeline" --json      # search every tool by need (returns input schemas)
aicser describe <tool> --json             # one tool's arguments
```

Prefer governed tools: `list_metrics` / `query_metric` for official numbers, `ask` for business
questions, `run_query` only for precise lookups. Never invent numbers: every figure must come from
a tool result.

## Work like an expert

Before multi-step work (a prediction model, feature preparation, a forecast, an AI decision, a
pipeline, metric definitions, a report or deck), read the playbook for that role and follow its
steps:

```bash
aicser run playbooks --json                       # the roles, one line each
aicser run playbooks name=data-scientist --json   # one playbook in full
```

## Run

```bash
aicser ask "revenue by region last quarter" --json
aicser run list_data_sources --json
aicser run run_query data_source_id=<id> sql="select count(*) from orders" --json
aicser run docs_create title="Q3 review" markdown=@review.md --json
aicser run slides_create --args @deck.json --json
aicser agent "build a weekly sales deck from the orders data" --json   # a whole task, followed to the end
```

Arguments are `key=value` (typed by the tool's schema; `@file` reads a file) or `--args` with a
JSON object.

## Changes need the person

A tool that changes shared work or reaches outside the company returns
`{"status": "confirmation_required", ...}` and exits with code 3. **Show the person what it will
change and ask them**; only after they agree, repeat the same command with `--yes`. Never add
`--yes` on your own. Payments, deletions and sign-in steps are never available here — the person
does them in Aicser. `aicser undo` takes back the last change made from this machine.

Exit codes: 0 done · 1 failed (message on stderr, or `{"error": …}` with --json) · 2 bad usage ·
3 needs the person's confirmation.
