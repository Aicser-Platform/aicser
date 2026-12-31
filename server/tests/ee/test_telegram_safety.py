"""The Telegram safety scan: what each check finds, and what the bot then does."""

from __future__ import annotations

import asyncio
import io
import json
import os
import re
import struct
import uuid
import zipfile
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(
    not is_ee_enabled(), reason="Telegram is enterprise-only (AISER_EDITION=enterprise)"
)
needs_db = pytest.mark.skipif(
    "127.0.0.1:55432" not in os.getenv("DATABASE_URL", ""),
    reason="needs the throwaway database",
)
EICAR = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + b"EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
RAR = b"Rar!\x1a\x07\x01\x00" + b"x" * 40


def _zip(**files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, body in files.items():
            z.writestr(name.replace("__", "."), body)
    return out.getvalue()


def _manifest(package, permissions, service=None, *, nameless=False):
    """A compiled AndroidManifest.xml, as Android's tools write it. nameless: attribute names removed, as some malware does."""
    words = [
        "" if nameless else "name",
        "" if nameless else "permission",
        "package",
        "manifest",
        "uses-permission",
        "service",
        package,
        *permissions,
        service or "",
    ]
    data = b"".join(
        struct.pack("<H", len(w)) + w.encode("utf-16-le") + b"\0\0" for w in words
    )
    offsets, at = [], 0
    for w in words:
        offsets.append(at)
        at += 4 + 2 * len(w)
    data += b"\0" * (-len(data) % 4)
    start = 28 + 4 * len(words)
    pool = (
        struct.pack("<HHIIIIII", 1, 28, start + len(data), len(words), 0, 0, start, 0)
        + struct.pack(f"<{len(words)}I", *offsets)
        + data
    )
    ids = struct.pack("<HHIII", 0x0180, 8, 16, 0x01010003, 0x01010006)

    def tag(name, *attrs):
        body = struct.pack("<IIHHHHHH", 0xFFFFFFFF, name, 20, 20, len(attrs), 0, 0, 0)
        body += b"".join(
            struct.pack("<IIIHBBI", 0xFFFFFFFF, k, v, 8, 0, 3, v) for k, v in attrs
        )
        return struct.pack("<HHIII", 0x0102, 16, 16 + len(body), 1, 0xFFFFFFFF) + body

    tags = tag(3, (2, 6)) + b"".join(
        tag(4, (0, 7 + i)) for i in range(len(permissions))
    )
    if service:
        tags += tag(5, (1, 7 + len(permissions)))
    return (
        struct.pack("<HHI", 3, 8, 8 + len(pool) + len(ids) + len(tags))
        + pool
        + ids
        + tags
    )


def _apk(
    package="com.example.game", permissions=(), service=None, certificate=None, **kw
):
    raw = _zip(
        AndroidManifest__xml=_manifest(package, list(permissions), service, **kw),
        classes__dex="x",
    )
    if certificate is None:
        return raw
    lp = lambda b: struct.pack("<I", len(b)) + b  # noqa: E731
    value = lp(lp(lp(lp(b"digest") + lp(lp(certificate)) + lp(b""))))
    pair = struct.pack("<QI", 4 + len(value), 0x7109871A) + value
    size = len(pair) + 24
    block = (
        struct.pack("<Q", size) + pair + struct.pack("<Q", size) + b"APK Sig Block 42"
    )
    end = raw.rfind(b"PK\x05\x06")
    directory = struct.unpack_from("<I", raw, end + 16)[0]
    return (
        raw[:directory]
        + block
        + raw[directory : end + 16]
        + struct.pack("<I", directory + len(block))
        + raw[end + 20 :]
    )


def test_only_a_check_that_passed_makes_clean():
    from src.modules.telegram.safety.verdict import (
        CLEAN,
        DANGER,
        SUSPICIOUS,
        UNCHECKED,
        Finding,
        worst,
    )

    assert worst([]) == UNCHECKED and worst([Finding(CLEAN)]) == CLEAN
    assert worst([Finding(CLEAN), Finding(UNCHECKED)]) == UNCHECKED
    assert (
        worst([Finding(UNCHECKED), Finding(SUSPICIOUS), Finding(CLEAN)]) == SUSPICIOUS
    )
    assert worst([Finding(SUSPICIOUS), Finding(DANGER), Finding(UNCHECKED)]) == DANGER


@pytest.mark.parametrize("nameless", [False, True])
def test_an_apps_permissions_and_name_are_read(nameless):
    from src.modules.telegram.safety import apk

    app = apk.read(
        _apk(
            "com.evil.bank",
            ["android.permission.READ_SMS", "android.permission.INTERNET"],
            "android.permission.BIND_ACCESSIBILITY_SERVICE",
            nameless=nameless,
        )
    )
    assert app.package == "com.evil.bank" and app.risks == [
        "read your SMS (bank codes)",
        "read and control your screen",
    ]
    assert apk.read(_apk(permissions=["android.permission.INTERNET"])).risks == []


def test_a_known_apps_name_with_another_makers_signature_is_a_fake(monkeypatch):
    import hashlib

    from src.modules.telegram.safety import apk

    monkeypatch.setenv(
        "AISER_APK_SIGNERS",
        json.dumps({"com.bank": [hashlib.sha256(b"real").hexdigest().upper()]}),
    )
    assert not apk.is_fake(apk.read(_apk("com.bank", certificate=b"real")))
    assert apk.is_fake(apk.read(_apk("com.bank", certificate=b"mine"))) and apk.is_fake(
        apk.read(_apk("com.bank"))
    )
    assert not apk.is_fake(apk.read(_apk("com.other", certificate=b"mine")))


def test_risky_kinds_are_known_by_their_contents():
    from src.modules.telegram.safety.files import kind

    def say(name, data, allow_apk=True):
        return [(f.level, f.reason) for f in kind(name, data, allow_apk=allow_apk)]

    assert say("a.rar", RAR) == [("suspicious", "RAR file")]
    assert say("invoice.pdf", RAR) == [
        ("suspicious", "RAR file with another file's name")
    ]
    assert say("photo.jpg", b"MZ\x90") == [
        ("suspicious", "program with another file's name")
    ]
    assert say("a.docx", _zip(**{"word/vbaProject__bin": "x"})) == [
        ("suspicious", "Office file with macros")
    ]
    assert say("a.zip", _zip(run__js="x"))[0][1].startswith("archive with a program")
    assert say("a.zip", b"PK\x03\x04broken")[0][1].startswith("broken archive")
    assert (
        say("a.docx", _zip(**{"word/document__xml": "x"})) == []
        and say("a.pdf", b"%PDF-1.7") == []
    )
    # An app is an app under any name; whether apps are allowed is the organization's choice.
    assert say("menu.pdf", _apk(), allow_apk=False)[0] == (
        "danger",
        "Android apps aren't allowed here",
    )
    assert (
        say("menu.apk", _apk())[0][0] == "suspicious"
        and say("menu.zip", _zip(game__apk="x"), allow_apk=False)[0][0] == "danger"
    )
    locked = bytearray(_zip(a__txt="x"))
    locked[locked.rfind(b"PK\x01\x02") + 8] |= 1
    assert say("a.zip", bytes(locked))[0][1].startswith("password-protected")


@pytest.mark.asyncio
async def test_clamavs_answers(monkeypatch):
    from src.modules.telegram.safety import files

    got, answer = [], [b""]

    async def serve(reader, writer):
        assert await reader.readexactly(10) == b"zINSTREAM\0"
        body = b""
        while n := struct.unpack(">I", await reader.readexactly(4))[0]:
            body += await reader.readexactly(n)
        got.append(body)
        writer.write(answer[0])
        await writer.drain()
        writer.close()

    monkeypatch.delenv("AISER_CLAMAV_HOST", raising=False)
    assert (await files.virus(b"x")).level == "unchecked"
    server = await asyncio.start_server(serve, "127.0.0.1", 0)
    monkeypatch.setenv(
        "AISER_CLAMAV_HOST", f"127.0.0.1:{server.sockets[0].getsockname()[1]}"
    )
    big = os.urandom(200_000)
    for said, level, certain in (
        (b"stream: OK\0", "clean", False),
        (b"stream: Win.Test FOUND\0", "danger", True),
        (b"stream: Heuristics.X FOUND\0", "suspicious", False),
        (b"INSTREAM size limit exceeded. ERROR\0", "unchecked", False),
        (b"", "unchecked", False),
    ):
        answer[0] = said
        found = await files.virus(big)
        assert (found.level, found.certain) == (level, certain) and got[-1] == big
    server.close()
    await server.wait_closed()
    assert (await files.virus(b"x")).level == "unchecked"  # down


def _message(text="", entities=(), buttons=(), document=None, mid=5, **extra):
    from telegram import (
        Chat,
        InlineKeyboardButton,
        InlineKeyboardMarkup,
        Message,
        MessageEntity,
        User,
    )
    from datetime import datetime, timezone

    return Message(
        mid,
        datetime.now(timezone.utc),
        Chat(-100, "supergroup"),
        from_user=User(7, "Dara", False),
        text=text or None,
        entities=[MessageEntity(**e) for e in entities],
        document=document,
        reply_markup=(
            InlineKeyboardMarkup([[InlineKeyboardButton("x", url=u)] for u in buttons])
            if buttons
            else None
        ),
        **extra,
    )


def test_links_are_found_where_people_hide_them():
    from src.modules.telegram.safety import links

    m = _message(
        "😀 evil.com and click here",
        [
            {"type": "url", "offset": 3, "length": 8},
            {
                "type": "text_link",
                "offset": 16,
                "length": 10,
                "url": "https://bad.example/x",
            },
        ],
        ["https://button.example", "tg://user?id=1"],
    )
    assert links.links_in(m) == [
        "http://evil.com",
        "https://bad.example/x",
        "https://button.example",
    ]


def test_a_site_covers_what_is_under_it_and_nothing_that_looks_like_it():
    from src.modules.telegram.safety import links

    assert (
        links.clean_site("https://www.Example.com/a?b") == "example.com"
        and links.clean_site("not a site") is None
    )
    assert links.listed(links.site("https://a.example.com"), ["example.com"])
    assert not links.listed(links.site("https://badexample.com"), ["example.com"])
    assert not links.listed(links.site("https://example.com.evil.net"), ["example.com"])
    assert not links.listed(
        links.site("https://example.com@evil.net/"), ["example.com"]
    )


@pytest.mark.asyncio
async def test_link_answers(monkeypatch):
    import httpx

    from src.modules.telegram.safety import links, scam_list
    from src.modules.telegram.safety.verdict import (
        CLEAN,
        SUSPICIOUS,
        UNCHECKED,
        Finding,
    )

    listed = AsyncMock(return_value=Finding(UNCHECKED, "no list"))
    monkeypatch.setattr(scam_list, "check", listed)
    asked, status = [], [200]

    def answer(request):
        asked.append(request)
        return httpx.Response(
            status[0],
            json=(
                {"threat": {"threatTypes": ["SOCIAL_ENGINEERING"]}}
                if "bad" in str(request.url)
                else {}
            ),
        )

    real = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: real(transport=httpx.MockTransport(answer), **kw),
    )
    links._seen.clear()
    monkeypatch.delenv("AISER_WEB_RISK_KEY", raising=False)
    assert [f.level for f in await links.check(["https://a.com"], [])] == [
        "unchecked"
    ] and not asked
    assert [f.level for f in await links.check(["https://x.a.com"], ["a.com"])] == [
        "danger",
        "unchecked",
    ]
    listed.return_value = Finding(CLEAN)
    assert [f.level for f in await links.check(["https://a.com"], [])] == [
        "clean"
    ] and not asked  # no key needed
    monkeypatch.setenv("AISER_WEB_RISK_KEY", "k")
    found = await links.check(["https://a.com", "https://bad.com"], [])
    assert [(f.level, f.certain) for f in found] == [("clean", False), ("danger", True)]
    assert "key" not in str(asked[0].url) and asked[0].headers["x-goog-api-key"] == "k"
    await links.check(["https://a.com"], [])
    assert len(asked) == 2  # remembered
    status[0] = 500
    assert [f.level for f in await links.check(["https://new.com"], [])] == [
        "unchecked"
    ]
    assert len(await links.check([f"https://bad{i}.com" for i in range(25)], [])) == 21
    status[0], listed.return_value = 200, Finding(SUSPICIOUS, "listed")
    assert [f.level for f in await links.check(["https://a.com"], [])] == [
        "suspicious",
        "clean",
    ]


@pytest.mark.asyncio
async def test_the_free_scam_list(monkeypatch):
    import httpx

    from src.modules.telegram.safety import scam_list as L
    from src.shared import abuse

    filler = "".join(f"http://f{i}.example/x\n" for i in range(1000))
    body = {
        "links": filler
        + "http://www.shop.com/login?id=1\nhttp://telegra.ph/bad-1\nhttp://root.evil\n",
        "domains": filler.replace("http://", "").replace("/x", "")
        + "scam.site\ntelegra.ph\n",
    }
    status, asked = [500], []

    def answer(request):
        asked.append(str(request.url))
        kind = "links" if "links" in asked[-1] else "domains"
        return httpx.Response(
            status[0],
            text=(
                f"phishing-{kind}-ACTIVE1.txt\n"
                if "manifest" in asked[-1]
                else body[kind]
            ),
        )

    real = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: real(transport=httpx.MockTransport(answer), **kw),
    )
    store = {}
    redis = SimpleNamespace(
        get=store.get,
        exists=lambda k: k in store,
        set=lambda k, v, ex: store.update({k: v}),
    )
    monkeypatch.setattr(abuse, "_redis", lambda: redis)
    for name in ("_loaded", "_tried"):
        monkeypatch.setattr(L, name, None)
    for name in ("_links", "_sites"):
        monkeypatch.setattr(L, name, getattr(L, name))
    level = lambda url: L.check([url])  # noqa: E731
    assert (await level("https://scam.site")).level == "unchecked" and len(asked) == 1
    assert (await level("https://scam.site")).level == "unchecked" and len(
        asked
    ) == 1  # no retry storm
    status[0], L._tried = 200, None
    exact = await level("https://shop.com/login/?id=1#top")
    assert (exact.level, exact.certain) == ("danger", True)
    assert (
        await level("https://shop.com/")
    ).level == "clean"  # one bad page isn't the whole site
    assert (
        (await level("https://WWW.Scam.site/any")).level
        == (await level("https://root.evil/")).level
        == "suspicious"
    )
    assert (
        (await level("https://notscam.site")).level
        == (await level("https://telegra.ph/fine")).level
        == "clean"
    )
    assert (
        await L.check(["https://ok.com", "https://telegra.ph/bad-1"])
    ).level == "danger"
    assert len(asked) == 5 and L.available()
    # A restart, or another worker: the shared copy, no download.
    L._loaded = L._tried = None
    L._links = L._sites = L.array("Q")
    assert (await level("https://scam.site")).level == "suspicious" and len(asked) == 5
    store.clear()
    # The download breaks: the copy stays in use, but not after three days.
    body["links"] = body["domains"] = "sorry"
    L._loaded, L._tried = L._loaded - L._FRESH - 1, None
    assert (await level("https://scam.site")).level == "suspicious"
    L._loaded -= L._KEEP
    assert (await level("https://scam.site")).level == "unchecked"


@pytest.mark.parametrize(
    "url, sign",
    [
        ("https://ababank-login.com/x", "ababank"),
        ("https://telegram.org.verify.top", "telegram"),
        ("https://te1egram-gift.com", "telegram"),
        ("https://telegrarn.org", "telegram"),
        ("https://telegrem.org", "telegram"),
        ("https://telegrarm.org", "telegram"),
        ("https://my-telegrma.net", "telegram"),
        ("https://facebok.com", "facebook"),
        ("https://acledabank.com.kh.win/", "acleda"),
        ("https://faceb00k.com", "facebook"),
        ("https://google.com@evil.net/", "hides"),
        ("http://93.184.216.34/pay", "number address"),
        ("https://ex\u0430mple.com", "look-alike"),
        ("https://files.example.com/Bank.APK?x=1", "downloads"),
    ],
)
def test_signs_of_a_new_scam(url, sign):
    from src.modules.telegram.safety.link_signs import signs

    found = signs(url)
    assert found.level == "suspicious" and sign in found.reason


@pytest.mark.parametrize(
    "url",
    [
        "https://www.ababank.com/en/",
        "https://www.acledabank.com.kh/kh/",
        "https://web.telegram.org/k/",
        "https://t.me/aicser_bot",
        "https://vt.tiktok.com/ZSGocdUk1",
        "https://m.facebook.com/x",
        "https://bakong.nbc.gov.kh",
        "https://aicser.com",
        "https://example.com/a.pdf",
        "https://login.microsoftonline.com/",
        "https://finance.yahoo.com",
        "https://telegra.ph/x",
        "https://www.ingbank.pl",
        "https://teleg.org",
        "https://xn--p1ai.xn--p1ai/",
        "https://shop123.com/facebook",
    ],
)
def test_good_sites_have_no_signs(url):
    from src.modules.telegram.safety.link_signs import signs

    assert signs(url) is None


@pytest.mark.asyncio
async def test_short_links_are_followed_without_opening_the_site(monkeypatch):
    import httpx

    from src.modules.telegram.safety import links, scam_list
    from src.modules.telegram.safety.verdict import CLEAN, Finding

    go = {
        "/a": "https://tinyurl.com/b",
        "/b": "https://blocked.com/x",
        "/own": "http://127.0.0.1/admin",
        "/loop": "https://bit.ly/loop",
    }
    asked = []

    def answer(request):
        asked.append(request.url.host)
        to = go.get(request.url.path)
        return (
            httpx.Response(301, headers={"location": to}) if to else httpx.Response(404)
        )

    real, seen = httpx.AsyncClient, AsyncMock(return_value=Finding(CLEAN))
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: real(transport=httpx.MockTransport(answer), **kw),
    )
    monkeypatch.setattr(scam_list, "check", seen)
    monkeypatch.delenv("AISER_WEB_RISK_KEY", raising=False)
    levels = lambda found: [f.level for f in found]  # noqa: E731
    assert levels(await links.check(["https://bit.ly/a"], ["blocked.com"])) == [
        "danger",
        "clean",
    ]
    assert "https://blocked.com/x" in seen.await_args.args[0]
    assert levels(await links.check(["http://user@bit.ly:99/own"], [])) == [
        "suspicious",
        "suspicious",
        "clean",
    ]
    assert (
        levels(await links.check(["https://bit.ly/loop"], []))
        == levels(await links.check(["https://bit.ly/gone"], []))
        == ["unchecked", "clean"]
    )
    assert set(asked) == {"bit.ly", "tinyurl.com"}  # never the site itself
    assert levels(
        await links.check(["https://telegram-fans.com"], [], ["telegram-fans.com"])
    ) == ["clean"]


def _reasons():
    """Every reason the code can give, read from the code."""
    import ast
    import inspect

    from src.modules.telegram.safety import (
        apk,
        files,
        link_signs,
        links,
        qr,
        scam_list,
        spam,
    )

    def text(node):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return [node.value]
        if isinstance(node, ast.JoinedStr):
            return [
                "".join(
                    v.value if isinstance(v, ast.Constant) else "7" for v in node.values
                )
            ]
        return (
            text(node.body) + text(node.orelse) if isinstance(node, ast.IfExp) else []
        )

    found = list(links._THREATS.values()) + [
        "the scanner is busy",
        "Telegram didn't hand over the file",
        "the file is over 20 MB, too large for a Telegram bot",
    ]
    for module in (files, link_signs, links, qr, scam_list):
        for node in ast.walk(ast.parse(inspect.getsource(module))):
            if (
                isinstance(node, ast.Call)
                and getattr(node.func, "id", "") == "Finding"
                and len(node.args) > 1
            ):
                found += text(node.args[1])
    found = [r for r in found if not r.startswith("the app asks to")] + [
        "the app asks to " + ", ".join(dict.fromkeys(apk.RISKY.values()))
    ]
    for node in ast.walk(ast.parse(inspect.getsource(spam.check))):
        if isinstance(node, (ast.Assign, ast.Return)):
            found += [f"looks like spam: {t}" for t in text(node.value)]
    return found


def test_every_reason_is_in_khmer_and_back():
    from src.modules.telegram.safety import words

    assert len(_reasons()) > 40
    for reason in _reasons():
        km = words.reasons(reason, "km")
        assert km != reason and re.search("[ក-៿]", km), reason
        assert words.reasons(km, "en") == reason
    assert all(words.to(en, "km") != en for en, _ in words._LINES if en != "✅ {mode}")


def test_a_message_switches_language_both_ways():
    from telegram import InlineKeyboardButton, InlineKeyboardMarkup

    from src.modules.telegram.safety import scan, words

    for en in (
        "⚠️ Be careful with “My sent from. file.\u2060pdf” from Dara from. សុខ.\nWhy: RAR file; many things\n\nAn admin can decide:",
        "🛑 I deleted a link from Dara.\nWhy: virus found: X.Y-1\n\nIf you already opened it, tell your admin.",
        "🛡 Safety scan in a group\n\nDara sent a link.\nWhy: known virus site\nI deleted it.",
        scan.NOTICE.format(
            what="Dangerous ones are deleted.",
            links="Links are compared with a public scam list on Aicser's own server.",
        ),
    ):
        km = words.to(en, "km")
        assert km != en and words.to(km, "km") == km and words.to(km, "en") == en
        assert not re.search("Why|careful|decide|deleted|Links|Files", km)
    buttons = words.markup_in(
        InlineKeyboardMarkup(
            [[InlineKeyboardButton("🗑 Delete", callback_data="ss:d:1")]]
        ),
        "km",
    )
    assert [b.text for r in buttons.inline_keyboard for b in r] == [
        "🗑 លុប",
        "🌐 English",
    ] and words.language_of(buttons, "en") == "km"
    back = words.markup_in(buttons, "en")
    assert [b.text for r in back.inline_keyboard for b in r] == ["🗑 Delete", "🌐 ខ្មែរ"]


@pytest.mark.asyncio
async def test_anyone_can_switch_the_language():
    from src.modules.telegram.safety import scan, words

    query = SimpleNamespace(
        data="ss:en:0",
        answer=AsyncMock(),
        edit_message_text=AsyncMock(),
        message=SimpleNamespace(
            text="អនុញ្ញាតដោយ Sok។", reply_markup=words.markup_in(None, "km")
        ),
    )
    await scan.on_button(
        SimpleNamespace(callback_query=query, effective_chat=None),
        SimpleNamespace(bot=None),
    )
    assert query.edit_message_text.await_args.args[0] == "Allowed by Sok."


def test_spam_is_counted(monkeypatch):
    from src.modules.telegram.safety import spam
    from src.shared import abuse

    monkeypatch.setattr(abuse, "_redis", lambda: None)
    abuse._local.clear()
    ask = lambda group="g", text="", urls=(), who="7", ok=(): spam.check(
        "o", group, who, text, list(urls), ok
    )  # noqa: E731
    long = "Earn money fast, write to me now"
    assert [ask(text=long) for _ in range(2)] == [None, None] and ask(
        text=long.upper()
    ) == "the same message again and again"
    assert (
        ask(text=long, who="8") is None
        and [ask(text="ok") for _ in range(5)] == [None] * 5
    )
    many = [f"https://s{i}.com" for i in range(6)]
    assert (
        "6 links" in ask(urls=many, who="9")
        and ask(urls=many, who="10", ok=[f"s{i}.com" for i in range(6)]) is None
    )
    assert [ask(f"g{i}", urls=["https://one.com"], who="11") for i in range(4)] == [
        None
    ] * 3 + ["the same link in many groups"]
    assert [ask("g0", urls=["https://two.com"], who=str(i)) for i in range(6)] == [
        None
    ] * 6  # one group, several people


# ── The bot, on a real database ────────────────────────────────────────────────────────────


@pytest.fixture
async def world(monkeypatch):
    import sqlalchemy as sa

    from src.db.session import async_engine, async_session
    from src.modules.telegram import auth
    from src.modules.telegram.safety import files, links, scam_list, scan as S, words
    from src.modules.telegram.safety.verdict import CLEAN, Finding
    from src.shared import abuse, deliver

    await async_engine.dispose()
    monkeypatch.setattr(abuse, "_redis", lambda: None)
    abuse._local.clear()
    links._seen.clear()
    w = SimpleNamespace(
        S=S,
        org=str(uuid.uuid4()),
        other=str(uuid.uuid4()),
        group=uuid.uuid4(),
        chat="-100" + str(uuid.uuid4().int % 10**10),
        alerts=[],
        virus=AsyncMock(return_value=Finding(CLEAN)),
    )
    data = AsyncMock(return_value=bytearray(b"%PDF-1.7"))
    w.data, w.bot = data, SimpleNamespace(
        get_file=AsyncMock(return_value=SimpleNamespace(download_as_bytearray=data)),
        delete_message=AsyncMock(),
        send_message=AsyncMock(),
        set_message_reaction=AsyncMock(),
        get_chat_member=AsyncMock(return_value=SimpleNamespace(status="member")),
    )

    async def alert(chat, said, *a, **k):
        w.alerts.append(words.to(said, "en"))
        return 1

    monkeypatch.setattr(files, "virus", w.virus)
    monkeypatch.setattr(scam_list, "check", AsyncMock(return_value=Finding(CLEAN)))
    monkeypatch.setattr(
        auth,
        "get_org_admins",
        AsyncMock(return_value=[SimpleNamespace(telegram_chat_id="1")]),
    )
    monkeypatch.setattr(deliver, "telegram_to_chat", alert)
    async with async_session() as db:
        for o in (w.org, w.other):
            await db.execute(
                sa.text(
                    "INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), 'Shop', :o)"
                ),
                {"o": o},
            )
        await db.execute(
            sa.text(
                "INSERT INTO telegram_groups (id, organization_id, chat_id, kind, title, linked_by, recap, scan) VALUES "
                "(:g, CAST(:o AS uuid), :c, 'supergroup', 'Sales KH', :g, true, 'delete')"
            ),
            {"g": w.group, "o": w.org, "c": w.chat},
        )
        await db.commit()

    def job(mid=5, **extra):
        return SimpleNamespace(
            **{
                "org": w.org,
                "group": str(w.group),
                "chat": w.chat,
                "message": mid,
                "thread": None,
                "sender": "Dara",
                "file": {"id": "f", "name": "list.pdf", "size": 9, "kind": "document"},
                "urls": [],
                "spam": None,
                **extra,
            }
        )

    async def scans():
        return {
            r["message_id"]: r
            for r in await S._rows(
                "SELECT * FROM telegram_scans WHERE organization_id = CAST(:o AS uuid)",
                o=w.org,
            )
        }

    async def mode(value):
        await S._run(
            "UPDATE telegram_groups SET scan = :s WHERE id = :g", s=value, g=w.group
        )

    w.job, w.scans, w.mode, w.said = (
        job,
        scans,
        mode,
        lambda: words.to(w.bot.send_message.await_args.args[1], "en"),
    )
    yield w
    async with async_session() as db:
        for t in ("telegram_scans", "telegram_safety", "telegram_groups"):
            await db.execute(
                sa.text(
                    f"DELETE FROM {t} WHERE organization_id = ANY(CAST(:o AS uuid[]))"
                ),
                {"o": [w.org, w.other]},
            )
        await db.execute(
            sa.text("DELETE FROM organizations WHERE id = ANY(CAST(:o AS uuid[]))"),
            {"o": [w.org, w.other]},
        )
        await db.commit()
    await async_engine.dispose()


def _file(name, size=9, kind="document"):
    return {"id": "f", "name": name, "size": size, "kind": kind}


@needs_db
@pytest.mark.asyncio
async def test_clean_gets_a_reaction_and_no_words(world):
    w = world
    assert await w.S.handle(w.bot, w.job()) == "clean"
    assert w.bot.set_message_reaction.await_args.args == (w.chat, 5, "👌")
    assert (
        not w.bot.send_message.await_count
        and not w.bot.delete_message.await_count
        and not w.alerts
    )


@needs_db
@pytest.mark.asyncio
async def test_a_virus_is_deleted_everywhere_and_admins_are_told(world):
    from src.modules.telegram.safety.verdict import DANGER, Finding

    w = world
    w.virus.return_value = Finding(DANGER, "virus found: Eicar", certain=True)
    await w.S._run(
        "INSERT INTO telegram_group_messages (organization_id, group_id, message_id, sender_id, body, sent_at) "
        "VALUES (CAST(:o AS uuid), :g, 5, '7', 'x', now())",
        o=w.org,
        g=w.group,
    )
    assert await w.S.handle(w.bot, w.job()) == "deleted"
    assert (
        w.bot.delete_message.await_args.args == (w.chat, 5)
        and not w.bot.set_message_reaction.await_count
    )
    assert (
        "I deleted" in w.said()
        and "virus found: Eicar" in w.said()
        and "Dara" in w.alerts[0]
    )
    assert not await w.S._rows(
        "SELECT 1 FROM telegram_group_messages WHERE group_id = :g", g=w.group
    )
    # No right to delete: it says so and asks for help, never that it is gone.
    w.bot.delete_message.side_effect = RuntimeError("not enough rights")
    assert (
        await w.S.handle(w.bot, w.job(6)) == "warned"
        and "couldn't delete" in w.said()
        and "still there" in w.alerts[1]
    )
    # Warn mode never deletes by itself.
    w.bot.delete_message.reset_mock(side_effect=True)
    await w.mode("warn")
    assert (
        await w.S.handle(w.bot, w.job(7)) == "warned"
        and not w.bot.delete_message.await_count
        and "don't open" in w.said()
    )
    await w.mode("off")
    assert await w.S.handle(w.bot, w.job(8)) == "off"
    assert {m: r["result"] for m, r in (await w.scans()).items()} == {
        5: "deleted",
        6: "warned",
        7: "warned",
    }


@needs_db
@pytest.mark.asyncio
async def test_what_couldnt_be_checked_never_looks_fine(world):
    from src.modules.telegram.safety.verdict import UNCHECKED, Finding

    w = world
    assert (
        await w.S.handle(w.bot, w.job(file=_file("big.pdf", 30_000_000))) == "unchecked"
        and "20 MB" in w.said()
    )
    w.virus.return_value = Finding(UNCHECKED, "the virus scanner didn't answer")
    assert (
        await w.S.handle(w.bot, w.job(6)) == "unchecked"
        and w.bot.send_message.await_count == 1
    )  # said once an hour
    assert (
        not w.bot.set_message_reaction.await_count
        and not w.bot.delete_message.await_count
    )
    assert (
        await w.S.handle(w.bot, w.job(7, file=_file("big.apk", 30_000_000)))
        == "deleted"
    )  # an app, whatever its size
    assert (
        await w.S.handle(w.bot, w.job(8, file=_file("big.rar", 30_000_000))) == "warned"
    )


@needs_db
@pytest.mark.asyncio
async def test_apps_follow_the_organizations_choice(world):
    w = world
    w.data.return_value = bytearray(_apk(permissions=["android.permission.READ_SMS"]))
    assert await w.S.handle(w.bot, w.job(file=_file("a.apk"))) == "deleted"
    await w.S.save_settings(w.org, {"allow_apk": True, "private_scan": True})
    assert (
        await w.S.handle(w.bot, w.job(6, file=_file("a.apk"))) == "warned"
        and "bank codes" in w.said()
    )
    await w.S.save_settings(w.org, {"allow_apk": False})
    assert (
        await w.S.handle(w.bot, w.job(7, group=None, chat="77", file=_file("a.apk")))
        == "warned"
    )  # private: never for being an app


def _tap(w, action, scan_id, chat=None):
    query = SimpleNamespace(
        data=f"ss:{action}:{scan_id.hex}",
        answer=AsyncMock(),
        edit_message_text=AsyncMock(),
        from_user=SimpleNamespace(id=9, full_name="Sok"),
    )
    return SimpleNamespace(
        callback_query=query, effective_chat=SimpleNamespace(id=chat or w.chat)
    ), SimpleNamespace(bot=w.bot)


@needs_db
@pytest.mark.asyncio
async def test_only_the_groups_admins_decide_and_allow_never_covers_a_virus(world):
    from src.modules.telegram.safety.verdict import DANGER, Finding

    w = world
    w.data.return_value = bytearray(RAR)
    assert (
        await w.S.handle(w.bot, w.job(file=_file("a.rar"))) == "warned"
        and not w.bot.delete_message.await_count
    )
    scan_id = (await w.scans())[5]["id"]
    await w.S.on_button(*_tap(w, "a", scan_id))
    assert (await w.scans())[5]["result"] == "warned"  # a member
    w.bot.get_chat_member.return_value = SimpleNamespace(status="administrator")
    await w.S.on_button(*_tap(w, "a", scan_id, chat="-100999"))
    assert (await w.scans())[5]["result"] == "warned"  # an admin of another group
    await w.S.on_button(*_tap(w, "a", scan_id))
    assert (await w.scans())[5]["result"] == "allowed"
    assert (
        await w.S.handle(w.bot, w.job(6, file=_file("a.rar"))) == "clean"
    )  # the same file, in this group
    assert (
        await w.S.handle(w.bot, w.job(6, chat="-100888", file=_file("a.rar")))
        == "warned"
    )
    w.virus.return_value = Finding(DANGER, "virus found: X", certain=True)
    assert await w.S.handle(w.bot, w.job(7, file=_file("a.rar"))) == "deleted"
    w.virus.reset_mock()
    w.data.return_value = bytearray(b"%PDF")
    assert (
        await w.S.handle(w.bot, w.job(8, spam="many links in a minute", file=None))
        == "warned"
    )
    update, context = _tap(w, "d", (await w.scans())[8]["id"])
    await w.S.on_button(update, context)
    assert (await w.scans())[8][
        "result"
    ] == "deleted" and "Deleted by Sok" in update.callback_query.edit_message_text.await_args.args[
        0
    ]


@needs_db
@pytest.mark.asyncio
async def test_settings_and_results_stay_in_their_organization(world):
    w = world
    saved = await w.S.save_settings(
        w.org, {"blocked_sites": ["https://www.Bad.com/x", "bad.com", " "]}
    )
    assert (
        saved["blocked_sites"] == ["bad.com"]
        and (await w.S.settings_of(w.other))["blocked_sites"] == []
    )
    for wrong in ({"allowed_sites": ["bad.com"]}, {"allowed_sites": ["hello there"]}):
        with pytest.raises(ValueError):
            await w.S.save_settings(w.org, wrong)
    assert (
        await w.S.handle(
            w.bot, w.job(file=None, urls=["https://x.bad.com/secret?token=1"])
        )
        == "deleted"
    )
    mine = await w.S.results(w.org)
    assert (
        mine["counts"] == {"deleted": 1}
        and mine["recent"][0]["what"] == "x.bad.com"
        and "secret" not in json.dumps(mine)
    )
    assert (await w.S.results(w.other)) == {"counts": {}, "recent": []}
    await w.S._run(
        "UPDATE telegram_scans SET created_at = now() - interval '31 days' WHERE chat_id = :c",
        c=w.chat,
    )
    assert await w.S.purge() >= 1 and (await w.S.results(w.org))["counts"] == {}


@needs_db
@pytest.mark.asyncio
async def test_the_webhook_only_queues_and_keeps_links_unreadable(world, monkeypatch):
    from telegram import Document

    from src.modules.data.utils.credentials import decrypt_text
    from src.shared import integration_access
    from src.shared.jobs import client

    w, jobs = world, []

    async def enqueue(name, **kw):
        jobs.append((name, kw))
        return "id"

    monkeypatch.setattr(client, "enqueue_job", enqueue)
    monkeypatch.setattr(integration_access, "allowed", AsyncMock(return_value=True))
    chat = SimpleNamespace(id=w.chat, type="supergroup")
    send = lambda m: w.S.on_message(
        SimpleNamespace(
            effective_message=m,
            effective_chat=chat,
            callback_query=None,
            edited_message=None,
        ),  # noqa: E731
        SimpleNamespace(bot=w.bot),
    )
    await send(_message("just an ordinary message to the team"))
    assert not jobs
    await send(
        _message("see https://a.com/x", [{"type": "url", "offset": 4, "length": 15}])
    )
    await send(
        _message(document=Document("fid", "uid", file_name="a.rar", file_size=5))
    )
    assert [n for n, _ in jobs] == ["scan_telegram_message"] * 2 and "a.com" not in str(
        jobs
    )
    assert json.loads(decrypt_text(jobs[0][1]["payload"]))["urls"] == [
        "https://a.com/x"
    ]
    assert json.loads(decrypt_text(jobs[1][1]["payload"]))["file"]["name"] == "a.rar"
    await w.mode("off")
    await send(
        _message("see https://a.com/x", [{"type": "url", "offset": 4, "length": 15}])
    )
    assert len(jobs) == 2


@pytest.mark.asyncio
async def test_never_on_without_the_scanner_the_right_and_the_notice(monkeypatch):
    from src.modules.telegram.groups import GroupError
    from src.modules.telegram.safety import scan, words
    from src.modules.telegram.safety.scan import turn_on

    monkeypatch.setattr(scan, "settings_of", AsyncMock(return_value={"language": "km"}))

    def bot(status="administrator", can=True):
        return SimpleNamespace(
            id=1,
            get_chat_member=AsyncMock(
                return_value=SimpleNamespace(status=status, can_delete_messages=can)
            ),
            get_me=AsyncMock(
                return_value=SimpleNamespace(can_read_all_group_messages=False)
            ),
            send_message=AsyncMock(),
        )

    group = SimpleNamespace(
        organization_id=uuid.uuid4(), kind="supergroup", chat_id="-1"
    )
    monkeypatch.delenv("AISER_CLAMAV_HOST", raising=False)
    with pytest.raises(GroupError):
        await turn_on(bot(), group, "delete")
    monkeypatch.setenv("AISER_CLAMAV_HOST", "clamav")
    for b, mode in ((bot("member"), "warn"), (bot(can=False), "delete")):
        with pytest.raises(GroupError):
            await turn_on(b, group, mode)
        assert not b.send_message.await_count
    ok = bot(can=False)
    await turn_on(ok, group, "warn")
    assert "Safety scan is now on" in words.to(ok.send_message.await_args.args[1], "en")


@pytest.mark.skipif(
    not os.getenv("AISER_CLAMAV_TEST"),
    reason="needs a running ClamAV (AISER_CLAMAV_TEST=host:port)",
)
@pytest.mark.asyncio
async def test_a_real_clamav(monkeypatch):
    from src.modules.telegram.safety import files

    monkeypatch.setenv("AISER_CLAMAV_HOST", os.environ["AISER_CLAMAV_TEST"])
    app = _zip(
        AndroidManifest__xml=_manifest("com.example", []), **{"assets/x__txt": EICAR}
    )
    for name, data in (("a.txt", EICAR), ("a.zip", _zip(a__txt=EICAR)), ("a.apk", app)):
        assert any(
            f.certain and f.level == "danger"
            for f in await files.check(name, data, allow_apk=True)
        ), name
    assert [f.level for f in await files.check("a.txt", b"hello", allow_apk=True)] == [
        "clean"
    ]
    assert (
        await files.virus(os.urandom(20_000_000))
    ).level == "clean"  # Telegram's largest file fits


# ── The bot added to a person's own account ────────────────────────────────────────────────


@pytest.fixture
def mine(monkeypatch):
    from src.modules.data.utils import credentials
    from src.modules.telegram.safety import files, private, scam_list, scan
    from src.modules.telegram.safety.verdict import CLEAN, Finding
    from src.shared import abuse
    from src.shared.jobs import client

    monkeypatch.setattr(abuse, "_redis", lambda: None)
    abuse._local.clear()
    private._owners.clear()
    m = SimpleNamespace(
        jobs=[],
        org="o",
        connection=SimpleNamespace(
            id="c", user=SimpleNamespace(id=1), user_chat_id=11, is_enabled=True
        ),
    )

    async def enqueue(name, payload):
        m.jobs.append(SimpleNamespace(**json.loads(payload)))
        return "1"

    async def organization(owner):
        return m.org

    monkeypatch.setattr(client, "enqueue_job", enqueue)
    monkeypatch.setattr(credentials, "encrypt_text", lambda t: t)
    monkeypatch.setattr(private, "_organization", organization)
    monkeypatch.setattr(
        scan,
        "settings_of",
        AsyncMock(
            return_value={
                "allowed_sites": [],
                "blocked_sites": ["bad.com"],
                "language": "km",
            }
        ),
    )
    monkeypatch.setattr(
        scan,
        "_record",
        AsyncMock(side_effect=AssertionError("private results are never saved")),
    )
    monkeypatch.setattr(scam_list, "check", AsyncMock(return_value=Finding(CLEAN)))
    monkeypatch.setattr(files, "virus", AsyncMock(return_value=Finding(CLEAN)))
    monkeypatch.delenv("AISER_WEB_RISK_KEY", raising=False)
    m.mode = "off"

    async def remember(owner, connection):
        return m.mode

    async def rows(sql, **params):
        return (
            [{"connection_id": "c", "auto_delete": m.mode}] if params["o"] == 1 else []
        )

    async def run(sql, **params):
        assert params["o"] == 1
        m.mode = params["m"]

    monkeypatch.setattr(private, "_remember", remember)
    monkeypatch.setattr(scan, "_rows", rows)
    monkeypatch.setattr(scan, "_run", run)
    m.connection.rights = SimpleNamespace(can_delete_all_messages=True)
    m.bot = SimpleNamespace(
        delete_business_messages=AsyncMock(return_value=True),
        get_business_connection=AsyncMock(return_value=m.connection),
        send_message=AsyncMock(),
    )
    return m


def _private(text, sender=7, mid=5):
    from datetime import datetime, timezone

    from telegram import Chat, Message, MessageEntity, Update, User

    entities = [MessageEntity("url", 0, len(text))] if text.startswith("http") else []
    return Update(
        mid,
        business_message=Message(
            mid,
            datetime.now(timezone.utc),
            Chat(7, "private"),
            from_user=User(sender, "Dara", False),
            text=text,
            entities=entities,
            business_connection_id="c",
        ),
    )


@pytest.mark.asyncio
async def test_a_persons_own_chats_are_watched_and_never_answered(mine):
    from telegram.ext import ApplicationHandlerStop

    from src.modules.telegram.safety import private, words

    async def got(update):
        with pytest.raises(ApplicationHandlerStop):
            await private.on_update(update, SimpleNamespace(bot=mine.bot))

    await got(_private("hello"))
    await got(_private("https://bad.com/x", sender=1))  # their own message
    assert not mine.jobs
    await got(_private("https://bad.com/x"))
    await got(_private("https://good.com/x"))
    assert await private.handle(mine.bot, mine.jobs[0]) == "warned"
    chat, said = mine.bot.send_message.await_args.args
    assert (
        chat == 11
        and "Dangerous" in words.to(said, "en")
        and "private chat with Dara" in words.to(said, "en")
    )
    assert (
        "business_connection_id" not in mine.bot.send_message.await_args.kwargs
    )  # to the person, never into their chat
    assert (
        await private.handle(mine.bot, mine.jobs[1]) == "clean"
        and mine.bot.send_message.await_count == 1
    )
    for _ in range(3):
        await got(_private("Earn money fast, write to me now"))
    assert len(mine.jobs) == 3 and mine.jobs[2].spam
    mine.connection.is_enabled = False
    assert await private.handle(mine.bot, mine.jobs[0]) == "off"
    # Not connected to Aicser, or a failure: still stopped, nothing checked.
    mine.org = None
    await got(_private("https://bad.com/x"))
    mine.bot.get_business_connection.side_effect = RuntimeError
    private._owners.clear()
    await got(_private("https://bad.com/x"))
    assert len(mine.jobs) == 3


@pytest.mark.asyncio
async def test_other_updates_pass_and_adding_the_bot_is_confirmed(mine):
    from telegram import Update
    from telegram.ext import ApplicationHandlerStop

    from src.modules.telegram.safety import private, words

    await private.on_update(
        Update(1, message=_message("hi")), SimpleNamespace(bot=mine.bot)
    )  # not stopped
    added = SimpleNamespace(
        business_message=None,
        edited_business_message=None,
        deleted_business_messages=None,
        business_connection=mine.connection,
    )
    for org, says in (("o", "never reply"), (None, "Connect your Aicser account")):
        mine.org = org
        from src.shared import abuse

        abuse._local.clear()
        with pytest.raises(ApplicationHandlerStop):
            await private.on_update(added, SimpleNamespace(bot=mine.bot))
        said = mine.bot.send_message.await_args.args[1]
        # English unless somebody chose Khmer (language.py): the person's Aicser choice or their Telegram app.
        assert says in said
        assert words.to(said, "en") == said


def test_the_guard_runs_before_anything_that_answers():
    import inspect

    from src.modules.telegram import bot

    source = inspect.getsource(bot._setup_main_bot)
    assert (
        "TypeHandler(Update, private.on_update), group=-2)" in source
        and "scan.on_message), group=-1)" in source
    )


@pytest.mark.asyncio
async def test_private_messages_are_deleted_only_when_the_person_says_so(
    mine, monkeypatch
):
    from src.modules.telegram.safety import private, scan, words

    monkeypatch.setattr(scan, "_allowed_before", AsyncMock(return_value=False))
    gone = mine.bot.delete_business_messages
    mine.bot.get_file = AsyncMock(
        return_value=SimpleNamespace(
            download_as_bytearray=AsyncMock(return_value=bytearray(_apk()))
        )
    )

    def job(**extra):
        return SimpleNamespace(
            **{
                "connection": "c",
                "owner": 1,
                "org": "o",
                "group": None,
                "chat": "7",
                "message": 5,
                "sender": "Dara",
                "file": None,
                "urls": ["https://bad.com/x"],
                "spam": None,
                **extra,
            }
        )

    def said():
        return words.to(mine.bot.send_message.await_args.args[1], "en")

    def labels(markup):
        return [b.callback_data for row in markup.inline_keyboard for b in row]

    app = {"urls": [], "file": _file("a.apk")}
    assert await private.handle(mine.bot, job()) == "warned" and not gone.await_count
    warning = mine.bot.send_message.await_args.kwargs["reply_markup"]
    assert labels(warning) == ["sp:d:5", "sp:s", "ss:en:0"]

    async def tap(data, who=1, markup=warning):
        query = SimpleNamespace(
            data=data,
            from_user=SimpleNamespace(id=who),
            answer=AsyncMock(),
            edit_message_text=AsyncMock(),
            message=SimpleNamespace(
                text="x", reply_markup=markup, chat=SimpleNamespace(id=who)
            ),
        )
        await private.on_button(
            SimpleNamespace(callback_query=query), SimpleNamespace(bot=mine.bot)
        )
        return query

    assert (
        not (await tap("sp:d:5", who=2)).edit_message_text.await_count
        and not gone.await_count
    )  # someone else
    query = await tap("sp:d:5")
    assert gone.await_args.args == ("c", [5]) and "sp:d:5" not in labels(
        query.edit_message_text.await_args.kwargs["reply_markup"]
    )
    # No permission: it says how to give it, and never that it is gone.
    gone.side_effect = RuntimeError
    query = await tap("sp:d:5")
    assert "didn't let me" in words.to(query.answer.await_args.args[0], "en")
    mine.connection.rights.can_delete_all_messages = False
    query = await tap("sp:d:5")
    assert (
        "Chat Automation" in query.answer.await_args.args[0]
        and not query.edit_message_text.await_count
    )
    mine.connection.rights.can_delete_all_messages = False
    await tap("sp:m:danger")
    assert mine.mode == "off"
    mine.connection.rights.can_delete_all_messages, gone.side_effect = True, None
    await tap("sp:s")
    assert "Now: Ask me first" in said()
    query = await tap("sp:m:danger")
    assert mine.mode == "danger" and "Now: Delete dangerous messages" in words.to(
        query.edit_message_text.await_args.args[0], "en"
    )
    gone.reset_mock()
    assert (
        await private.handle(mine.bot, job()) == "deleted"
        and "I deleted a link" in said()
        and gone.await_count == 1
    )
    assert (
        await private.handle(mine.bot, job(**app)) == "warned" and gone.await_count == 1
    )  # an app is only a warning here
    await tap("sp:m:apps")
    assert (
        await private.handle(mine.bot, job(**app)) == "deleted"
        and gone.await_count == 2
    )
    gone.return_value = False
    assert (
        await private.handle(mine.bot, job()) == "warned"
        and "don't open" in said()
        and "didn't let me delete it" in said()
    )


@needs_db
@pytest.mark.asyncio
async def test_the_auto_delete_choice_is_kept(world):
    from src.modules.telegram.safety import private

    owner = uuid.uuid4().int % 10**12
    try:
        assert await private._remember(owner, "one") == "off"
        await world.S._run(
            "UPDATE telegram_private_scan SET auto_delete = 'apps' WHERE owner_id = :o",
            o=owner,
        )
        assert await private._remember(owner, "two") == "apps"
    finally:
        await world.S._run(
            "DELETE FROM telegram_private_scan WHERE owner_id = :o", o=owner
        )


def _qr(text, change=lambda im: im):
    cv2 = pytest.importorskip("cv2")
    import numpy as np

    code = cv2.resize(
        cv2.QRCodeEncoder.create().encode(text),
        None,
        fx=8,
        fy=8,
        interpolation=cv2.INTER_NEAREST,
    )
    page = np.full((700, 900), 200, np.uint8)
    page[100 : 100 + code.shape[0], 150 : 150 + code.shape[1]] = code
    return cv2.imencode(".jpg", change(page), [cv2.IMWRITE_JPEG_QUALITY, 70])[
        1
    ].tobytes()


def test_qr_codes_are_read_from_photos():
    cv2 = pytest.importorskip("cv2")
    import numpy as np

    from src.modules.telegram.safety import qr

    link = "https://ababank-login.example/pay?id=1"
    turn = cv2.getRotationMatrix2D((450, 350), 12, 1)
    for change in (
        lambda im: im,
        lambda im: cv2.GaussianBlur(im, (5, 5), 0),
        lambda im: cv2.warpAffine(im, turn, (900, 700), borderValue=200),
        lambda im: cv2.resize(im, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA),
        lambda im: 255 - im,
    ):
        assert qr.read(_qr(link, change)) == [link]
    assert (
        qr.read(cv2.imencode(".png", np.full((300, 300), 90, np.uint8))[1].tobytes())
        == []
        == qr.read(b"not a picture")
    )


def test_two_codes_in_one_picture_are_both_read():
    cv2 = pytest.importorskip("cv2")
    import numpy as np

    from src.modules.telegram.safety import qr

    one, two = (
        cv2.imdecode(np.frombuffer(_qr(t), np.uint8), 0)
        for t in ("https://good.com/menu-one", "https://bad.com/page-two")
    )
    both = cv2.imencode(".jpg", np.hstack([one, two]))[1].tobytes()
    assert sorted(qr.read(both)) == [
        "https://bad.com/page-two",
        "https://good.com/menu-one",
    ]


def test_what_a_qr_code_means():
    from src.modules.telegram.safety.qr import meaning

    assert meaning(["https://a.com/x", "evil.top/pay"]) == (
        ["https://a.com/x", "http://evil.top/pay"],
        [],
    )
    assert meaning(
        [
            "00020101021229180014aba@wing5204599953038405802KH6304ABCD",
            "WIFI:S:home;;",
            "hello",
            "3.50",
        ]
    ) == ([], [])
    assert [f.level for f in meaning(["tg://login?token=abc"])[1]] == ["danger"]


@pytest.mark.asyncio
async def test_a_qr_code_in_a_private_photo(mine):
    from src.modules.telegram.safety import private, words

    async def send(text):
        data = bytearray(_qr(text))
        mine.bot.get_file = AsyncMock(
            return_value=SimpleNamespace(
                download_as_bytearray=AsyncMock(return_value=data)
            )
        )
        return await private.handle(
            mine.bot,
            SimpleNamespace(
                connection="c",
                owner=1,
                org="o",
                group=None,
                chat="7",
                message=5,
                sender="Dara",
                file=None,
                urls=[],
                spam=None,
                photo="p",
            ),
        )

    assert (
        await send("https://good.com/menu") == "clean"
        and await send("just text") == "nothing"
        and not mine.bot.send_message.await_count
    )
    assert await send("https://bad.com/x") == "warned"
    assert "don't open a QR code from Dara" in words.to(
        mine.bot.send_message.await_args.args[1], "en"
    )


@needs_db
@pytest.mark.asyncio
async def test_a_photo_in_a_group_is_only_answered_when_it_has_a_link(world):
    w = world
    await w.S.save_settings(w.org, {"blocked_sites": ["bad.com"]})
    w.data.return_value = bearing = bytearray(_qr("hello"))
    assert bearing and await w.S.handle(w.bot, w.job(file=None, photo="p")) == "nothing"
    assert (
        not await w.scans()
        and not w.bot.set_message_reaction.await_count
        and not w.bot.send_message.await_count
    )
    w.data.return_value = bytearray(_qr("https://bad.com/x"))
    assert (
        await w.S.handle(w.bot, w.job(6, file=None, photo="p")) == "deleted"
        and "a QR code" in w.said()
    )
    assert (await w.scans())[6]["what"] == "QR code"


@pytest.mark.asyncio
async def test_scan_under_an_older_message(mine):
    from datetime import datetime, timezone

    from telegram import Chat, Message, Update, User
    from telegram.ext import ApplicationHandlerStop

    from src.modules.telegram.safety import private, words

    def scan(old, sender=1):
        return Update(
            1,
            business_message=Message(
                90,
                datetime.now(timezone.utc),
                Chat(7, "private"),
                from_user=User(sender, "Me", False),
                text="/scan",
                business_connection_id="c",
                reply_to_message=old,
            ),
        )

    async def send(update):
        with pytest.raises(ApplicationHandlerStop):
            await private.on_update(update, SimpleNamespace(bot=mine.bot))

    def said():
        return words.to(mine.bot.send_message.await_args.args[1], "en")

    bad, good, talk = (
        _private(t, mid=m).business_message
        for t, m in (("https://bad.com/x", 3), ("https://good.com/x", 4), ("hello", 6))
    )
    await send(scan(bad, sender=7))  # the other person: nothing happens
    assert (
        not mine.jobs
        and not mine.bot.delete_business_messages.await_count
        and not mine.bot.send_message.await_count
    )
    await send(scan(bad))
    assert mine.bot.delete_business_messages.await_args.args == (
        "c",
        [90],
    )  # the /scan, not the file
    assert (
        await private.handle(mine.bot, mine.jobs[0]) == "warned"
        and "from Dara" in said()
        and mine.bot.send_message.await_args.args[0] == 11
    )
    assert (
        mine.bot.send_message.await_args.kwargs["reply_markup"]
        .inline_keyboard[0][0]
        .callback_data
        == "sp:d:3"
    )
    await send(scan(good))
    assert (
        await private.handle(mine.bot, mine.jobs[1]) == "clean"
        and "no known threat in a link from Dara" in said()
    )
    await send(scan(talk))
    assert "no file, link" in said() and mine.bot.send_message.await_args.args[0] == 1
    await send(scan(None))
    assert "reply /scan" in said() and len(mine.jobs) == 2
    assert mine.bot.delete_business_messages.await_count == 4
