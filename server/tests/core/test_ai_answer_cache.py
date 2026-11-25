"""An AI answer is never served to anyone but the person (and organization) it was made for."""

import contextvars

from src.core.cache import RedisCache
from src.shared.llm_principal import set_llm_principal


def as_person(user, org, fn):
    def run():
        set_llm_principal(user, org)
        return fn()
    return contextvars.Context().run(run)


def test_answers_stay_with_the_person_and_organization(monkeypatch):
    cache = RedisCache(redis_url="redis://nowhere.invalid:1")
    store = {}
    monkeypatch.setattr(cache, "get", lambda k: store.get(k))
    monkeypatch.setattr(cache, "set", lambda k, v, ttl=None: store.update({k: v}) or True)
    assert as_person("ana", "o1", lambda: cache.set_ai_response("q", {"a": 1}, context={"c": 1}))
    assert as_person("ana", "o1", lambda: cache.get_ai_response("q", {"c": 1})) == {"a": 1}
    assert as_person("ben", "o1", lambda: cache.get_ai_response("q", {"c": 1})) is None
    assert as_person("ana", "o2", lambda: cache.get_ai_response("q", {"c": 1})) is None
    assert as_person("ana", "o1", lambda: cache.get_ai_response("q", {"c": 2})) is None


def test_without_a_person_nothing_is_cached(monkeypatch):
    cache = RedisCache(redis_url="redis://nowhere.invalid:1")
    store = {}
    monkeypatch.setattr(cache, "set", lambda k, v, ttl=None: store.update({k: v}) or True)
    monkeypatch.setattr(cache, "get", lambda k: {"someone": "else"})
    ctx = contextvars.Context()
    assert ctx.run(cache.set_ai_response, "q", {"a": 1}) is False and store == {}
    assert ctx.run(cache.get_ai_response, "q") is None
