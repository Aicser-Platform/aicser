"""Domains: names made safe, DNS read as "not yet" rather than failing, a domain proven once and owned by one
organization, addresses that only show an organization's own public pages, and certificates only for those."""

import uuid
from types import SimpleNamespace

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Domains are enterprise-only")

ORG = str(uuid.uuid4())
OTHER = str(uuid.uuid4())
USER = str(uuid.uuid4())


def test_names_are_cleaned_and_aicser_names_are_kept_back(monkeypatch):
    from src.modules.domains import names as N

    assert N.clean_host("https://Shop.Example.COM:443/menu") == "shop.example.com"
    assert N.clean_host("ហាង.example.com") == "ហាង".encode("idna").decode() + ".example.com"  # IDNA, as DNS holds it
    for bad in ("localhost", "example", "-x.com", "1.2.3.4", "a..b.com", ""):
        assert N.clean_host(bad, quiet=True) is None
    with pytest.raises(N.NameError_):
        N.clean_host("not a domain")
    assert N.clean_slug("dara-cafe") == "dara-cafe"
    for taken in ("www", "admin", "ab", "-abc", "xn--abc"):
        with pytest.raises(N.NameError_):
            N.clean_slug(taken)
    monkeypatch.setenv("AISER_SITES_DOMAIN", "aicser.site")
    monkeypatch.delenv("AISER_SITES_TARGET", raising=False)
    assert N.sites_target() == "sites.aicser.site"


async def test_dns_answers_are_read_as_records_not_errors(monkeypatch):
    from src.modules.domains import dns_check as D

    zone = {
        ("_aicser.example.com", "TXT"): ["aicser-verify=tok"],
        ("resend._domainkey.example.com", "TXT"): ["p=MIGfMA0", "v=spf1 -all"],
        ("send.example.com", "MX"): ["10 feedback-smtp.us-east-1.amazonses.com"],
        ("shop.example.com", "CNAME"): ["sites.aicser.site"],
        ("example.com", "A"): ["203.0.113.7"],
        ("sites.aicser.site", "A"): ["203.0.113.7"],
        ("_dmarc.example.com", "TXT"): ["v=DMARC1; p=quarantine; rua=mailto:d@example.com"],
    }

    async def resolve(name, rtype):
        return zone.get((name, rtype), [])

    monkeypatch.setattr(D, "_resolve", resolve)
    assert await D.proven("example.com", "tok") and not await D.proven("example.com", "other")
    assert await D.record_present({"type": "TXT", "name": "resend._domainkey", "value": "p=MIGfMA0"}, "example.com")
    assert await D.record_present({"type": "MX", "name": "send", "value": "feedback-smtp.us-east-1.amazonses.com"}, "example.com")
    assert not await D.record_present({"type": "TXT", "name": "send", "value": "v=spf1 include:amazonses.com ~all"},
                                      "example.com")
    assert await D.points_at("shop.example.com", "sites.aicser.site")
    assert await D.points_at("example.com", "sites.aicser.site")  # an apex name: the same addresses
    assert not await D.points_at("other.example.com", "sites.aicser.site")
    assert await D.dmarc("example.com") == "quarantine" and await D.dmarc("nodmarc.com") is None


def test_a_domain_shows_its_records_and_never_the_services_internals():
    from src.modules.domains import service as S

    out = S.domain_out({"id": "d1", "domain": "example.com", "verify_token": "tok", "verified_at": None,
                        "checked_at": None, "checks": {"dmarc": None},
                        "mail": {"provider": "resend", "id": "secret-id", "status": "pending", "receiving": True,
                                 "records": [{"record": "DKIM", "name": "resend._domainkey", "type": "TXT", "value": "p=x",
                                              "seen": True}]}})
    assert out["proof"] == {"type": "TXT", "name": "_aicser.example.com", "value": "aicser-verify=tok"}
    assert out["mail"]["on"] and not out["mail"]["ready"] and out["mail"]["records"][0]["seen"]
    assert "secret-id" not in str(out)


@pytest.fixture
async def db(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    import src.db.session as session

    engine = create_async_engine(session.async_engine.url, poolclass=NullPool)
    try:
        async with engine.connect() as c:
            await c.execute(text("SELECT 1 FROM site_hosts LIMIT 1"))
    except Exception:  # noqa: BLE001
        await engine.dispose()
        pytest.skip("needs the test database, migrated (scripts/test-server-db.sh)")
    maker = async_sessionmaker(engine, expire_on_commit=False)
    from src.modules.domains import service

    monkeypatch.setattr(service, "async_session", maker)
    service.forget_cache()
    yield maker
    async with engine.begin() as c:
        for org in (ORG, OTHER):
            await c.execute(text("DELETE FROM site_hosts WHERE organization_id::text = :o"), {"o": org})
            await c.execute(text("DELETE FROM org_domains WHERE organization_id::text = :o"), {"o": org})
    await engine.dispose()


async def test_a_domain_is_proven_once_and_then_serves_only_its_own_pages(db, monkeypatch):
    from src.modules.apps import forms, pages
    from src.modules.apps import shop_orders as O
    from src.modules.domains import dns_check as D
    from src.modules.domains import service as S

    monkeypatch.setenv("AISER_SITES_DOMAIN", "aicser.site")
    monkeypatch.delenv("AISER_SITES_TARGET", raising=False)
    monkeypatch.setenv("FRONTEND_URL", "https://app.aicser.com")
    name = f"t{uuid.uuid4().hex[:10]}.example.com"
    seen = {"proof": False, "points": False}

    async def proven(domain, token):
        return seen["proof"]

    async def points_at(host, target):
        return seen["points"] and target == "sites.aicser.site"

    async def dmarc(domain):
        return None

    monkeypatch.setattr(D, "proven", proven)
    monkeypatch.setattr(D, "points_at", points_at)
    monkeypatch.setattr(D, "dmarc", dmarc)

    async def shop_for(code):
        return SimpleNamespace(organization_id=ORG) if code == "SHOP1" else SimpleNamespace(organization_id=OTHER)

    async def page_for(slug):
        raise ValueError("off")

    monkeypatch.setattr(O, "app_for_code", shop_for)
    monkeypatch.setattr(pages, "by_slug", page_for)
    monkeypatch.setattr(forms, "by_slug", page_for)

    with pytest.raises(S.DomainError):
        await S.add_domain(ORG, USER, "app.aicser.com")  # Aicser's own
    d = await S.add_domain(ORG, USER, f"https://{name}/")
    assert d["domain"] == name and not d["verified_at"]
    with pytest.raises(S.DomainError):
        await S.add_host(ORG, USER, host=f"shop.{name}", name=None, kind="shop", ref="SHOP1")  # not proven yet

    seen["proof"] = True
    assert (await S.check(ORG, d["id"]))["verified_at"]
    # Proven here: another organization can add the name but can't prove it too.
    other = await S.add_domain(OTHER, USER, name)
    with pytest.raises(S.DomainError) as taken:
        await S.check(OTHER, other["id"])
    assert taken.value.status == 409

    with pytest.raises(S.DomainError):
        await S.add_host(ORG, USER, host=f"x.{name}", name=None, kind="shop", ref="SHOP2")  # another org's shop
    with pytest.raises(S.DomainError):
        await S.add_host(ORG, USER, host=f"x.{name}", name=None, kind="page", ref="off-page")  # not public
    host = await S.add_host(ORG, USER, host=f"shop.{name}", name=None, kind="shop", ref="SHOP1")
    assert not host["live_at"] and await S.resolve(f"shop.{name}") is None
    assert not await S.may_issue_certificate(f"shop.{name}")  # no certificate before it points at us

    seen["points"] = True
    assert (await S.check_host(ORG, host["id"]))["live_at"]
    assert await S.resolve(f"SHOP.{name}.") == {"kind": "shop", "path": "/store/SHOP1"}
    assert await S.may_issue_certificate(f"shop.{name}")
    assert not await S.may_issue_certificate(f"evil.{name}")
    assert await S.resolve("app.aicser.com") is None

    free = await S.add_host(ORG, USER, host=None, name=f"dara{uuid.uuid4().hex[:6]}", kind="shop", ref="SHOP1")
    assert free["live_at"] and S.host_out(free)["free"] and S.host_out(free)["point"] is None
    with pytest.raises(S.DomainError) as dup:
        await S.add_host(OTHER, USER, host=None, name=free["host"].split(".")[0], kind="shop", ref="SHOP2")
    assert dup.value.status in (400, 409)

    await S.remove_domain(ORG, d["id"])
    assert await S.resolve(f"shop.{name}") is None  # its addresses go with it
    assert await S.resolve(free["host"]) is not None  # a free address stays
