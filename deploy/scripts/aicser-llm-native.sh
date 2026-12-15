#!/usr/bin/env bash
# Runs Aicser's own model on this computer's graphics chip (Apple, Intel, AMD or NVIDIA), outside Docker.
#
#   deploy/scripts/aicser-llm-native.sh ~/models/gemma-4-E4B-it-qat-UD-Q4_K_XL.gguf
#
# Then, in deploy/.env.ee:  AISER_MODEL_RUNTIME_URL=http://host.docker.internal:8080/v1
# Stop the aicser-llm container first, so that only one copy of the model is in memory. Ctrl+C stops this server.
#
# Needs llama-server (macOS: brew install llama.cpp; Linux: a build for your graphics card). A drafter (mtp-*.gguf)
# for the same model size, beside the model or in its MTP folder, is used by itself.
# The server listens on this computer only. Docker Desktop still reaches it; Docker Engine on Linux doesn't: set
# BIND to the Docker bridge address there (usually 172.17.0.1), never to a public one.
#
# Settings: NAME PORT BIND CONTEXT SLOTS CACHE_RAM DRAFT (a file, or "none") DRAFT_TOKENS MMPROJ LLAMA_SERVER CHECK=1
set -euo pipefail

model=${1:?usage: aicser-llm-native.sh MODEL.gguf}
[ -f "$model" ] || { echo "No such file: $model" >&2; exit 1; }
server=${LLAMA_SERVER:-$(command -v llama-server || true)}
[ -n "$server" ] || { echo "llama-server was not found. On macOS: brew install llama.cpp" >&2; exit 1; }

folder=$(dirname "$model")
draft=${DRAFT:-}
if [ -z "$draft" ]; then
  size=$(basename "$model" | grep -oiwE 'E2B|E4B|12B|26B|31B' | head -1 || true)
  if [ -n "$size" ]; then
    for f in "$folder"/mtp-*.gguf "$folder"/MTP/mtp-*.gguf; do
      if [ -f "$f" ] && basename "$f" | grep -qiw "$size"; then draft=$f; break; fi
    done
  fi
fi

run=(-m "$model" --alias "${NAME:-aicser-llm-v1.0-e4b}" --host "${BIND:-127.0.0.1}" --port "${PORT:-8080}"
  -c "${CONTEXT:-16384}" --jinja --parallel "${SLOTS:-1}" --kv-unified --flash-attn on -ngl 99
  --cache-ram "${CACHE_RAM:-512}")
if [ -n "${MMPROJ:-}" ]; then run+=(--mmproj "$MMPROJ"); fi
if [ -n "$draft" ] && [ "$draft" != none ]; then
  run+=(-md "$draft" --spec-type draft-mtp --spec-draft-n-max "${DRAFT_TOKENS:-2}" --spec-draft-ngl 99)
fi
echo "$server ${run[*]}"
if [ -n "${CHECK:-}" ]; then exit 0; fi
exec "$server" "${run[@]}"
