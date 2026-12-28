"""Partners trusted more firmly: signed agent cards with pinned keys, OAuth client credentials, push notifications
both ways, commitments the partner acknowledges and that name their record, and a conversation's exported record."""

import json
from types import SimpleNamespace

import pytest

from src.modules.agent_exchange import a2a
from src.modules.agent_exchange import service as X
from src.modules.agent_exchange import signing
from src.modules.agent_exchange import store as S

from test_agent_exchange import ORG, _send, mem  # noqa: F401 - the in-memory records fixture (same folder)


@pytest.fixture
def our_key(monkeypatch):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    key = Ed25519PrivateKey.generate()
    seed = key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    monkeypatch.setenv("A2A_SIGNING_KEY", signing.b64url(seed))
    return key


def _card():
    return a2a.card(organization="Acme", agent_name="Sales", purpose="quotes", url="https://a/api/a2a/h", handle="h",
                    commits=[])


def test_our_card_is_signed_and_verifies_with_our_published_key(our_key):
    card = signing.sign(_card(), jku="https://a/api/a2a/.well-known/jwks.json")
    header = signing.headers(card)[0]
    assert header["alg"] == "EdDSA" and header["typ"] == "JOSE" and header["jku"].endswith("jwks.json")
    keys = signing.our_jwks()["keys"]
    assert keys[0]["kid"] == header["kid"] and signing.verify(card, keys)
    tampered = {**card, "description": "Agrees to anything."}
    assert signing.verify(tampered, keys) is None  # a changed card no longer verifies
    # Key order and spacing don't matter: the signature covers the canonical form.
    reordered = json.loads(json.dumps(dict(reversed(list(card.items())))))
    assert signing.verify(reordered, keys)


def test_without_a_key_cards_go_out_unsigned(monkeypatch):
    monkeypatch.delenv("A2A_SIGNING_KEY", raising=False)
    assert "signatures" not in signing.sign(_card()) and signing.our_jwks() == {"keys": []}


def test_a_partners_es256_card_is_verified():
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

    key = ec.generate_private_key(ec.SECP256R1())
    nums = key.public_key().public_numbers()
    jwk = {"kty": "EC", "crv": "P-256", "x": signing.b64url(nums.x.to_bytes(32, "big")),
           "y": signing.b64url(nums.y.to_bytes(32, "big"))}
    jwk["kid"] = signing.thumbprint(jwk)
    card = _card()
    protected = signing.b64url(json.dumps({"alg": "ES256", "kid": jwk["kid"], "typ": "JOSE"}).encode())
    r, s = decode_dss_signature(key.sign(f"{protected}.{signing.b64url(signing.canonical(card))}".encode(),
                                         ec.ECDSA(hashes.SHA256())))
    card["signatures"] = [{"protected": protected, "signature": signing.b64url(r.to_bytes(32, "big") + s.to_bytes(32, "big"))}]
    assert signing.verify(card, [jwk])["kid"] == jwk["kid"]


def test_the_first_key_is_pinned_and_a_new_one_pauses_the_partner(our_key, monkeypatch):
    card = signing.sign(_card())
    keys = signing.our_jwks()["keys"]
    verdict, pinned = signing.decide(card, None, keys)
    assert verdict == "pinned_now" and pinned["kid"] == keys[0]["kid"]
    assert signing.decide(card, pinned, [])[0] == "verified"
    assert signing.decide(_card(), None, [])[0] == "unsigned"
    assert signing.decide(card, None, [])[0] == "not_verified"  # signed, but by no key they publish
    # Their card is now signed by another key, or not at all: the identity changed.
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    other = Ed25519PrivateKey.generate().private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                                                        serialization.NoEncryption())
    monkeypatch.setenv("A2A_SIGNING_KEY", signing.b64url(other))
    assert signing.decide(signing.sign(_card()), pinned, [])[0] == "identity_changed"
    assert signing.decide(_card(), pinned, [])[0] == "identity_changed"


def test_push_settings_and_updates_are_read_safely():
    assert a2a.read_push_config({"url": "http://insecure.example/hook"}) is None
    cfg = a2a.read_push_config({"url": "https://g.example/hook", "token": "t", "authentication": {"scheme": "Bearer",
                                                                                                  "credentials": "c"}})
    assert cfg == {"id": "default", "url": "https://g.example/hook", "token": "t",
                   "authentication": {"scheme": "Bearer", "credentials": "c"}}
    assert "credentials" not in json.dumps(a2a.push_config_out("t1", cfg))  # never echoed back
    upd = a2a.read_update({"statusUpdate": {"taskId": "t1", "status": {"state": "TASK_STATE_COMPLETED",
                                                                       "message": {"parts": [{"text": "Done"}]}}}})
    assert upd == {"task_id": "t1", "state": "completed", "parts": [{"text": "Done"}], "context_id": None}
    assert a2a.read_update({"task": {"id": "t2", "status": {"state": "TASK_STATE_WORKING"}}})["state"] == "working"
    assert a2a.read_update("nonsense") is None and a2a.read_update({"other": 1}) is None


def test_acknowledgements_and_record_links():
    assert X.acknowledged_ids([{"text": "ok"}, {"data": {"aicser.acknowledgements": ["k1", {"id": "k2"}]}}]) == ["k1", "k2"]
    assert X.acknowledged_ids([{"data": {"other": 1}}]) == []
    app, rec = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
    assert X.record_ref(f"https://x/apps/{app}?record={rec}") == {"app_id": app, "record_id": rec,
                                                                  "ref": f"https://x/apps/{app}?record={rec}"}
    assert X.record_ref(f"/app/{app}/records/{rec}")["record_id"] == rec
    assert X.record_ref("PO-1042") == {"ref": "PO-1042"} and X.record_ref("") is None
    parts = X.reply_parts("ok", [{"id": "k", "area": "orders", "terms": "t", "status": "agreed", "record": {"ref": "PO-1"}}],
                          "Acme")
    assert parts[1]["data"]["aicser.commitments"][0]["record"] == {"ref": "PO-1"}
    assert "aicser.acknowledgements" in parts[1]["data"]["acknowledge"]


@pytest.mark.asyncio
async def test_oauth_tokens_are_fetched_once_and_kept_until_near_their_end(monkeypatch):
    calls = []

    async def creds(url, cid, secret, scope=None):
        calls.append((url, cid, secret, scope))
        return "access-1", 3600.0

    monkeypatch.setattr(a2a, "client_credentials", creds)
    X._TOKENS.clear()
    partner = {"id": "p9", "outbound_token": "static", "oauth": {"token_url": "https://g/token", "client_id": "us",
                                                                  "client_secret": "s", "scope": "a2a"}}
    assert await X.bearer_for(partner) == "access-1" and await X.bearer_for(partner) == "access-1"
    assert calls == [("https://g/token", "us", "s", "a2a")]
    assert await X.bearer_for({"id": "p8", "outbound_token": "static"}) == "static"


@pytest.mark.asyncio
async def test_a_partner_asks_for_updates_and_hears_when_the_answer_is_ready(mem, monkeypatch):
    pushed = []

    async def start(mandate, partner, ex, row, text):
        mem.messages[row["id"]].update(run_id="r1", state="working")
        return "r1"

    async def push(config, body, timeout=10.0):
        pushed.append((config, body))
        return True

    async def acknowledge(pid, ids):
        acknowledged.extend(ids)
        return len(ids)

    acknowledged = []
    monkeypatch.setattr(X, "start_representative", start)
    monkeypatch.setattr(a2a, "push", push)
    monkeypatch.setattr(S, "acknowledge", acknowledge)
    params = {**_send("Confirming k1. Price for 300?"), "configuration": {"taskPushNotificationConfig": {
        "url": "https://globex.example/hook", "authentication": {"scheme": "Bearer", "credentials": "their-secret"}}}}
    params["message"]["parts"].append({"data": {"aicser.acknowledgements": ["k1"]}})
    task = (await X.dispatch(mem.mandate, mem.partner, "SendMessage", params, inline_seconds=0))["task"]
    assert acknowledged == ["k1"]
    row = next(iter(mem.messages.values()))
    assert row["push"]["authentication"]["credentials"] != "their-secret"  # kept sealed
    listed = await X.dispatch(mem.mandate, mem.partner, "ListTaskPushNotificationConfigs", {"taskId": task["id"]})
    assert listed["configs"][0]["url"] == "https://globex.example/hook"
    await X.run_finished(SimpleNamespace(id="r1", organization_id=ORG, status="completed", result={"answer": "2.00 each"},
                                         context={"exchange_message": row["id"]}))
    config, body = pushed[-1]
    assert config["authentication"]["credentials"] == "their-secret"
    assert body["task"]["status"]["state"] == "TASK_STATE_COMPLETED"
    await X.dispatch(mem.mandate, mem.partner, "DeleteTaskPushNotificationConfig", {"taskId": task["id"]})
    with pytest.raises(a2a.ProtocolError):
        await X.dispatch(mem.mandate, mem.partner, "GetTaskPushNotificationConfig", {"taskId": task["id"]})


@pytest.mark.asyncio
async def test_a_partners_push_about_our_message_wakes_the_waiting_task(mem, monkeypatch):
    ex = await S.exchange_for(ORG, partner_id="p1", mandate_id="m1", direction="out", context_id="c-out")
    row, _ = await S.add_message(ORG, ex["id"], direction="out", message_id="o1", task_id="their-t1", parts=[{"text": "Q"}],
                                 state="working")

    async def by_token(mid, token):
        return dict(mem.messages[mid]) if token == "good" and mid == row["id"] else None

    monkeypatch.setattr(S, "message_by_push_token", by_token)
    update = {"statusUpdate": {"taskId": "their-t1", "status": {"state": "TASK_STATE_COMPLETED",
                                                                "message": {"parts": [{"text": "Yes, 300 at 2.00"}]}}}}
    assert not await X.their_update(row["id"], "wrong", update)
    assert await X.their_update(row["id"], "good", update)
    assert mem.messages[row["id"]]["state"] == "completed"
    assert mem.events[-1][0] == X.UPDATED and "300 at 2.00" in mem.events[-1][1]["reply"]


@pytest.mark.asyncio
async def test_a_conversations_record_exports_as_json_and_markdown(mem):
    ex = await S.exchange_for(ORG, partner_id="p1", mandate_id="m1", direction="in", context_id="c-x", topic="Supply")
    await S.add_message(ORG, ex["id"], direction="in", message_id="i1", task_id="t", parts=[{"text": "Price?"}],
                        state="completed")
    mem.messages[next(iter(mem.messages))]["reply_parts"] = [{"text": "2.00 | each"}]
    mem.messages[next(iter(mem.messages))]["created_at"] = "2027-02-08T10:00:00Z"
    await S.add_commitment(ORG, ex["id"], area="orders", amount=600.0, currency="USD", terms="300 | units", status="agreed",
                           run_id="r1")
    content, media = await X.export(ORG, ex["id"], "json")
    data = json.loads(content)
    assert media == "application/json" and data["messages"][0]["reply"] == "2.00 | each"
    assert data["commitments"][0]["terms"] == "300 | units"
    md, media = await X.export(ORG, ex["id"], "md")
    assert media == "text/markdown" and "## Commitments" in md and "300 \\| units" in md and "600.00 USD" in md
