"""An answer that failed is counted as failed, however its state marked it."""

import uuid

import pytest

from ee.modules.ai.services import quality_metrics_service as Q


class _Session:
    def __init__(self, rows):
        self.rows = rows

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    def add(self, row):
        self.rows.append(row)

    async def commit(self):
        return None


@pytest.mark.asyncio
@pytest.mark.parametrize("state,failed", [
    ({"error": "boom"}, True),
    ({"critical_failure": True}, True),
    ({"success": True}, False),
])
async def test_failed_answers_are_marked(state, failed):
    rows = []
    await Q.record_quality_metrics(
        lambda: _Session(rows),
        message_id=str(uuid.uuid4()),
        conversation_id=str(uuid.uuid4()),
        final_state=state,
    )
    assert len(rows) == 1 and rows[0].had_error is failed
