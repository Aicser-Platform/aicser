# Aicser model connector

Use a model server on your own network from hosted Aicser, without opening any inbound port.

The connector runs next to your model server (vLLM, llama.cpp, Ollama, LM Studio, SGLang, or any
OpenAI-compatible gateway). It makes one outbound, encrypted connection to Aicser and forwards model calls
to that one server, and nothing else. Your models then show in your organization's model menu.

```
Aicser ◀── outbound WebSocket (wss) ── connector ──▶ your model server
```

## Set up

1. In Aicser, an organization admin creates a platform API key (Settings › API keys).
2. On a machine that can reach your model server:

```bash
pip install aicser-model-connector
export AICSER_URL=https://api.aicser.com     # your Aicser API address
export AICSER_API_KEY=aicser_...             # the admin's key
export MODEL_SERVER_URL=http://127.0.0.1:8000
aicser-model-connector
```

The connector registers itself once and remembers its id in `~/.aicser-model-connector.json`.
It reconnects on its own after network interruptions.

## Settings

| Variable | Meaning |
| --- | --- |
| `AICSER_URL` | Your Aicser API address (https). |
| `AICSER_API_KEY` | An organization admin's platform API key. |
| `MODEL_SERVER_URL` | Your model server. |
| `MODEL_SERVER_KEY` | The model server's own key, if it has one. It stays on this machine. |
| `MODEL_SERVER_MODELS` | Only these models, comma-separated. By default, every model the server lists. |
| `CONNECTOR_NAME` | The name shown in Aicser. By default, this machine's name. |
| `CONNECTOR_STATE` | Where the connector keeps its id. |

## What it allows

- Only chat completions, embeddings and the model list, and only to `MODEL_SERVER_URL`.
- With `MODEL_SERVER_MODELS` set, only those models.
- Answers come back whole, not word by word.
- Revoking the connector in Aicser (Settings › Devices) disconnects it at once.
- Who in the organization may pick its models follows Settings › AI models › Who can use each model.
