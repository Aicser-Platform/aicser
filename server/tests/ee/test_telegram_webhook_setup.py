"""A webhook address Telegram can't reach doesn't leave the bots silent."""

from unittest.mock import AsyncMock, patch

import pytest
from telegram.error import BadRequest

from src.modules.telegram import bot as B
from src.modules.telegram import market_bot as MB
from src.modules.telegram import webhook as W

DEAD = BadRequest("Bad webhook: failed to resolve host: name or service not known")


@pytest.fixture(autouse=True)
def addresses(monkeypatch):
    monkeypatch.setattr(W.settings, "TELEGRAM_WEBHOOK_URL", "https://api.example.com/")
    monkeypatch.setenv("RAILWAY_PUBLIC_DOMAIN", "svc.up.railway.app")


@pytest.mark.asyncio
async def test_the_configured_address_is_used_when_it_works():
    bot = AsyncMock()
    await W.register_webhook(bot, "/hook", "s")
    bot.set_webhook.assert_awaited_once_with(
        url="https://api.example.com/hook", secret_token="s"
    )


@pytest.mark.asyncio
async def test_a_dead_address_falls_back_to_the_railway_domain():
    bot = AsyncMock()
    bot.set_webhook.side_effect = [DEAD, True]
    await W.register_webhook(bot, "/hook", "s")
    assert bot.set_webhook.await_args.kwargs["url"] == "https://svc.up.railway.app/hook"


@pytest.mark.asyncio
async def test_no_working_address_is_an_error_and_no_setting_means_off(monkeypatch):
    bot = AsyncMock()
    bot.set_webhook.side_effect = DEAD
    with pytest.raises(BadRequest):
        await W.register_webhook(bot, "/hook", "s")
    monkeypatch.setattr(W.settings, "TELEGRAM_WEBHOOK_URL", "")
    assert W.webhook_bases() == []


@pytest.mark.asyncio
async def test_the_market_bot_starts_when_the_main_bot_cannot():
    market = AsyncMock()
    with (
        patch.object(B, "_setup_main_bot", AsyncMock(side_effect=DEAD)),
        patch.object(MB, "setup_market_bot", market),
    ):
        with pytest.raises(BadRequest):
            await B.setup_bot()
    market.assert_awaited_once()


@pytest.mark.asyncio
async def test_updates_that_come_while_the_bot_starts_are_not_lost(monkeypatch):
    from fastapi import HTTPException

    from src.modules.telegram import router as R

    monkeypatch.setattr(B, "application", None)
    monkeypatch.setattr(R, "_expected_webhook_secret", lambda: None)
    with pytest.raises(HTTPException) as later:
        await R.telegram_webhook(AsyncMock())
    assert later.value.status_code == 503  # anything but 2xx: Telegram sends it again


def _polled(url):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    return SimpleNamespace(
        bot=SimpleNamespace(
            username="testbot",
            get_webhook_info=AsyncMock(return_value=SimpleNamespace(url=url)),
        ),
        updater=SimpleNamespace(
            running=True, start_polling=AsyncMock(), stop=AsyncMock()
        ),
    )


@pytest.mark.asyncio
async def test_polling_never_takes_a_live_bot_offline():
    from src.modules.telegram.webhook import start_polling, stop_polling

    live, test = _polled("https://api.example.com/hook"), _polled("")
    assert not await start_polling(live)
    live.updater.start_polling.assert_not_awaited()
    assert await start_polling(test)
    test.updater.start_polling.assert_awaited_once()
    await stop_polling(test)
    test.updater.stop.assert_awaited_once()


@pytest.mark.asyncio
async def test_a_development_server_never_moves_a_bot_live_elsewhere(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setenv("ENVIRONMENT", "development")
    bot = AsyncMock()
    bot.get_webhook_info.return_value = SimpleNamespace(url="https://aicserserver-productions.up.railway.app/api/v1/telegram/webhook")
    await W.register_webhook(bot, "/hook", "s")
    bot.set_webhook.assert_not_awaited()  # production keeps its bot
    monkeypatch.setenv("TELEGRAM_TAKE_OVER", "1")
    await W.register_webhook(bot, "/hook", "s")
    bot.set_webhook.assert_awaited_once()  # on purpose only
    monkeypatch.delenv("TELEGRAM_TAKE_OVER")
    monkeypatch.setenv("ENVIRONMENT", "production")
    bot.set_webhook.reset_mock()
    await W.register_webhook(bot, "/hook", "s")
    bot.set_webhook.assert_awaited_once()  # production itself always points its bot at itself
