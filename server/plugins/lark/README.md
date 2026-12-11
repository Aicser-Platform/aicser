# Lark / Feishu plug-in

Brings Aicser's people and agents to where the team already works on Lark (larksuite.com) or Feishu (feishu.cn).

| Skill | Lark API |
| --- | --- |
| `lark_search_docs` | `POST /open-apis/suite/docs-api/search/object` |
| `lark_create_doc` | `POST /open-apis/docx/v1/documents` |
| `lark_send_message` | `POST /open-apis/im/v1/messages` (group chat, text) |
| `lark_list_events` | `GET /open-apis/calendar/v4/calendars/{id}/events` |
| `lark_create_approval` | `POST /open-apis/approval/v4/instances` |
| `lark_create_task` | `POST /open-apis/task/v2/tasks` |

It also declares an **MCP server** contribution (`lark`) for the official
[lark-openapi-mcp](https://github.com/larksuite/lark-openapi-mcp): run it beside Aicser and add its URL in
**Settings › Plug-ins** to give agents the full Lark API surface.

## Configure

1. Create a *self-built app* in the Lark/Feishu developer console and grant the scopes you need
   (docs search, docx, im:message, calendar, approval, task).
2. Enable the plug-in in **Settings › Plug-ins** and set:

| Setting | Env | Notes |
| --- | --- | --- |
| `app_id` | `LARK_APP_ID` | |
| `app_secret` | `LARK_APP_SECRET` | Stored encrypted like other plug-in secrets; never logged |
| `region` | `LARK_REGION` | `lark` (default) or `feishu` |

## Safety

- Only the two fixed Lark hosts are ever called, chosen by `region`; only `/open-apis/*` paths are allowed and
  redirects are not followed.
- Writes (messages, docs, approvals, tasks) go through the agent's normal approval flow before they run.

## Develop

```bash
pip install --no-deps -e server/plugins/lark
cd server && .venv/bin/python -m pytest plugins/lark/tests -q
```
