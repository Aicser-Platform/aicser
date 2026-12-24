# Contributing to Aicser

Thank you for your interest in contributing! This guide explains how the project is structured across the Community Edition (CE) and Enterprise Edition (EE) so you can develop confidently in either.

---

## Repository Structure

Aicser uses a **monorepo + submodule** model:

```
aicser/                        ← Public CE monorepo (this repo)
├── server/
│   ├── src/                   ← CE server source (Python / FastAPI)
│   └── ee/                    ← Git submodule → aicser-ee-server (private)
├── client/
│   ├── src/                   ← CE client source
│   └── ee/                    ← Git submodule → aicser-ee-client (private)
├── deploy/
│   ├── docker-compose.ce.yml  ← CE stack
│   ├── docker-compose.ee.yml  ← EE stack
│   ├── docker-compose.dev.yml        ← Shared local dev services
│   ├── docker-compose.dev.ce.yml     ← CE development overrides
│   ├── docker-compose.dev.ee.yml     ← EE development overrides
│   └── docker-compose.dev.extras.yml ← Optional warehouse/worker/observability
└── .gitmodules                ← Submodule definitions
```

| Repo               | Visibility | Contains                                                     |
| ------------------ | ---------- | ------------------------------------------------------------ |
| `aicser`           | Public     | CE code + submodule pointers for `server/ee` and `client/ee` |
| `aicser-ee-server` | Private    | EE-only server modules                                       |
| `aicser-ee-client` | Private    | EE-only client modules                                       |

> **Note:** If you do not have access to the EE private repos, the `server/ee` and `client/ee` directories will be empty. The CE platform runs fully without them.

---

## CE vs EE — What Goes Where

### Community Edition (CE)

CE code lives under `server/src/` and `client/src/`. These features are open-source (AGPL-3.0) and available to everyone.

**CE server modules** (`server/src/modules/`):

| Module           | Description                   |
| ---------------- | ----------------------------- |
| `authentication` | Basic user auth (JWT)         |
| `charts`         | Chart creation and management |
| `dashboards`     | Dashboard builder             |
| `data`           | Data source connections       |
| `queries`        | SQL query engine              |
| `knowledge`      | Knowledge base                |
| `notifications`  | In-app notifications          |
| `onboarding`     | User onboarding flows         |
| `pricing`        | Pricing page (CE tier info)   |
| `translations`   | i18n support                  |
| `user`           | User profile management       |
| `feed`           | Activity feed                 |
| `debug`          | Debug utilities               |


## How CE and EE Coexist at Runtime

EE modules are loaded **only when** the platform detects an Enterprise license. This is controlled by two environment variables:

```bash
AISER_EDITION=enterprise          # explicitly set edition
AISER_EDITION_LICENSE_KEY=<key>   # presence of a key also enables EE
```

If neither is set, the platform runs in **Community Edition** mode.

### Import Shim Pattern

EE modules shadow the CE module namespace using `__path__` redirect shims. For every EE module, there is a corresponding stub in `server/src/modules/<module>/__init__.py`:

```python
# server/src/modules/organizations/__init__.py
import os as _os
_ee_path = _os.path.normpath(_os.path.join(_os.path.dirname(__file__), "..", "..", "..", "ee", "modules", "organizations"))
if _os.path.isdir(_ee_path):
    __path__ = [_ee_path]
```

This means application code always imports from `src.modules.*` — the shim transparently redirects to `ee/modules/*` when the EE directory is present.

---

## Setting Up for Development

### Local Development with Hot Reload

The development stack runs one edition at a time. The Make targets stop the
other edition before starting the requested one.

```bash
cp .env.example .env

# Community Edition: Postgres, Redis, server, and one client
docker compose -f docker-compose.dev.ce.yml up

# Enterprise Edition: live-reload dev (slow on WSL — webpack + volume mounts)
make -C deploy dev-ee

# Enterprise Edition: production-like images (faster day-to-day; rebuild on code change)
# UI http://localhost:3001 · API http://localhost:8001 · copy deploy/.env.example → deploy/.env.ee
make -C deploy ee
```

**Dev (`dev-ee`)** uses `http://localhost:3000` (client) and `http://localhost:8000` (API).
**Built EE (`make ee`)** uses **3001** / **8001** and includes the ARQ **worker** by default.
CE and EE use separate Compose projects,
networks, and named volumes, so their dependency and Next.js caches do not
overwrite each other.

Useful commands:

```bash
docker compose -f docker-compose.dev.ce.yml logs -f
make -C deploy dev-ee-logs
docker compose -f docker-compose.dev.ce.yml down

# Rebuild images only when dependencies or Dockerfiles change
docker compose -f docker-compose.dev.ce.yml build
make -C deploy dev-ee-build
```

If **`make ee` fails mid-build** (WSL memory, pip timeouts, or Next OOM):

```bash
# Build one service at a time (recommended on 8–16 GB RAM)
make -C deploy ee-serial

# Or stepwise: server image (API + ARQ worker), then client
make -C deploy ee-build-server
make -C deploy ee-client-light   # lower Next.js memory during build
make -C deploy ee-up             # start without rebuilding

# Give Docker Desktop / WSL ≥ 8 GB RAM; server pip layer is ~5 GB with CPU torch (not CUDA).
```

### Working on a 16 GB machine

The dev loop is memory-bound long before it is CPU-bound. On a 16 GB laptop the
container VM, `next dev`, an IDE and a browser together push the machine into
swap, which shows up as a slow editor rather than an obvious failure.

```bash
# Measure before changing anything: swap, compressed pages, top processes, container disk
make -C deploy dx-measure

# Run the client with a 1 GB heap and Turbopack instead of the default 4 GB webpack dev
cd client && npm run dev:turbo:lite
```

The container VM holds memory while containers run. Docker-compatible runtimes such as
Kiri put the VM to sleep about a minute after the last container stops, so stop the dev
containers whenever the work is frontend-only or translation-only:

```bash
make -C deploy dx-vm-stop    # stops the dev-lite containers; the VM then sleeps by itself
```

Builds leave dangling images behind. `make -C deploy dx-prune` removes stopped `aiser-dev-lite`
containers, dangling images and the two `dev-lite` images, and nothing else — **never** run
`system prune -a` or `volume prune` here, because the same VM usually holds images and volumes
from other projects.

Also close unrelated heavy applications (another IDE, a Gradle or Xcode build) during
an Aicser session. They are often the second largest consumer after the VM.

Optional services stay stopped during normal development:

```bash
make -C deploy dev-ee-warehouse
make -C deploy dev-ee-worker
make -C deploy dev-ee-observability
```

### CE Only

```bash
git clone https://github.com/Aicser-Platform/aicser.git
cd aicser
cp .env.example .env
docker compose -f docker-compose.ce.yml up -d
```

### CE + EE (requires EE repo access)

```bash
git clone --recurse-submodules https://github.com/Aicser-Platform/aicser.git
cd aicser/deploy
cp .env.example .env
# set AISER_EDITION=enterprise and AISER_EDITION_LICENSE_KEY=<your-key> in .env
docker compose -f docker-compose.ee.yml up -d
```

If you already cloned without submodules:

```bash
git submodule update --init --recursive
```

---

## Running Database Migrations

Migrations are managed with Alembic. Run them against a running stack:

```bash
docker run --rm \
  --network aiser-ce-network \
  -v $(pwd)/server/alembic/versions:/app/alembic/versions \
  -e DATABASE_URL="postgresql+asyncpg://postgres:<pass>@aiser-postgres-ce:5432/aiser_world_db" \
  -e SECRET_KEY=<secret> \
  -e ENVIRONMENT=production \
  deploy-server \
  alembic -c alembic.ini upgrade ce@head
```

To generate a new migration:

```bash
alembic -c alembic.ini revision --autogenerate -m "describe your change"
```

---

## Contributing Guidelines

- **CE contributions** — open a PR against this repo (`aicser`). All changes under `server/src/` and `client/src/` are welcome.
- **EE contributions** — work directly in the `server/ee` or `client/ee` submodule directories and push to the respective private repo. Update the submodule pointer in this repo with a follow-up commit.
- Follow existing code style; no new dependencies without discussion.
- Write tests for new business logic where possible.

---

## License

- `server/src/`, `client/src/` — [AGPL-3.0](LICENSE)
- `server/ee/`, `client/ee/` — Proprietary (see `server/ee/LICENSE`)
