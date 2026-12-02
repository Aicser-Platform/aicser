"""Routes over systems configured once for the whole installation (a Polaris, Nessie, DataHub or OpenMetadata server, a
Power BI tenant): they carry no organization, so on hosted Aicser, where many share the installation, they aren't served."""

from __future__ import annotations

import re

from fastapi import HTTPException, Request

_ROUTES = re.compile(r"/(lakehouse/(polaris|nessie)|lakehouse/iceberg/(write|read)|catalog/(datahub|openmetadata)|"
                     r"bi/powerbi/(datasets|import|publish|import-status)|bi/tableau/(workbooks|publish))(/|$)")


async def installation_only(request: Request) -> None:
    from src.core.deployment_mode import is_saas_deployment

    if is_saas_deployment() and _ROUTES.search(request.url.path):
        raise HTTPException(status_code=404, detail="Not found")
