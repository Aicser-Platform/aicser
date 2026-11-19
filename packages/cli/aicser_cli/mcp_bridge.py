"""``aicser mcp serve``: Aicser for MCP clients that only start local (stdio) servers.

It relays every request to your Aicser server's MCP endpoint, signed in with the API key you saved
(``aicser login`` or ``AICSER_API_KEY``), so tools, approvals, prompts and resources behave exactly as
over HTTP. Needs the MCP extra: ``pip install "aicser[mcp]"``.
"""

from __future__ import annotations

import sys

from aicser_cli import config as C
from aicser_cli.mcp_install import mcp_url


def serve() -> int:
    try:
        import anyio
        import httpx2
        from mcp import Client
        from mcp.client.streamable_http import streamable_http_client
        from mcp.server.lowlevel import Server
        from mcp.server.stdio import stdio_server
    except ImportError:
        sys.stderr.write('The MCP bridge needs the MCP extra: pip install "aicser[mcp]"\n')
        return 2
    settings = C.load()
    if not settings.api_key:
        sys.stderr.write("Not signed in. Run `aicser login` first (or set AICSER_API_KEY).\n")
        return 1
    headers = {"Authorization": f"Bearer {settings.api_key}", "X-Aicser-Client": "cli-bridge"}
    if settings.organization_id:
        headers["X-Organization-Id"] = settings.organization_id

    async def main() -> None:
        http = httpx2.AsyncClient(headers=headers, timeout=180)
        async with Client(streamable_http_client(mcp_url(settings.url), http_client=http), mode="legacy") as remote:
            async def list_tools(ctx, params):
                return await remote.list_tools()

            async def call_tool(ctx, params):
                return await remote.call_tool(params.name, dict(params.arguments or {}))

            async def list_prompts(ctx, params):
                return await remote.list_prompts()

            async def get_prompt(ctx, params):
                return await remote.get_prompt(params.name, dict(params.arguments or {}))

            async def list_resources(ctx, params):
                return await remote.list_resources()

            async def read_resource(ctx, params):
                return await remote.read_resource(str(params.uri))

            server = Server("aicser", instructions="Aicser's governed tools, as you.",
                            on_list_tools=list_tools, on_call_tool=call_tool, on_list_prompts=list_prompts,
                            on_get_prompt=get_prompt, on_list_resources=list_resources,
                            on_read_resource=read_resource)
            async with stdio_server() as (read, write):
                await server.run(read, write, server.create_initialization_options())

    anyio.run(main)
    return 0
