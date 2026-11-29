"""A scheduled brief can go to Teams, Slack or email: addresses sealed at rest, masked when shown,
opened only to send."""

import json
from types import SimpleNamespace

import pytest

from src.modules.agent import schedules as S
from src.shared import deliver as D

HOOK = "https://contoso.webhook.office.com/webhookb2/abc/IncomingWebhook/xyz"


def test_delivery_addresses_are_sealed_and_masked():
    inputs = S._sealed_inputs({"region": "South"}, [{"type": "teams", "url": HOOK}, {"type": "fax", "to": "1"}])
    assert HOOK not in inputs[S.DELIVER_KEY] and json.loads(inputs[S.DELIVER_KEY])[0]["url"].startswith("enc:v1:")
    row = SimpleNamespace(id="s", name="MILO brief", enabled=True, owner_id="o", org_agent_id=None, skill_id=None,
                          goal="g", inputs=inputs, project_id=None, data_source_id=None, frequency="daily", hour=9,
                          minute=0, weekday=0, month_day=None, timezone="Asia/Ho_Chi_Minh", notify="always", next_run_at=None,
                          last_run_at=None, last_run_id=None, last_status=None)
    shown = S.to_dict(row)
    assert shown["inputs"] == {"region": "South"} and len(shown["deliver"]) == 1
    assert HOOK not in json.dumps(shown) and shown["deliver"][0]["url"].startswith("••••")
    # Sending the masked form back keeps the stored address.
    again = S._sealed_inputs({"region": "North"}, shown["deliver"], row)
    assert json.loads(again[S.DELIVER_KEY])[0]["url"] == json.loads(inputs[S.DELIVER_KEY])[0]["url"]


@pytest.mark.asyncio
async def test_deliver_opens_the_address_only_to_send(monkeypatch):
    posts = []

    async def post(url, payload):
        posts.append((url, payload))
        return True

    monkeypatch.setattr(D, "_post", post)
    sealed = json.loads(S._sealed_inputs({}, [{"type": "teams", "url": HOOK}])[S.DELIVER_KEY])
    out = await D.deliver(sealed, "MILO brief", "Sales fell 6% in the South…", "https://aicser/agent/r1")
    assert out == {"sent": 1, "failed": 0, "blocked": 0} and posts[0][0] == HOOK
    card = posts[0][1]["attachments"][0]["content"]
    assert card["body"][0]["text"] == "MILO brief" and card["actions"][0]["url"] == "https://aicser/agent/r1"
