"""Sign in with Telegram (telegram/signup.py): only data Telegram signed with the bot's token, and recently."""

import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

from src.shared import telegram_auth as SU

TOKEN = "123456:TEST-token"


def _widget(fields):
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    return {**fields, "hash": hmac.new(hashlib.sha256(TOKEN.encode()).digest(), check.encode(), hashlib.sha256).hexdigest()}


def _init_data(fields):
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    secret = hmac.new(b"WebAppData", TOKEN.encode(), hashlib.sha256).digest()
    return urlencode({**fields, "hash": hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()})


def test_login_widget():
    now = int(time.time())
    data = _widget({"id": 42, "first_name": "Sokha", "username": "sokha", "auth_date": now})
    assert SU.verify_widget(data, TOKEN)["id"] == 42
    assert SU.verify_widget({**data, "id": 43}, TOKEN) is None  # changed after signing
    assert SU.verify_widget(data, "other:token") is None  # another bot's
    old = _widget({"id": 42, "auth_date": now - 3 * 24 * 3600})
    assert SU.verify_widget(old, TOKEN) is None  # too old to replay


def test_mini_app_init_data():
    now = int(time.time())
    user = json.dumps({"id": 42, "first_name": "Sokha", "language_code": "km"})
    raw = _init_data({"user": user, "auth_date": str(now), "query_id": "AAE", "signature": "sig"})
    assert SU.verify_init_data(raw, TOKEN)["language_code"] == "km"
    assert SU.verify_init_data(raw.replace("Sokha", "Dara"), TOKEN) is None
    assert SU.verify_init_data("", TOKEN) is None
