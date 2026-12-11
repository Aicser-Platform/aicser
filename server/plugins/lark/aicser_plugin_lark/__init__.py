"""Aicser Lark / Feishu Plug-in.

Lets people and agents work where the team already collaborates: search and create Docs, read Drive/Wiki, post
to group chats, read calendars, start approvals and create tasks, all through the Lark Open Platform with a
self-built app's credentials. Off by default; the manifest imports nothing heavy.
"""

_SKILLS = [
    ("lark_search_docs", "Search Lark/Feishu Docs, Sheets and Wiki pages the app can read. Inputs: query, count."),
    ("lark_create_doc", "Create a Lark/Feishu Doc with a title (and optional folder) and return its link."),
    ("lark_send_message", "Post a text message to a Lark/Feishu group chat. Inputs: chat_id, text."),
    ("lark_list_events", "List events on a Lark/Feishu calendar between two times. Inputs: calendar_id, start, end."),
    ("lark_create_approval", "Start a Lark/Feishu approval instance from an approval definition and form values."),
    ("lark_create_task", "Create a Lark/Feishu task with a summary, optional due time and assignees."),
]

manifest = {
    "id": "lark",
    "name": "Lark / Feishu",
    "version": "1.0.0",
    "api_version": "1",
    "description": "Docs, Drive, Wiki, Messenger, Calendar, Approvals and Tasks on Lark or Feishu",
    "author": "Aicser Core Team",
    "homepage": "https://open.larksuite.com/",
    "requires_feature": None,
    "default_enabled": False,
    "contributions": [
        *[
            {
                "kind": "ai_skill",
                "skill_name": name,
                "description": description,
                "permission_code": "ai:use",
                "target": f"aicser_plugin_lark.skills:{name}",
            }
            for name, description in _SKILLS
        ],
        {
            "kind": "mcp_server",
            "server_name": "lark",
            "description": (
                "Lark/Feishu OpenAPI MCP server (the official lark-openapi-mcp). Run it next to Aicser and add its "
                "URL in Settings › Plug-ins to expose every Lark API to agents."
            ),
            "default_url": None,
        },
    ],
}
