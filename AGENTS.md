# Aicser — Agent Context

This file is the canonical project brain for AI coding agents (Cursor, Claude Code, GitHub Copilot, etc.). Read it before making non-trivial changes.

**Related docs:** [CONTRIBUTING.md](CONTRIBUTING.md) · [README.md](README.md) · [client/DEVELOPMENT.md](client/DEVELOPMENT.md) · [server/ARCHITECTURE.md](server/ARCHITECTURE.md) · [server/docs/README.md](server/docs/README.md) (lakehouse, semantic layer IA, governance) · [qa/README.md](qa/README.md) (optional UI browser QA track — does not affect default Docker)

---

## What is Aicser?

**Aicser** (AI Data Scientist) is an open-source AI-powered data analytics and visualization platform. Users connect data sources, ask questions in natural language, get SQL, and build interactive charts and dashboards.

---

## Repository layout

| Path          | Edition                      | License           |
| ------------- | ---------------------------- | ----------------- |
| `server/src/` | Community (CE)               | AGPL-3.0          |
| `server/ee/`  | Enterprise (EE)              | Private submodule |
| `client/src/` | Community (CE)               | AGPL-3.0          |
| `client/ee/`  | Enterprise (EE)              | Private submodule |
| `deploy/`     | Docker Compose stacks        | —                 |
| `packages/`   | Shared packages (e.g. embed) | —                 |

The public monorepo ships CE. EE lives in private git submodules and loads at runtime when licensed.

---

## Tech stack

### Backend (`server/`)

- **Python 3.11+**, **FastAPI** (async Uvicorn)
- **SQLAlchemy 2.0 async**, **PostgreSQL**, **Alembic**
- DB connectors: asyncpg, aiomysql, aioodbc, Snowflake, BigQuery, ClickHouse, Redshift
- **LiteLLM**, **LangChain**, optional **LangGraph** for AI orchestration
- **Redis** (cache/queue; in-memory fallback)
- **Pandas**, **DuckDB**, **NumPy**, **Scikit-learn**, **Prophet**
- **pytest** + **pytest-asyncio**, **Pydantic BaseSettings**

### Frontend (`client/`)

- **Next.js 16** (App Router), **React 19**, **TypeScript**
- **aicser-ui** (Radix UI + Tailwind CSS; Ant Design 6 retained only in `ThemeProvider` / `BrandThemeProvider` while legacy `.ant-*` CSS winds down), **Zustand**, **TanStack React Query**
- **ECharts** / **Recharts**, **DuckDB WASM**, **Socket.IO** (EE collaboration)
- **Tailwind CSS**, **next-intl**, **Ace/Monaco** editors
- Path alias: `@/*` → `./src/*`

---

## CE vs EE

### Edition detection

```python
# server/src/core/edition.py
def is_ee_enabled() -> bool:
    edition = os.getenv("AISER_EDITION", "community").strip().lower()
    if edition in ("enterprise", "ee"):
        return True
    if os.getenv("AISER_EDITION_LICENSE_KEY", "").strip():
        return True
    return False
```

Frontend: `NEXT_PUBLIC_EDITION=enterprise` (see README).

### Module shadowing (EE overrides CE)

EE modules shadow CE via `__path__` redirect in CE stubs:

```python
# server/src/modules/<module>/__init__.py
_ee_path = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "ee", "modules", "<module>"))
if os.path.isdir(_ee_path):
    __path__ = [_ee_path]
```

Application code always imports `src.modules.*` — shims redirect to `ee/modules/*` when present.

### CE server modules (`server/src/modules/`)

`authentication`, `charts`, `dashboards`, `data`, `queries`, `knowledge`, `notifications`, `onboarding`, `pricing`, `translations`, `user`, `feed`, `debug`, `embed`

**CE shims (EE-only at runtime):** `ai` and `chats` are `__path__` redirect stubs only. When EE is enabled, imports resolve to `server/ee/modules/ai/` and `server/ee/modules/chats/`; routers register conditionally in `server/src/core/router.py`.

### EE-only modules

`organizations`, `authentication` (Supabase SSO/RBAC override), `billing`, `alerts`, `bi_sync`, `catalog`, `lakehouse`, `platform`, `schedule_email`, `telegram`, `teams`, `knowledge_connectors`, `collaboration`, `ai`, `chats`, `project`, `invitations`

**AI orchestration (EE):** LangGraph via `POST /ai/analyze` is the canonical chat path. Legacy `chats/core/ai_flows` is deprecated.

### Product layers (SKU, not settings rows)

Settings RBAC rows are **not** products. Quote and staff these layers:

| Layer  | SKU                                              | What it is                                                                  |
| ------ | ------------------------------------------------ | --------------------------------------------------------------------------- |
| Kernel | (every paid SKU)                                 | Org/project/RBAC, QueryIdentity + RLS, credentials, chart/dashboard objects |
| Core   | Analyze · Ask · Govern                           | BI work, NL chat, semantic/ontology/catalog/audit/SCIM                      |
| Add-on | Operate · Decide · Platform · Channel · Industry | Alerts, Decision OS, lake/pipelines, embed/MCP/Slack/Teams, domain packs    |

Canonical map: `server/ee/modules/pricing/sku_catalog.py` and `client/src/constants/skuCatalog.ts`. Sidebar IA stays job-first (Ask, feed, dashboards, alerts, then Analyze / Predict / Data); items hide by SKU feature + permission, they do not get reshuffled.

### Hard rules

1. **CE must never import EE directly** — no `from ee...`, `import_module("ee...")` or `from client/ee` in CE code. Use `src.modules.<name>` for shimmed modules and `src.enterprise.<rest>` for EE files that sit next to a CE module with its own code (e.g. `src.enterprise.modules.data.services.*`); both are the same module object as `ee.*` (`src/core/ee_import_alias.py`). `tests/test_module_conventions.py` enforces this.
2. **EE extends CE** via shims, conditional routers, and frontend dynamic imports from `@/ee`.
3. **Gate EE routes** with `is_ee_enabled()` on the backend; use `PermissionGuard` on EE frontend features.
4. **Add-ons must not import add-ons.** An add-on may depend on Kernel plus one core host (Analyze, Ask, or Govern). Shared behavior belongs in Kernel or that host — not a new cross-add-on import.
5. **New surfaces declare a SKU** (nav key and/or plan feature on the catalog). Do not borrow `knowledge:search` for ontology, semantic, alerts, or catalog — use `ontology:*`, `semantic:*`, `alert:*`, `catalog:*`.
6. **Lakehouse & governance** — Storage, compute, movement, and govern are **four contracts** (see `server/docs/lakehouse-product.md`). UI hub: `/lakehouse`. Do **not** add duplicate RLS, credentials, or metric SSOT under Pipelines or Lakehouse; deep-link to Data source policies, Semantic layer, Catalog, and Settings audit. Regulated/bank playbook: `server/docs/regulated-enterprise-governance.md`. Doc index: `server/docs/README.md`.
7. **Plug-ins** — one manifest per Plug-in (`server/plugins/<name>/` for CE, `server/ee/plugins/<name>/` for EE) contributes Visuals, Connectors, AI Skills and MCP Connections; a Plug-in is Active only when `Installed ∧ Entitled ∧ Enabled` for the org (or `"instance"` scope in CE). Plug-ins depend only on the Plug-in SDK and Kernel, never on each other. Terms: [GLOSSARY.md](GLOSSARY.md). Decisions: [docs/adr/0001](docs/adr/0001-one-manifest-all-contributions.md), [0002](docs/adr/0002-runtime-esm-visuals-host-echarts.md), [0003](docs/adr/0003-entry-points-slim-full-images.md).
8. **No AI attribution** — commit messages, pushes, and PR titles/descriptions must not mention Claude or any AI tool: no `Co-Authored-By: Claude …` trailer, no "Generated with Claude Code" line.

---

## Backend module conventions

```
server/src/modules/<module_name>/
├── __init__.py          # optional EE path shim
├── models.py            # SQLAlchemy ORM
├── schemas.py           # Pydantic request/response
├── router.py            # FastAPI APIRouter
├── service.py           # async business logic
├── repository.py        # optional data access
├── tool_policy.py       # which routes agents, MCP and the CLI may call
└── services/ or utils/  # helpers for large modules
```

Every route is decided in its module's `tool_policy.py`: `tool(tier, description, permission=…, sku=…)` or `hidden(reason)`. Exposed routes become tools called in process as the person (`src/core/route_invoker.py`), so the route's own checks apply. A new undecided route fails `tests/core/test_route_policy.py`; deciding an old one removes its line from `tests/core/route_policy_undecided.txt`. Route ids are `<area>.<function>` (`src/core/route_ids.py`). A tool's permission and plan feature come from what its route enforces (method-based RBAC guards and `require_plan_feature` carry markers), so set `permission=` only for a stricter check inside the handler.

Agents see the **core** tools up front and reach the rest with `find_tools` (`src/core/tool_search.py`); route tools are found on demand unless `core=True`. One access rule serves the agent, MCP and the CLI: `src/core/tool_access.py`. The MCP server (`server/ee/modules/mcp_server/server.py`, official `mcp` SDK, stateless HTTP) lists core tools plus `find_tools` / `use_tool`, saved skills as prompts and data sources as resources; changes wait for the person (`approvals.py`: in-client form on MCP 2026-07-28 clients, otherwise an approval link), tier-4 tools are never offered.

Register routers in `server/src/core/router.py` (most modules) or `server/src/main.py` for optional EE routers (`bi_sync`, `catalog`, `lakehouse`, `semantic_router`):

```python
from src.modules.<name>.router import <name>_router
api_router.include_router(<name>_router, prefix="/api/<name>", tags=["<name>"])
```

EE routers load conditionally:

```python
if is_ee_enabled():
    from src.modules.<ee_module>.router import <ee_module>_router
    api_router.include_router(...)
```

---

## Key domain models

| Entity            | Table                 | Notes                                                       |
| ----------------- | --------------------- | ----------------------------------------------------------- |
| User              | `users`               | id, user_id, email, role, tenant_id, onboarding_progress    |
| DataSource        | `data_sources`        | type, db_type, Fernet-encrypted `connection_config`, schema |
| Chart             | `charts`              | chart_type, chart_query (SQL), chart_options (JSONB)        |
| Dashboard         | `dashboards`          | config (JSONB)                                              |
| DashboardPage     | `dashboard_pages`     | layout_config, filters                                      |
| DashboardChart    | `dashboard_charts`    | layout (JSONB)                                              |
| Query             | `data_queries`        | natural_language_query, query_config                        |
| QueryPattern      | `query_patterns`      | nl_query, sql, embedding (pgvector)                         |
| KnowledgeDocument | `knowledge_documents` | chunk_count, status                                         |
| DocumentChunk     | `document_chunks`     | content, embedding                                          |
| Notification      | `notifications`       | type, message, is_read                                      |

- Credentials: Fernet-encrypt before storing in JSONB; never log decrypted values.
- EE multi-tenancy: models carry `tenant_id`.

---

## Database patterns

```python
async with AsyncSession(engine) as session:
    result = await session.execute(select(Model).filter_by(id=record_id))
    record = result.scalar_one_or_none()
```

- Migrations: `server/alembic/versions/` via `alembic revision --autogenerate -m "..."`.
- Use CE head: `alembic -x edition=ce upgrade head` (EE head separately).
- UUID PKs via `gen_random_uuid()`; JSONB for flexible config.

---

## Frontend conventions

- Components: `client/src/components/<Category>/ComponentName.tsx`
- API: `fetchApi` in `client/src/utils/api.ts` (or hooks in `client/src/hooks/`)
- State: Zustand in `client/src/stores/`; server state via React Query
- Routing: App Router — `(dashboard)/` protected, `(auth)/` public
- EE UI: `client/ee/src/ee/`; gate with `PermissionGuard.tsx`
- i18n: all user-facing strings via `next-intl`; messages in `client/src/messages/`

---

## Testing

**Backend** (`server/tests/`):

- `@pytest.mark.asyncio` with fixtures from `conftest.py` (`async_client`, `db_session`, `test_user`)
- Integration: `tests/integration/`; module tests: `tests/modules/`
- Mock LLM and external APIs in unit tests

**Frontend:** React Testing Library next to components.

---

## Checks before a change is done

Run these and fix what they report; a change is not finished while one fails. CI runs the same ones (`.github/workflows/ci.yml`, `security.yml`). Never skip a test, loosen a rule or add an exception just to make a check pass: say what fails and why.

| Check           | Command                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| Format + ruff   | `python3 scripts/check_changed.py` (`--fix` formats)                                                    |
| ESLint, CSS     | `cd client && npm run lint && npm run lint:css` (0 errors)                                              |
| Vitest          | `cd client && npm run test`                                                                             |
| Pytest          | `cd server && python -m pytest -q --import-mode=importlib --ignore=tests/integration`                   |
| Translations    | `python3 scripts/sync_i18n_from_en.py` (fills missing keys in English; commit the result)               |
| Python packages | `python3 scripts/audit_python.py`                                                                       |
| Node packages   | `cd client && npm audit --omit=dev --audit-level=high`                                                  |
| Secrets         | `docker run --rm -v "$PWD:/repo" -w /repo ghcr.io/gitleaks/gitleaks:v8.21.2 git --redact --no-banner .` |

- **Format:** black (`server/pyproject.toml`) and prettier (`client/.prettierrc`). New files must be formatted and formatted files stay so; don't reformat older files in passing.
- **Pytest** needs a throwaway Postgres on `127.0.0.1:55432` (user and password `aicser`, with pgvector, migrated by `alembic upgrade heads`) and Redis; without it the row-level security tests skip. Install `requirements-full.txt`, and `bcrypt<4.1` on a Mac.
- **New tables** need row-level security, or a reason in `EXCLUDED`/`GLOBAL` (`tests/core/test_tenant_rls_coverage.py`).
- **Security exceptions:** a vulnerability with no fixed release goes in `scripts/audit_python.py` with its reason; update the package once there is one. A false secret goes in `.gitleaksignore`. A real one is revoked first. Tests use made-up keys only.

---

## Deployment

Compose stacks in `deploy/`:

- `docker-compose.ce.yml` — CE (Postgres, Redis, FastAPI, Next.js)
- `docker-compose.ee.yml` — EE (billing, catalog, ClickHouse, AI/chat)
- `docker-compose.dev.yml` — local dev with hot reload

Setup: copy repo-root `.env.example` → `deploy/.env` (see CONTRIBUTING.md).

Required env: `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET_KEY`, `AISER_EDITION`, `OPENAI_API_KEY` (or equivalent). EE also needs `AISER_EDITION_LICENSE_KEY`.

Production EE auth: **Supabase token exchange** (`SUPABASE_URL`, `JWT_SECRET`). Keycloak env vars are legacy hooks.

---

## Agent workflow rules

When implementing features, bug fixes, or refactors:

1. **Respect CE/EE boundaries** — use shims and conditional loading, not cross-edition imports.
2. **Async-first** — new service/repository methods must be `async def`.
3. **Security** — Fernet-encrypt credentials; validate at API boundary with Pydantic; never log secrets. Chat SQL runs under `QueryIdentity` with app-level RLS rewrite (`inject_predicates`) — see `server/ARCHITECTURE.md` “AI analytics execution path”.
4. **Module structure** — follow models / schemas / router / service layout for new backend modules.
5. **Migrations** — any model change needs an Alembic migration.
6. **Tests** — add pytest coverage for new business logic; mock external calls.
7. **Minimal diffs** — match existing style; no unrelated refactors or new dependencies without reason.
8. **i18n** — new UI strings go in `client/src/messages/en.json` (and other locales when applicable).
9. **Narration grounding** — numeric claims in chat insights are verified in `response_finalizer` via `narration_grounding` (T1/T2/T0); do not invent numbers in prompts as a substitute.

---

## Common API routes (reference)

```
POST   /auth/login
POST   /auth/refresh
GET    /api/users/me
GET/POST /data/datasources
POST   /data/test-connection
GET    /data/{id}/schema
POST   /data/{id}/query
GET/POST /charts
GET/POST /api/dashboards
POST   /api/queries
POST   /knowledge/create
POST   /knowledge/upload
POST   /knowledge/search
GET    /health
GET    /docs
```

EE-only routes (when enabled): `/ai`, `/chats`, organizations, billing, etc. — see `server/src/core/router.py`.

---

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.claude/scratch/<feature>/`. See `.claude/docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `.claude/docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `GLOSSARY.md` plus `docs/adr/`. See `.claude/docs/agents/domain.md`.
