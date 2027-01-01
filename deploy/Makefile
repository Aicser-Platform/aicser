DEPLOY_DIR := $(patsubst %/,%,$(dir $(abspath $(lastword $(MAKEFILE_LIST)))))
# Container runtime: docker when installed, else podman. Override: make CONTAINER=podman ...
CONTAINER  ?= $(if $(shell command -v docker 2>/dev/null),docker,podman)
COMPOSE    := $(CONTAINER) compose --project-directory $(DEPLOY_DIR)
# Hide podman's "Executing external compose provider" banner.
export PODMAN_COMPOSE_WARNING_LOGS ?= false
# Enable BuildKit by default so npm, Next.js, pip, and apt cache mounts work across builds.
export DOCKER_BUILDKIT ?= 1
export COMPOSE_DOCKER_CLI_BUILD ?= 1
DEV_BASE   := -f $(DEPLOY_DIR)/docker-compose.dev.yml
DEV_CE     := $(COMPOSE) -p aiser-dev-ce -f $(DEPLOY_DIR)/docker-compose.dev.ce.yml
DEV_LITE   := $(COMPOSE) -p aiser-dev-lite -f $(DEPLOY_DIR)/docker-compose.dev.lite.yml
DEV_EE     := AISER_EDITION=enterprise $(COMPOSE) -p aiser-dev-ee $(DEV_BASE) -f $(DEPLOY_DIR)/docker-compose.dev.ee.yml
DEV_CE_EXTRAS := $(DEV_CE) -f $(DEPLOY_DIR)/docker-compose.dev.extras.yml
DEV_EE_EXTRAS := $(DEV_EE) -f $(DEPLOY_DIR)/docker-compose.dev.extras.yml
DEV_LEGACY := $(COMPOSE) -p deploy $(DEV_BASE)
CE         := $(COMPOSE) -f $(DEPLOY_DIR)/docker-compose.ce.yml
# Compose fills ${VAR} in the EE file from .env only; read .env.ee after it (when present) so its
# values — FRONTEND_URL above all — win, as the env_file comment in docker-compose.ee.yml expects.
EE_ENV_FILES := $(if $(wildcard $(DEPLOY_DIR)/.env),--env-file $(DEPLOY_DIR)/.env) $(if $(wildcard $(DEPLOY_DIR)/.env.ee),--env-file $(DEPLOY_DIR)/.env.ee)
EE         := $(COMPOSE) $(EE_ENV_FILES) -f $(DEPLOY_DIR)/docker-compose.ee.yml
# Runs heavy builds one at a time on this machine when the `heavy` helper is installed (~/.local/bin/heavy).
HEAVY      := $(shell command -v heavy 2>/dev/null)
EE_MINIO   := $(EE) -f $(DEPLOY_DIR)/docker-compose.ee.minio.yml
EE_CONNECT := $(EE) -f $(DEPLOY_DIR)/docker-compose.connect.yml
EE_SELF_HOST := $(COMPOSE) -f $(DEPLOY_DIR)/docker-compose.ee.self-host.yml
EE_SELF_HOST_LOCAL_ENV ?= $(DEPLOY_DIR)/.env.ee.self-host.local.example
EE_SELF_HOST_LOCAL := $(COMPOSE) --env-file $(EE_SELF_HOST_LOCAL_ENV) -f $(DEPLOY_DIR)/docker-compose.ee.self-host.yml -f $(DEPLOY_DIR)/docker-compose.ee.self-host.local.yml

# ── Dev (live-reload, volume-mounted) ────────────────────────────────────────

# Start only the CE development stack.
dev-ce:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_EE_EXTRAS) down --remove-orphans
	$(DEV_CE) up

dev-ce-build:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_EE_EXTRAS) down --remove-orphans
	$(DEV_CE) up -d --build

dev-ce-logs:
	$(DEV_CE) logs -f

dev-ce-down:
	$(DEV_CE_EXTRAS) down --remove-orphans

# Start the low-memory dev-lite stack (standalone CE, Turbopack, memory limits).
dev-lite:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_CE_EXTRAS) down --remove-orphans
	-$(DEV_EE_EXTRAS) down --remove-orphans
	$(DEV_LITE) up --force-recreate

dev-lite-build:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_CE_EXTRAS) down --remove-orphans
	-$(DEV_EE_EXTRAS) down --remove-orphans
	$(DEV_LITE) up -d --build --force-recreate

# Hybrid dev: postgres + redis + server in Podman, client native on the host
# (faster compiles: all CPU cores, native file system, no container memory cap).
dev-lite-api:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_CE_EXTRAS) down --remove-orphans
	-$(DEV_EE_EXTRAS) down --remove-orphans
	-$(DEV_LITE) rm -s -f client
	$(DEV_LITE) up -d --force-recreate postgres redis server
	@echo "Backend ready. Start the client: cd client && npm run dev:turbo:lite"

# One command for hybrid dev: backend in Podman, then the native client (Ctrl+C stops the client;
# the backend keeps running until `make dev-lite-down`).
dev-hybrid: dev-lite-api
	cd $(DEPLOY_DIR)/../client && npm run dev:turbo:lite

# Fail when a dev-lite container has no memory limit, may use swap, or was
# created from an older compose file (stale config hash), or when the running
# server's database is not at the Alembic head. Services without a
# container are skipped (hybrid mode). Recreate with: make dev-lite-build
dev-lite-check:
	@fail=0; ids=""; \
	for svc in $$($(DEV_LITE) config --services); do \
	  id=$$($(DEV_LITE) ps -a -q $$svc); \
	  if [ -z "$$id" ]; then echo "SKIP $$svc: not running"; continue; fi; \
	  ids="$$ids $$id"; \
	  mem=$$($(CONTAINER) inspect --format '{{.HostConfig.Memory}}' $$id); \
	  swap=$$($(CONTAINER) inspect --format '{{.HostConfig.MemorySwap}}' $$id); \
	  have=$$($(CONTAINER) inspect --format '{{index .Config.Labels "com.docker.compose.config-hash"}}' $$id); \
	  want=$$($(DEV_LITE) config --hash $$svc | awk '{print $$2}'); \
	  if [ "$$mem" = "0" ]; then echo "FAIL $$svc: no memory limit"; fail=1; \
	  elif [ "$$swap" != "$$mem" ]; then echo "FAIL $$svc: may use swap (memswap_limit != mem_limit)"; fail=1; \
	  elif [ "$$have" != "$$want" ]; then echo "FAIL $$svc: stale container (config hash differs), recreate it"; fail=1; \
	  else echo "OK   $$svc: mem_limit $$((mem / 1048576))m, config up to date"; fi; \
	done; \
	if [ -z "$$ids" ]; then echo "FAIL no dev-lite containers"; exit 1; fi; \
	sid=$$($(DEV_LITE) ps -q server); \
	if [ -n "$$sid" ]; then \
	  rev=$$($(CONTAINER) exec $$sid /venv/bin/python -m alembic -c alembic.ini current 2>/dev/null); \
	  case "$$rev" in *"(head)"*) echo "OK   db: $$rev";; \
	    *) echo "FAIL db: not at head ($${rev:-unknown}); restart server to run migrations"; fail=1;; esac; \
	fi; \
	$(CONTAINER) stats --no-stream $$ids; \
	exit $$fail

dev-lite-logs:
	$(DEV_LITE) logs -f

dev-lite-down:
	$(DEV_LITE) down --remove-orphans

# Start only the EE development stack.
dev-ee:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_CE_EXTRAS) down --remove-orphans
	$(DEV_EE) up 

dev-ee-build:
	$(DEV_EE) up -d --build

dev-ee-logs:
	$(DEV_EE) logs -f

dev-ee-down:
	$(DEV_EE_EXTRAS) down --remove-orphans

dev-ee-down-v:
	$(DEV_EE) down -v

dev-ee-turbo:
	NEXT_DEV_TURBO=true $(DEV_EE) up -d --force-recreate client

# Optional services. These remain stopped during normal CE/EE development.
dev-ce-warehouse:
	$(DEV_CE_EXTRAS) --profile warehouse up -d clickhouse

dev-ee-warehouse:
	$(DEV_EE_EXTRAS) --profile warehouse up -d clickhouse

# Optional, opt-in self-hosted model server (CPU-only Ollama). Off unless
# asked for -- see docker-compose.dev.ee.yml / .env.ee.example for wiring.
dev-ee-ollama:
	$(DEV_EE) --profile ollama up -d ollama

dev-ce-worker:
	$(DEV_CE_EXTRAS) --profile worker up -d worker

dev-ee-worker:
	$(DEV_EE_EXTRAS) --profile worker up -d worker

dev-ce-observability:
	$(DEV_CE_EXTRAS) --profile observability up -d

dev-ee-observability:
	$(DEV_EE_EXTRAS) --profile observability up -d

dev-down:
	-$(DEV_LEGACY) down --remove-orphans
	-$(DEV_CE_EXTRAS) down --remove-orphans
	-$(DEV_EE_EXTRAS) down --remove-orphans
	-$(DEV_LITE) down --remove-orphans

dev-logs: dev-ce-logs

# ── CE build (rebuild image on code change, run migrations, start) ────────────
ce:
	$(CE) up --build
# Slim CE build for constrained machines (skips ML extras, Playwright, FFmpeg, MSSQL ODBC).
ce-slim:
	COMPOSE_PARALLEL_LIMIT=1 SERVER_FLAVOR=slim SERVER_WITH_PLAYWRIGHT=false SERVER_WITH_FFMPEG=false SERVER_WITH_MSSQL=false $(CE) build
	$(CE) up -d
# Optional Valhalla routing container for drive-time / location analysis.
ce-routing:
	$(CE) --profile routing up -d routing
ce-up:
	$(CE) up -d

ce-fresh-client:
	$(CE) build client
	$(CE) up -d client

ce-down:
	$(CE) down

ce-logs:
	$(CE) logs -f

ce-restart:
	$(CE) restart server

# Rebuild + force-recreate (use after adding new migrations without code changes)
ce-recreate:
	$(CE) up -d --build --force-recreate server

# Stop everything and wipe volumes (fresh start)
ce-reset:
	$(CE) down -v

# Run CE the way a fresh PUBLIC clone would (no EE submodule baked in).
# Surfaces any CE-imports-EE errors that `make ce` hides on a dev machine
# that has server/ee/ checked out. Restores your submodule on exit.
ce-fresh:
	bash $(DEPLOY_DIR)/scripts/ce-fresh.sh

# -- EE build
ee:
	$(EE) up -d --build
# Same as `ee` but never builds server+client+worker in parallel (WSL OOM / swap thrash / vsock cred helper timeouts).
ee-serial:
	# Build one service image at a time (COMPOSE_BAKE=false prevents BuildKit bake from parallelizing metadata/cred lookups),
	# then start from the new images. A single `up -d --build` sometimes left containers on old images (2026-10-26).
	# The running stack is stopped first (its ~2.5 GB goes to the build) and the client's `next build` skips its own
	# type check (run `tsc` separately): together these kept the build from running out of memory on an 11 GB host.
	# `heavy` (if present) waits for any other heavy build on this machine instead of running beside it.
	$(EE) stop
	$(HEAVY) env COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 $(EE) build server
	$(HEAVY) env COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 $(EE) build worker
	$(HEAVY) env COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 $(EE) build notebook-runner
	$(HEAVY) env COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 NEXT_SKIP_TYPECHECK=1 $(EE) build client
	$(EE) up -d
# Lean EE build for low-RAM hosts / VPS: slim Python flavor (no Prophet/Presidio/FFmpeg), serial build.
ee-slim:
	COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 SERVER_FLAVOR=slim SERVER_WITH_FFMPEG=false NEXT_BUILD_CPUS=1 NEXT_BUILD_MAX_OLD_SPACE_SIZE=3072 $(EE) build server
	COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 SERVER_FLAVOR=slim SERVER_WITH_FFMPEG=false NEXT_BUILD_CPUS=1 NEXT_BUILD_MAX_OLD_SPACE_SIZE=3072 $(EE) build worker
	COMPOSE_BAKE=false COMPOSE_PARALLEL_LIMIT=1 SERVER_FLAVOR=slim SERVER_WITH_FFMPEG=false NEXT_BUILD_CPUS=1 NEXT_BUILD_MAX_OLD_SPACE_SIZE=3072 NEXT_SKIP_TYPECHECK=1 $(EE) build client
	$(EE) up -d
# Rebuild/restart the Code Mode + scheduled notebook runner (Pyodide/Deno).
ee-notebooks:
	COMPOSE_PARALLEL_LIMIT=1 $(EE) up -d --build notebook-runner
ee-up:
	$(EE) up -d
ee-build-server:
	COMPOSE_PARALLEL_LIMIT=1 $(EE) build server
ee-build-client:
	COMPOSE_PARALLEL_LIMIT=1 $(EE) build client
ee-client-light:
	COMPOSE_PARALLEL_LIMIT=1 NEXT_BUILD_CPUS=1 NEXT_BUILD_MAX_OLD_SPACE_SIZE=3072 NEXT_SKIP_TYPECHECK=1 $(EE) build client
	$(EE) up -d --no-deps client
ee-down:
	$(EE) down
# EE production build + local MinIO as the lake bucket (no dev server/client). Stops the dev stack first (same ports).
ee-minio:
	-$(DEV_EE) stop
	$(EE_MINIO) up -d --build
ee-minio-up:
	-$(DEV_EE) stop
	$(EE_MINIO) up -d
ee-minio-down:
	$(EE_MINIO) down
ee-logs:
	$(EE) logs -f
# Optional OpenConnector gateway (Connections > Apps, the long tail); see docker-compose.connect.yml for the keys
# it needs in .env.ee. Server and worker are recreated only when .env.ee changed.
ee-connect:
	COMPOSE_PARALLEL_LIMIT=1 $(EE_CONNECT) build open-connector
	$(EE_CONNECT) up -d open-connector server worker
# THIRD_PARTY_NOTICES.md and sbom.cdx.json for the built images; fails on a licence that needs a decision.
notices:
	python3 $(DEPLOY_DIR)/../scripts/third_party_notices.py aiser-ee-server
ee-connect-down:
	$(EE_CONNECT) stop open-connector
# Optional, opt-in self-hosted model server (CPU-only Ollama). Off unless
# asked for -- see docker-compose.ee.yml / .env.ee.example for wiring.
ee-ollama:
	$(EE) --profile ollama up -d ollama
# Rebuild/restart only the voice transcription service (TinyASR on CPU; opt-in profile "voice").
ee-voice:
	$(EE) --profile voice up -d --build whisper
ee-restart:
	$(EE) restart server
ee-restart-client:
	$(EE) restart client
ee-recreate:
	$(EE) up -d --build --force-recreate server
ee-reset:
	$(EE) down -v

# ── EE self-host image flow ──────────────────────────────────────────────────
ee-self-host-build:
	bash $(DEPLOY_DIR)/scripts/build-ee-self-host-images.sh

ee-self-host-up:
	$(EE_SELF_HOST) up -d

ee-self-host-pull:
	$(EE_SELF_HOST) pull

ee-self-host-logs:
	$(EE_SELF_HOST) logs -f

ee-self-host-down:
	$(EE_SELF_HOST) down

ee-self-host-local-up:
	$(EE_SELF_HOST_LOCAL) up -d

ee-self-host-local-logs:
	$(EE_SELF_HOST_LOCAL) logs -f

ee-self-host-local-down:
	$(EE_SELF_HOST_LOCAL) down

# ── Evals & migrations ────────────────────────────────────────────────────────
eval-answers:
	# Execution-accuracy gate: golden questions through the live pipeline vs ground-truth SQL.
	# Options: LOCALE=km LIMIT=40 MIN=0.8
	$(EE) exec server python -m ee.modules.ai.evals.run_answer_eval $(if $(LOCALE),--locale $(LOCALE)) $(if $(LIMIT),--limit $(LIMIT)) --min-accuracy $(or $(MIN),0.8) --json /tmp/answer_eval.json
eval-modes:
	# Release gate: every chat mode through the live pipeline — answer shape, text hygiene, time budget.
	# Options: ONLY=Decide,Forecast  SCALE=1.5 (slower hardware)
	$(EE) exec server python -m ee.modules.ai.evals.run_mode_eval $(if $(ONLY),--only "$(ONLY)") --time-scale $(or $(SCALE),1.0) --json /tmp/mode_eval.json
eval-router:
	# Gate A: Auto workflow router (Chat / Analyze / Agent) vs labelled requests and the old keyword rules.
	$(EE) exec server python -m ee.modules.ai.evals.run_router_eval --min-accuracy $(or $(MIN),0.85) --json /tmp/router_eval.json
eval-agent:
	# Gate B: Aicser Agent on real tasks per task pack. Options: ONLY=finance-pack PACK=apps,automations MIN=0.8
	$(EE) exec server python -m ee.modules.agent.evals.run_agent_eval $(if $(ONLY),--only "$(ONLY)") $(if $(PACK),--pack "$(PACK)") --min-success $(or $(MIN),0.8) --json /tmp/agent_eval.json
eval-agent-candidates:
	# Learning loop: recent failed / not-helpful agent runs as eval-case candidates.
	$(EE) exec server python -m ee.modules.agent.evals.export_candidates --days $(or $(DAYS),7) --out /tmp/agent_eval_candidates.json
eval:
	# Full AI release gate: execution accuracy + every mode + workflow routing + agent tasks.
	$(MAKE) eval-answers
	$(MAKE) eval-modes
	$(MAKE) eval-router
	$(MAKE) eval-agent
eval-decisions:
	# Decision-layer golden set (needs DECISION_LAYER_BACKEND credentials).
	$(EE) exec server python -m ee.modules.ai.evals.run_decision_eval --backend $(or $(BACKEND),jev)
migrate-ee:
	$(EE) exec server alembic upgrade heads

# ── RBAC seed ─────────────────────────────────────────────────────────────────
# Run inside the already-running EE container (prod build)
seed-rbac-ee:
	$(EE) exec server python -m ee.scripts.seed_rbac

# Run inside the already-running dev container
seed-rbac-dev:
	$(DEV_EE) exec server python -m ee.scripts.seed_rbac

.PHONY: ee-minio ee-minio-up ee-minio-down dev dev-ce dev-ce-build dev-ce-logs dev-ce-down \
        dev-lite dev-lite-build dev-lite-api dev-hybrid dev-lite-check dev-lite-logs dev-lite-down \
        dev-ee dev-ee-build \
        dev-ee-logs dev-ee-down dev-ee-turbo dev-ce-warehouse dev-ee-warehouse dev-ee-ollama \
        dev-ce-worker dev-ee-worker dev-ce-observability dev-ee-observability \
        ee-serial ee-slim ee-notebooks ee-build-server ee-build-client \
        eval eval-answers eval-modes eval-router eval-agent eval-agent-candidates eval-decisions migrate-ee \
        dev-down dev-logs ce ce-slim ce-routing ce-down ce-logs ce-restart ce-recreate ce-reset ce-fresh \
        ee ee-down ee-logs ee-ollama ee-voice ee-client-light ee-restart ee-restart-client \
        ee-recreate ee-reset ee-self-host-build ee-self-host-up \
        ee-self-host-pull ee-self-host-logs ee-self-host-down \
        ee-self-host-local-up ee-self-host-local-logs ee-self-host-local-down \
        seed-rbac-ee seed-rbac-dev

# ── AicserAI (docker-compose.aicser-ai.yml; server/ee/modules/ai/aicser_ai) ─────────────────────
AICSER_AI := $(EE) -f $(DEPLOY_DIR)/docker-compose.aicser-ai.yml
aicser-ai-cpu-up:
	# Your own CPU model server (llama.cpp). Then set AISER_MODEL_RUNTIME_URL=http://llm-cpu:8080/v1 and restart server.
	$(AICSER_AI) --profile aicser-ai-cpu up -d llm-cpu
aicser-ai-gpu-up:
	# Your own GPU model server (vLLM, NVIDIA). Then AISER_MODEL_RUNTIME_URL=http://llm-gpu:8000/v1 and restart server.
	$(AICSER_AI) --profile aicser-ai-gpu up -d llm-gpu
aicser-ai-down:
	$(AICSER_AI) --profile aicser-ai-cpu --profile aicser-ai-gpu stop llm-cpu llm-gpu
aicser-ai-fetch:
	# Weights for a catalog model, only when its licence is cleared. MODEL=<catalog id> REPO=<hf repo> FILE=<x.gguf>
	mkdir -p $(DEPLOY_DIR)/models
	$(EE) run --rm -v $(DEPLOY_DIR)/models:/models server python -m ee.modules.ai.aicser_ai.fetch --model $(MODEL) \
		$(if $(REPO),--repo $(REPO)) $(if $(FILE),--file $(FILE)) --out /models $(if $(LICENCE_READ),--licence-read)
aicser-ai-verify:
	# Every model file against aicser-ai.lock.json (licence, commit, SHA-256): offline, before serving a copied folder.
	$(EE) run --rm -v $(DEPLOY_DIR)/models:/models server python -m ee.modules.ai.aicser_ai.fetch --verify --out /models
aicser-ai-bundle: aicser-ai-verify
	# An offline install's AicserAI part: the checked models folder and the model-server images, in aicser-ai-bundle/.
	# On the other machine: docker load -i <image>.tar; tar -xf models.tar -C deploy; make aicser-ai-verify.
	mkdir -p $(DEPLOY_DIR)/aicser-ai-bundle
	tar -C $(DEPLOY_DIR) -cf $(DEPLOY_DIR)/aicser-ai-bundle/models.tar models
	docker save $${LLAMACPP_IMAGE:-ghcr.io/ggml-org/llama.cpp:server} -o $(DEPLOY_DIR)/aicser-ai-bundle/llama-cpp-server.tar
	-docker image inspect aiser-ee-aicser-ai-speech >/dev/null 2>&1 && \
		docker save aiser-ee-aicser-ai-speech -o $(DEPLOY_DIR)/aicser-ai-bundle/speech.tar
	# The server's own local models (embeddings, reranker) download on first boot otherwise: ship their cache too.
	$(EE) run --rm --no-deps -v $(DEPLOY_DIR)/aicser-ai-bundle:/bundle server tar -C /app/.cache -cf /bundle/hf-cache.tar huggingface
	cd $(DEPLOY_DIR)/aicser-ai-bundle && sha256sum *.tar > SHA256SUMS && cat SHA256SUMS
aicser-ai-unbundle:
	# On the machine without internet, after copying aicser-ai-bundle/ into deploy/: check, load, unpack, verify.
	cd $(DEPLOY_DIR)/aicser-ai-bundle && sha256sum -c SHA256SUMS
	docker load -i $(DEPLOY_DIR)/aicser-ai-bundle/llama-cpp-server.tar
	-test -f $(DEPLOY_DIR)/aicser-ai-bundle/speech.tar && docker load -i $(DEPLOY_DIR)/aicser-ai-bundle/speech.tar
	tar -C $(DEPLOY_DIR) -xf $(DEPLOY_DIR)/aicser-ai-bundle/models.tar
	$(EE) run --rm --no-deps -v $(DEPLOY_DIR)/aicser-ai-bundle:/bundle server tar -C /app/.cache -xf /bundle/hf-cache.tar
	$(MAKE) aicser-ai-verify
aicser-ai-speech-up:
	# Khmer speech to text (Tha-ASR, MIT) and, with AICSER_AI_TTS=1, VoxCPM2 text to speech, then restart the server.
	$(AICSER_AI) up -d --build whisper
	$(AICSER_AI) up -d server
bakeoff:
	# The same checks for every candidate model. URL=http://llm-cpu:8080/v1 MODELS="qwen3.5-35b-a3b gemma-4-12b"
	$(EE) exec server python -m ee.modules.ai.aicser_ai.bakeoff --base-url $(or $(URL),http://llm-cpu:8080/v1) \
		$(foreach m,$(MODELS),--model $(m)) --json /tmp/bakeoff.json --markdown /tmp/bakeoff.md
.PHONY: aicser-ai-cpu-up aicser-ai-gpu-up aicser-ai-down aicser-ai-fetch aicser-ai-verify aicser-ai-bundle aicser-ai-unbundle aicser-ai-speech-up bakeoff ee-connect ee-connect-down notices
