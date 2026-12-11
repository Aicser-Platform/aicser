# Media Generation plug-in

AI Skills for creative work, usable by people in Ask and by agents in task runs:

| Skill | What it does | Network |
| --- | --- | --- |
| `generate_image` | Posters, covers, illustrations, product shots, storyboard frames | Image provider (OpenAI-compatible `/images/generations`) |
| `plan_short_video` | Timed storyboard for ads, UGC, talking-head and explainer videos, from a brief or a script | None (works air-gapped) |

## Configure

Off by default. Enable it in **Settings › Plug-ins**, then set (plug-in config or environment):

| Setting | Env | Default |
| --- | --- | --- |
| `api_key` | `AICSER_MEDIA_API_KEY` (falls back to `OPENAI_API_KEY`) | — |
| `base_url` | `AICSER_MEDIA_BASE_URL` | `https://api.openai.com/v1` |
| `model` | `AICSER_MEDIA_MODEL` | `gpt-image-1` |

Self-hosted / air-gapped: point `base_url` at an OpenAI-compatible image server on your network. Plain `http://`
is accepted only for `localhost` or when `AICSER_MEDIA_ALLOW_HTTP=1` is set. URLs with embedded credentials are
rejected, and redirects are not followed.

Without a key, `generate_image` returns `{"status": "unavailable"}` so the agent can say so instead of failing.

## Develop

```bash
pip install --no-deps -e server/plugins/media_gen
cd server && .venv/bin/python -m pytest plugins/media_gen/tests -q
```
