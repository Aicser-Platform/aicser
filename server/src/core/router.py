"""Central API router — CE routes always loaded; EE routes lazy-loaded."""
from __future__ import annotations

import logging
from typing import Union

from fastapi import APIRouter, Depends, HTTPException, status

from src.core.edition import is_ee_enabled
from src.core.config import settings
from src.core.licensing.dependencies import require_valid_license

# ── CE imports (always loaded) ────────────────────────────────────────────────
from src.modules.authentication.router import router as auth_api_router
from src.modules.charts.router import router as visual_charts_router
from src.modules.charts.router import standalone_chart_router
from src.modules.charts.geo_router import geo_router
from src.modules.spatial.router import router as spatial_router
from src.modules.folders.router import router as folders_router
from src.modules.workspace.router import router as workspace_router
from src.modules.notebooks.router import router as notebooks_router
from src.modules.workbooks.router import router as workbooks_router
from src.modules.office_files.router import router as office_files_router
from src.modules.files.router import router as files_router
from src.modules.local_models.router import router as local_models_router
from src.modules.recordings.router import router as recordings_router
from src.modules.prep.router import router as prep_router
from src.modules.semantic_domains.router import router as semantic_domains_router
from src.modules.governance.router import router as governance_router
from src.modules.impact.router import router as impact_router
from src.modules.data.router import router as data_router
from src.modules.dashboards.router import router as dashboards_router
from src.modules.dashboards.charts.router import router as charts_router
from src.modules.feed.router import router as feed_router
from src.modules.knowledge.router import router as knowledge_router
from src.modules.media.router import router as media_router
from src.modules.notifications.router import router as notifications_router
from src.modules.onboarding.router import router as onboarding_router
from src.modules.pricing.router import router as pricing_router
from src.modules.queries.router import router as queries_router
from src.modules.translations.router import router as translations_router
from src.modules.user.router import router as user_router
from src.modules.debug.router import router as debug_router
from src.modules.plugins.router import router as plugins_router
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.core.licensing.router import router as licensing_router

logger = logging.getLogger(__name__)

from src.modules.share_links.router import router as share_links_router
api_router = APIRouter()


@api_router.get("/")
async def root():
    return {
        "name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "contact": settings.APP_CONTACT,
    }


# ── CE routes (always registered) ────────────────────────────────────────────
api_router.include_router(auth_api_router, prefix="", tags=["auth"])
api_router.include_router(user_router, prefix="/api/users", tags=["users"])
api_router.include_router(notifications_router, prefix="/api/notifications", tags=["notifications"])
from src.modules.tools.router import router as tools_router  # noqa: E402
from src.modules.events.router import router as events_router  # noqa: E402

api_router.include_router(tools_router, prefix="/api/tools", tags=["tools"])
api_router.include_router(events_router, prefix="/api/events", tags=["events"])  # the event stream and its triggers
api_router.include_router(visual_charts_router, prefix="/charts", tags=["charts"])
api_router.include_router(data_router, prefix="/data", tags=["data"])
api_router.include_router(onboarding_router, prefix="/api/onboarding", tags=["onboarding"])
api_router.include_router(queries_router, prefix="/api/queries", tags=["queries"])
api_router.include_router(feed_router, prefix="/api/feed", tags=["feed"])
api_router.include_router(share_links_router, prefix="/api/share-links", tags=["share-links"])
api_router.include_router(charts_router, prefix="/api/dashboards/{dashboard_id}/charts", tags=["charts"])
api_router.include_router(dashboards_router, prefix="/api/dashboards", tags=["dashboards"])
api_router.include_router(standalone_chart_router, prefix="/api/chart", tags=["charts"])
api_router.include_router(geo_router, prefix="/api/geo", tags=["maps"])
api_router.include_router(spatial_router, prefix="/api/spatial", tags=["location analysis"])
api_router.include_router(folders_router, prefix="/api/folders", tags=["folders"])
api_router.include_router(workspace_router, prefix="/api/workspace", tags=["workspace"])
api_router.include_router(notebooks_router, prefix="/api/notebooks", tags=["notebooks"])
api_router.include_router(workbooks_router, prefix="/api/workbooks", tags=["workbooks"])
api_router.include_router(office_files_router, prefix="/api/office-files", tags=["docs and slides"])
api_router.include_router(files_router, prefix="/api/files", tags=["files"])
api_router.include_router(local_models_router, prefix="/api/local-models", tags=["local-models"])
api_router.include_router(recordings_router, prefix="/api/recordings", tags=["recordings"])
api_router.include_router(prep_router, prefix="/api/prep", tags=["prepare"])
api_router.include_router(semantic_domains_router, prefix="/api/semantic-domains", tags=["semantic"])
api_router.include_router(governance_router, prefix="/api/governance", tags=["governance"])
api_router.include_router(impact_router, prefix="/api/impact", tags=["impact"])
api_router.include_router(knowledge_router, prefix="/knowledge", tags=["knowledge"])
api_router.include_router(media_router, prefix="/api/media/feed-thumbnails", tags=["media"])
api_router.include_router(debug_router, prefix="/debug", tags=["debug"])
api_router.include_router(pricing_router)
api_router.include_router(licensing_router, prefix="/api/licensing", tags=["licensing"])
api_router.include_router(plugins_router, prefix="/api/plugins", tags=["plugins"])
api_router.include_router(translations_router, prefix="/api")

if not is_ee_enabled():
    from src.modules.ai.router import router as ce_ai_router

    api_router.include_router(ce_ai_router, prefix="/ai", tags=["ai"])


@api_router.get("/api/data/sources/{data_source_id}")
async def get_data_source_proxy(
    data_source_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Compatibility proxy for /data/sources/{id} with /api prefix."""
    from src.modules.data.router import get_data_source
    try:
        return await get_data_source(data_source_id, current_token)
    except HTTPException:
        raise
    except Exception:
        logger.exception("get_data_source_proxy failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"error": "internal_error", "message": "Failed to load data source"},
        )


@api_router.delete("/api/data/sources/{data_source_id}")
async def delete_data_source_proxy(
    data_source_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Compatibility proxy for DELETE /data/sources/{id} with /api prefix."""
    from src.modules.data.router import delete_data_source
    try:
        return await delete_data_source(data_source_id, current_token)
    except HTTPException:
        raise
    except Exception:
        logger.exception("delete_data_source_proxy failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"error": "internal_error", "message": "Failed to delete data source"},
        )



# ── EE routes (lazy-loaded, only when AISER_EDITION=enterprise) ───────────────
if is_ee_enabled():
    try:
        from src.modules.sandbox.router import sandbox_router
        api_router.include_router(sandbox_router, prefix="/api/sandbox", tags=["sandbox"])
    except Exception as _err:
        logger.warning("Sandbox router not loaded: %s", _err)
    try:
        from src.modules.chats.router import router as chat_module_router
        from src.modules.chats.conversations.router import router as conversation_router
        from src.modules.chats.assets.router import router as assets_router
        api_router.include_router(
            chat_module_router, prefix="/chats", tags=["chats"],
            dependencies=[Depends(require_valid_license)],
        )
        api_router.include_router(
            conversation_router, prefix="/conversations", tags=["conversations"],
            dependencies=[Depends(require_valid_license)],
        )
        api_router.include_router(
            assets_router, prefix="/assets", tags=["assets"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Chats router not loaded: %s", _err)

    try:
        # Router already prefixes /connectors/oauth. Salesforce, HubSpot, and Meta (Facebook and Instagram).
        from src.enterprise.modules.data.router import router as oauth_connectors_router
        api_router.include_router(
            oauth_connectors_router, prefix="/api", tags=["oauth-connectors"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("OAuth connectors router not loaded: %s", _err)

    try:
        from src.modules.ai.router import router as ai_router
        from src.modules.ai.api_streaming import router as ai_streaming_router
        api_router.include_router(
            ai_streaming_router, prefix="/ai", tags=["ai-streaming"],
            dependencies=[Depends(require_valid_license)],
        )
        api_router.include_router(
            ai_router, prefix="/ai", tags=["ai"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("AI router not loaded: %s", _err)

    try:
        from src.modules.ai.reports.router import router as reports_router
        # require_valid_license checks this server instance's own license
        # state (src/core/licensing/state.py), not the caller's session - it
        # applies just as well to the unauthenticated /embed endpoint (used
        # by the chrome-free /embed/report/[id] route and the Playwright
        # export service) as to the authenticated /export endpoint. Access
        # *to a specific report* is separately gated by the embed token
        # itself (verify_report_read_access).
        api_router.include_router(
            reports_router, prefix="/reports", tags=["reports"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Reports router not loaded: %s", _err)

    try:
        from src.modules.alerts.router import router as alerts_router
        api_router.include_router(
            alerts_router, prefix="/api/alerts", tags=["alerts"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Alerts router not loaded: %s", _err)

    try:
        from src.modules.dashboards.revisions_router import router as revisions_router
        api_router.include_router(revisions_router, prefix="/api/revisions", tags=["revisions"])
    except Exception as _err:
        logger.warning("Revisions router not loaded: %s", _err)

    try:
        from src.modules.plant.router import router as plant_router
        api_router.include_router(
            plant_router, prefix="/api/plant", tags=["plant"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Plant router not loaded: %s", _err)

    try:
        from src.modules.agent.router import router as agent_router
        api_router.include_router(
            agent_router, prefix="/api", tags=["agent"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Agent router not loaded: %s", _err)

    try:
        # Customer segments (rules, RFM, lifecycle, value tiers, ML groups) over any data source (EE, Analyze).
        from src.modules.segments.router import router as segments_router
        from src.modules.pricing.feature_gate import require_plan_feature as _seg_feature

        api_router.include_router(
            segments_router, prefix="/api/segments", tags=["segments"],
            dependencies=[Depends(require_valid_license), Depends(_seg_feature("segments"))],
        )
    except Exception as _err:
        logger.warning("Segments router not loaded: %s", _err)

    try:
        from src.modules.company.router import router as company_router
        from src.modules.pricing.feature_gate import require_plan_feature as _plan_feature

        api_router.include_router(
            company_router, prefix="/api/company", tags=["company"],
            dependencies=[Depends(require_valid_license), Depends(_plan_feature("agent"))],
        )
    except Exception as _err:
        logger.warning("Company router not loaded: %s", _err)

    try:
        from src.modules.partners.router import router as partners_router

        api_router.include_router(
            partners_router, prefix="/api/partners", tags=["partners"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Partners router not loaded: %s", _err)

    try:
        # AI agents speaking for the company to other companies' agents (A2A 1.0), within mandates (EE, Agent).
        from src.modules.agent_exchange.router import public as a2a_public, router as agent_exchange_router
        from src.modules.agent_exchange.service import register as _exchange_register
        from src.modules.pricing.feature_gate import require_plan_feature as _exchange_plan

        api_router.include_router(agent_exchange_router, prefix="/api/agent-exchange", tags=["agent-exchange"],
                                  dependencies=[Depends(require_valid_license), Depends(_exchange_plan("agent"))])
        api_router.include_router(a2a_public, prefix="/api/a2a", tags=["a2a"])
        _exchange_register()
    except Exception as _err:
        logger.warning("Agent exchange router not loaded: %s", _err)

    try:
        from src.modules.channels.router import router as channels_router

        api_router.include_router(
            channels_router, prefix="/api/channels", tags=["channels"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Channels router not loaded: %s", _err)

    try:
        # An organization's domains and the addresses of its public pages (EE); /api/sites for the web and TLS proxies.
        from src.modules.domains.router import router as domains_router, sites as sites_router

        api_router.include_router(domains_router, prefix="/api/domains", tags=["domains"],
                                  dependencies=[Depends(require_valid_license)])
        api_router.include_router(sites_router, prefix="/api/sites", tags=["domains"])
    except Exception as _err:
        logger.warning("Domains router not loaded: %s", _err)

    try:
        # Members' own calendars: busy times, bookings added to them, personal booking links (EE).
        from src.modules.calendars.router import router as calendars_router

        api_router.include_router(calendars_router, prefix="/api/calendars", tags=["calendars"],
                                  dependencies=[Depends(require_valid_license)])
    except Exception as _err:
        logger.warning("Calendars router not loaded: %s", _err)

    try:
        # WhatsApp, Telegram bots, Messenger and Instagram: accounts, the customer inbox, members' notices (EE, Channel).
        from src.modules.messaging.router import router as messaging_router, webhooks as messaging_webhooks

        api_router.include_router(messaging_router, prefix="/api/messaging", tags=["messaging"],
                                  dependencies=[Depends(require_valid_license)])
        api_router.include_router(messaging_webhooks, prefix="/api/messaging/webhooks", tags=["messaging"])
        # Who may answer a conversation: the shop's assistant, a published assistant, members' notices and approvals.
        import importlib

        for _name in ("src.modules.apps.shop_channel", "src.enterprise.modules.embed.messaging_handler",
                      "src.modules.agent.member_messages"):
            try:
                importlib.import_module(_name).register()
            except Exception as _herr:  # noqa: BLE001 - that feature isn't installed
                logger.warning("Messaging handler %s not registered: %s", _name, _herr)
    except Exception as _err:
        logger.warning("Messaging router not loaded: %s", _err)

    try:
        from src.modules.decision_os.router import router as decision_os_router
        api_router.include_router(
            decision_os_router, prefix="/api/decision-os", tags=["decision-os"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("DecisionOS router not loaded: %s", _err)

    try:
        from src.enterprise.modules.authentication.router import router as ee_auth_router
        api_router.include_router(ee_auth_router, prefix="", tags=["auth"])
    except Exception as _err:
        logger.warning("EE auth token exchange not loaded: %s", _err)

    try:
        from src.enterprise.modules.authentication.rbac.router import router as rbac_router
        api_router.include_router(
            rbac_router, prefix="/api/rbac", tags=["RBAC"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("RBAC router not loaded: %s", _err)

    try:
        from src.modules.organizations.router import router as organizations_router
        api_router.include_router(
            organizations_router, prefix="/api/organizations", tags=["organizations"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Organizations router not loaded: %s", _err)

    try:
        from src.modules.invitations.router import router as invitations_router
        api_router.include_router(
            invitations_router, prefix="/api/invitations", tags=["invitations"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Invitations router not loaded: %s", _err)

    try:
        from src.modules.project.router import router as project_router
        api_router.include_router(
            project_router, prefix="/api/projects", tags=["projects"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Projects router not loaded: %s", _err)

    try:
        from src.modules.platform.router import router as platform_intelligence_router
        api_router.include_router(
            platform_intelligence_router, prefix="/api", tags=["platform-intelligence"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Platform intelligence router not loaded: %s", _err)

    try:
        from src.modules.pipeline.router import router as pipeline_router
        api_router.include_router(
            pipeline_router, prefix="/api", tags=["data-pipelines"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Pipeline router not loaded: %s", _err)

    try:
        from src.modules.pipeline.catalog.router import router as catalog_router
        api_router.include_router(
            catalog_router, prefix="/api", tags=["data-catalog"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Catalog router not loaded: %s", _err)

    try:
        from src.modules.ontology.router import router as ontology_router
        api_router.include_router(
            ontology_router, prefix="/api", tags=["ontology"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Ontology router not loaded: %s", _err)

    try:
        from src.modules.pipeline.connectors.router import router as connectors_router
        api_router.include_router(
            connectors_router, prefix="/api", tags=["connectors"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Connectors router not loaded: %s", _err)

    try:
        from src.modules.pipeline.sync.router import router as sync_router
        api_router.include_router(
            sync_router, prefix="/api", tags=["pipeline-sync"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Sync router not loaded: %s", _err)

    try:
        from src.modules.pipeline.gold.router import router as gold_router
        api_router.include_router(
            gold_router, prefix="/api", tags=["gold-serving"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Gold serving router not loaded: %s", _err)

    try:
        from src.modules.pipeline.dbt.router import router as dbt_router
        api_router.include_router(
            dbt_router, prefix="/api", tags=["dbt-semantic-layer"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("dbt and MetricFlow router not loaded: %s", _err)

    try:
        from src.modules.schedule_email.router import router as schedule_email_router
        api_router.include_router(
            schedule_email_router, prefix="/api/schedule-email", tags=["schedule-email"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Schedule email router not loaded: %s", _err)

    try:
        from src.enterprise.modules.admin_config.router import router as admin_config_router
        api_router.include_router(
            admin_config_router, prefix="/api/admin", tags=["admin-config"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Admin config router not loaded: %s", _err)

    try:
        from src.modules.ai.decisions.router import router as decisions_router
        api_router.include_router(
            decisions_router, prefix="/api/ai/decisions", tags=["ai-decisions"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Decision layer router not loaded: %s", _err)

    try:
        from src.modules.ai.decisions.tool_router import router as ai_decisions_router
        api_router.include_router(
            ai_decisions_router, prefix="/api/ai-decisions", tags=["ai-decisions-tool"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("AI Decisions router not loaded: %s", _err)

    try:
        from src.modules.ai.evals.router import router as ai_accuracy_router
        api_router.include_router(
            ai_accuracy_router, prefix="/api/ai/accuracy", tags=["ai-accuracy"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("AI accuracy router not loaded: %s", _err)

    try:
        from src.modules.ai.formula_router import router as formula_router
        api_router.include_router(
            formula_router, prefix="/api/ai/formula", tags=["ai-formula"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("AI formula router not loaded: %s", _err)

    try:
        from src.modules.organizations.scim import scim_router, token_router as scim_token_router
        # IdPs call /scim/v2 with an org SCIM token (no session, no license header needed
        # beyond the instance license); admins manage tokens and group roles under /api/scim.
        api_router.include_router(
            scim_router, prefix="/scim/v2", tags=["scim"],
            dependencies=[Depends(require_valid_license)],
        )
        # Same SCIM endpoints under /api/scim/v2: the web app forwards /api/* to this server, so
        # the Identity page can show "<your app address>/api/scim/v2" — an address an identity
        # provider can reach — instead of the backend's internal host.
        api_router.include_router(
            scim_router, prefix="/api/scim/v2", tags=["scim"], include_in_schema=False,
            dependencies=[Depends(require_valid_license)],
        )
        api_router.include_router(
            scim_token_router, prefix="/api/scim", tags=["scim-admin"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("SCIM router not loaded: %s", _err)

    try:
        from src.modules.organizations.residency_router import router as residency_router
        api_router.include_router(
            residency_router, prefix="/api/ai-residency", tags=["ai-residency"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("AI residency router not loaded: %s", _err)

    try:
        from src.modules.organizations.model_access_router import router as model_access_router
        api_router.include_router(
            model_access_router, prefix="/api/ai-model-access", tags=["ai-model-access"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("AI model access router not loaded: %s", _err)

    try:
        from src.enterprise.modules.mcp_server.router import router as mcp_router
        api_router.include_router(
            mcp_router, prefix="/mcp", tags=["mcp"],
            dependencies=[Depends(require_valid_license)],
        )
        from src.enterprise.modules.mcp_server.oauth_router import app_router as mcp_oauth_app_router
        from src.enterprise.modules.mcp_server.oauth_router import router as mcp_oauth_router
        api_router.include_router(mcp_oauth_router, tags=["mcp"], dependencies=[Depends(require_valid_license)])
        api_router.include_router(mcp_oauth_app_router, prefix="/api/mcp-oauth", tags=["mcp"],
                                  dependencies=[Depends(require_valid_license)])
        from src.enterprise.modules.mcp_server.approvals_router import router as mcp_approvals_router
        api_router.include_router(mcp_approvals_router, prefix="/api/mcp/approvals", tags=["mcp"],
                                  dependencies=[Depends(require_valid_license)])
    except Exception as _err:
        logger.warning("MCP server router not loaded: %s", _err)

    try:
        from src.modules.embed.router import router as embed_router
        api_router.include_router(
            embed_router, prefix="/api/embed", tags=["embed"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Embed router not loaded: %s", _err)

    try:
        from src.enterprise.modules.embed.assistant_router import router as embed_assistant_router
        api_router.include_router(
            embed_assistant_router, prefix="/api/embed/assistants", tags=["embed-assistants"],
            dependencies=[Depends(require_valid_license)],
        )
        from src.enterprise.modules.embed.agents_router import router as ai_agents_router
        api_router.include_router(ai_agents_router, prefix="/api/agents", tags=["ai-agents"],
                                  dependencies=[Depends(require_valid_license)])
    except Exception as _err:
        logger.warning("Embed assistants router not loaded: %s", _err)

    try:
        # Anonymous/embed_jwt embed-chat surface — token-gated (chat_auth.py),
        # NOT session-gated. require_valid_license here checks this server
        # instance's own license state, same as the analogous unauthenticated
        # report-embed endpoint above; it applies fine to anonymous visitors.
        from src.enterprise.modules.embed.chat_router import router as embed_chat_router
        api_router.include_router(
            embed_chat_router, prefix="/ai/embed", tags=["embed-chat"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Embed chat router not loaded: %s", _err)

    try:
        from src.enterprise.modules.knowledge.library_router import router as knowledge_library_router
        api_router.include_router(
            knowledge_library_router, prefix="/knowledge/libraries", tags=["knowledge-libraries"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Knowledge libraries router not loaded: %s", _err)

    try:
        # Router already prefixes /knowledge/connectors — mount at root like oauth connectors.
        from src.modules.knowledge_connectors.router import router as knowledge_connectors_router
        api_router.include_router(
            knowledge_connectors_router,
            tags=["knowledge-connectors"],
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Knowledge connectors router not loaded: %s", _err)

    try:
        from src.modules.telegram.router import router as telegram_router
        api_router.include_router(
            telegram_router, prefix="/api/v1",
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Telegram router not loaded: %s", _err)

    try:
        from src.modules.teams.router import router as teams_router
        api_router.include_router(
            teams_router, prefix="/api",
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Teams router not loaded: %s", _err)

    try:
        from src.enterprise.modules.slack.router import router as slack_router
        api_router.include_router(
            slack_router, prefix="/api",
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Slack router not loaded: %s", _err)

    try:
        from src.modules.ai.domain_templates.router import router as industry_packs_router
        api_router.include_router(
            industry_packs_router, prefix="/api",
            dependencies=[Depends(require_valid_license)],
        )
    except Exception as _err:
        logger.warning("Industry packs router not loaded: %s", _err)
