"""Assistants and embedding: the organization's published agents (the Agents catalog), embedded
chat assistants, and embed tokens.

Building, versioning and publishing assistants are tools (publishing waits for an approver);
approving, transferring and deleting are people's calls. Embed tokens are credentials for
outside sites, and sharing an assistant outside the company asks every time.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_TOKEN = "Embed tokens are credentials for outside sites; a person creates them."
_PERSON = "Decided by a person in Aicser."
_DELETE = "Deleting is done by a person."
_PUBLIC = "The embedded chat's own endpoint."
_SKU = "channel"

ROUTES = {
    # The Agents catalog (published assistants)
    "embed.templates": tool(T.READ, "Assistant templates to start from (analyst, support, finance…).", sku=_SKU),
    "embed.tool_catalog": hidden("The builder's picker of tools an assistant may use; a task works with its own tools."),
    "embed.rule_options": hidden("The builder's pickers for an assistant's connections and skills."),
    "embed.assistant_tests": hidden("An assistant's test results, read in its builder."),
    "embed.run_assistant_tests": hidden("Runs an assistant's tests from its builder; a task can't test the assistant it is."),
    "embed.catalog": tool(T.READ, "The organization's assistants: published and drafts, with what each does.",
                          sku=_SKU),
    "embed.read": tool(T.READ, "One assistant: instructions, data, tools, tone and versions.", sku=_SKU),
    # People say "AI agent", "assistant", "bot" or "chatbot": the words are here so find_tools finds it for each.
    "embed.create": tool(T.INTERNAL, "Create an AI assistant (AI agent, bot, chatbot) that your team or organization can "
                         "chat with in Aicser and Telegram groups, listed under Assistants: name, instructions (system_prompt), data sources, libraries and "
                         "abilities. It starts as a draft only its maker sees; publish_ai_agent shares it.",
                         name="create_ai_agent", sku=_SKU),
    "embed.update": tool(T.INTERNAL, "Change an assistant's instructions, data, tools or tone (a new draft version).",
                         sku=_SKU),
    "embed.publish": tool(T.INTERNAL, "Publish an AI assistant's (AI agent's) draft so people can use it (an approver may review it).",
                          name="publish_ai_agent",
                          sku=_SKU),
    "embed.versions": tool(T.READ, "List saved versions and history of an AI assistant.", sku=_SKU),
    "embed.rollback": tool(T.INTERNAL, "Put an assistant back to an earlier version.", sku=_SKU),
    "embed.memory": tool(T.READ, "Facts an assistant remembers for everyone who uses it.", sku=_SKU),
    "embed.add_fact": tool(T.INTERNAL, "Teach an assistant a fact it should use with everyone.", sku=_SKU),
    "embed.remove_fact": hidden(_DELETE),
    "embed.approve": hidden(_PERSON), "embed.decline": hidden(_PERSON), "embed.transfer": hidden(_PERSON),
    "embed.remove": hidden(_DELETE), "embed.set_icon": hidden("Image upload for the browser."),
    "embed.remove_icon": hidden("Changed in the assistant editor."),

    # Embedded chat assistants
    "embed.list_assistants": tool(T.READ, "Chat assistants embedded in other apps or sites.", sku=_SKU),
    "embed.get_assistant": tool(T.READ, "One embedded chat assistant and its settings.", sku=_SKU),
    "embed.create_assistant": tool(T.INTERNAL, "Create a chat widget to embed in an outside website or app. For an "
                                   "assistant used in Aicser or Telegram: create_ai_agent.",
                                   name="create_website_chat_widget", sku=_SKU),
    "embed.update_assistant": tool(T.INTERNAL, "Change an embedded chat assistant.", sku=_SKU),
    "embed.delete_assistant": hidden(_DELETE),
    "embed.list_assistant_shares": tool(T.READ, "Where an embedded assistant is shared.", sku=_SKU),
    "embed.create_assistant_share": tool(T.EXTERNAL, "Share an embedded assistant outside the organization (a link "
                                         "or a site).", sku=_SKU),
    "embed.revoke_assistant_share": tool(T.INTERNAL, "Stop sharing an embedded assistant.", sku=_SKU),
    "embed.get_embed_chat_config": hidden(_PUBLIC), "embed.embed_chat_analyze": hidden(_PUBLIC),

    # Tokens
    "embed.sign_embed": hidden(_TOKEN), "embed.create_embed_token": hidden(_TOKEN),
    "embed.list_embed_tokens": hidden(_TOKEN), "embed.update_embed_token_theme": hidden(_TOKEN),
    "embed.revoke_embed_token": hidden(_TOKEN), "embed.verify_embed_token": hidden(_TOKEN),
    "embed.open_embed_session": hidden(_TOKEN),
}
