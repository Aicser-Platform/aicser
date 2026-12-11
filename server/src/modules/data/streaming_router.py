"""Streaming ingestion (Kafka -> ClickHouse) routes for the data module."""

from __future__ import annotations

import asyncio
import logging
from typing import Optional, Union

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.authentication.helpers import extract_user_payload
from src.modules.pricing.feature_gate import get_user_organization_id, require_plan_feature

logger = logging.getLogger(__name__)

router = APIRouter()


class StreamCreateRequest(BaseModel):
    data_source_id: str
    kafka_brokers: str
    topic: str
    consumer_group: str = "aiser"
    format: str = "JSONEachRow"
    target_table: str
    columns: list[dict]  # [{"name": str, "ch_type": str}]
    streaming_mode: str = "realtime"  # realtime | microbatch


class KafkaBrokersTestRequest(BaseModel):
    kafka_brokers: str
    topic: Optional[str] = None


async def _streams_user_org(
    current_token: Union[str, dict],
    db: AsyncSession,
) -> tuple[str, str]:
    """Return (user_id, org_id) for stream APIs."""
    user_payload = (
        current_token
        if isinstance(current_token, dict)
        else extract_user_payload(current_token)
    )
    user_id = str(
        (user_payload or {}).get("id")
        or (user_payload or {}).get("user_id")
        or (user_payload or {}).get("sub")
        or ""
    ).strip()
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": "Authentication required"},
        )
    org_id = await get_user_organization_id(user_id, db)
    if not org_id and user_payload:
        org_id = (
            str(
                user_payload.get("organization_id") or user_payload.get("org_id") or ""
            ).strip()
            or None
        )
    if not org_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "message": "Join or select an organization to manage stream ingestion."
            },
        )
    return user_id, org_id


@router.post(
    "/streams/test-kafka", dependencies=[Depends(require_plan_feature("streaming"))]
)
async def test_kafka_brokers(
    request: KafkaBrokersTestRequest,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
):
    """Verify Kafka broker connectivity (and optional topic) before creating a stream."""
    _ = current_token
    brokers = (request.kafka_brokers or "").strip()
    if not brokers:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "kafka_brokers is required"},
        )
    from src.shared.datasource_target import brokers_refusal

    refusal = await brokers_refusal(brokers)
    if refusal:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail={"message": refusal})
    try:
        from kafka import KafkaAdminClient  # type: ignore
    except ImportError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"message": "kafka-python not installed on server"},
        ) from None

    def _probe():
        admin = KafkaAdminClient(
            bootstrap_servers=[b.strip() for b in brokers.split(",") if b.strip()],
            request_timeout_ms=10000,
        )
        try:
            return set(admin.list_topics())
        finally:
            admin.close()

    try:
        topics = await asyncio.to_thread(_probe)
    except Exception as e:
        return {"success": False, "error": str(e)}

    topic = (request.topic or "").strip()
    out: dict = {"success": True, "topic_count": len(topics)}
    if topic:
        out["topic_found"] = topic in topics
        if topic not in topics:
            out["message"] = f"Broker OK but topic '{topic}' was not found"
    else:
        out["message"] = "Kafka brokers reachable"
    return out


@router.post("/streams", dependencies=[Depends(require_plan_feature("streaming"))])
async def create_stream(
    request: StreamCreateRequest,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Create a ClickHouse Kafka engine stream into a MergeTree landing table (org-scoped)."""
    from src.enterprise.modules.data.services.streaming_ingestion_service import (
        ColumnDef,
        StreamDefinition,
        StreamingIngestionService,
    )

    mode = (request.streaming_mode or "realtime").strip().lower()
    if mode not in ("realtime", "microbatch"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "streaming_mode must be 'realtime' or 'microbatch'."},
        )

    try:
        _uid, org_id = await _streams_user_org(current_token, db)

        defn = StreamDefinition(
            data_source_id=request.data_source_id,
            kafka_brokers=request.kafka_brokers.strip(),
            topic=request.topic.strip(),
            consumer_group=(request.consumer_group or "aiser").strip(),
            format=request.format.strip(),
            target_table=request.target_table.strip(),
            columns=[ColumnDef(**c) for c in request.columns],
            streaming_mode=mode,
        )
        svc = StreamingIngestionService(db)
        result = await svc.create_stream(defn, org_id)
        if not result.get("success"):
            err = result.get("error", "Stream creation failed")
            logger.warning("create_stream rejected: %s", err)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail={"message": err}
            )
        return result
    except HTTPException:
        raise
    except Exception as e:
        logger.error("create_stream failed: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "message": "Could not create the stream. Try again or contact support."
            },
        ) from e


@router.get("/streams", dependencies=[Depends(require_plan_feature("streaming"))])
async def list_streams(
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """List stream definitions for the organisation."""
    from src.enterprise.modules.data.services.streaming_ingestion_service import (
        StreamingIngestionService,
    )

    try:
        _uid, org_id = await _streams_user_org(current_token, db)
        svc = StreamingIngestionService(db)
        return {"streams": await svc.list_streams(org_id)}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("list_streams failed: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Could not load streams."},
        ) from e


@router.get(
    "/streams/{stream_id}/status",
    dependencies=[Depends(require_plan_feature("streaming"))],
)
async def get_stream_status(
    stream_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Get consumer lag and throughput for a stream."""
    from src.enterprise.modules.data.services.streaming_ingestion_service import (
        StreamingIngestionService,
    )

    try:
        _uid, org_id = await _streams_user_org(current_token, db)
        svc = StreamingIngestionService(db)
        out = await svc.get_stream_status(stream_id, org_id)
        if out.get("error"):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail={"message": out["error"]}
            )
        return out
    except HTTPException:
        raise
    except Exception as e:
        logger.error("get_stream_status failed: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Could not load stream status."},
        ) from e


@router.post(
    "/streams/{stream_id}/test",
    dependencies=[Depends(require_plan_feature("streaming"))],
)
async def test_stream(
    stream_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Peek at rows from the Kafka engine table (debug)."""
    from src.enterprise.modules.data.services.streaming_ingestion_service import (
        StreamingIngestionService,
    )

    try:
        _uid, org_id = await _streams_user_org(current_token, db)
        svc = StreamingIngestionService(db)
        out = await svc.test_stream(stream_id, org_id)
        if isinstance(out, dict) and out.get("error"):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail={"message": out["error"]}
            )
        return out
    except HTTPException:
        raise
    except Exception as e:
        logger.error("test_stream failed: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Could not sample stream data."},
        ) from e


@router.delete(
    "/streams/{stream_id}", dependencies=[Depends(require_plan_feature("streaming"))]
)
async def delete_stream(
    stream_id: str,
    current_token: Union[str, dict] = Depends(JWTCookieBearer()),
    db: AsyncSession = Depends(get_async_session),
):
    """Drop Kafka engine table + MV and remove the stream record (landing MergeTree kept)."""
    from src.enterprise.modules.data.services.streaming_ingestion_service import (
        StreamingIngestionService,
    )

    try:
        _uid, org_id = await _streams_user_org(current_token, db)
        svc = StreamingIngestionService(db)
        result = await svc.delete_stream(stream_id, org_id)
        if result.get("error"):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"message": result["error"]},
            )
        return result
    except HTTPException:
        raise
    except Exception as e:
        logger.error("delete_stream failed: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Could not remove the stream."},
        ) from e
