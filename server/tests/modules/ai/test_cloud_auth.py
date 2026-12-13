"""Bedrock, Vertex AI and Azure managed identity: settings kept safely, models in the list carry only a reference,
and every call gets the real sign-in in one place."""

import json

import pytest

from ee.modules.ai.services import cloud_auth as CA
from ee.modules.ai.services.user_byok_models import _build_litellm_config, _parse_store

SA = json.dumps({"type": "service_account", "private_key": "-----BEGIN PRIVATE KEY-----x", "client_email": "a@b"})


@pytest.fixture(autouse=True)
def _clean():
    CA._reset_for_tests()
    yield
    CA._reset_for_tests()


def test_bedrock_with_the_machines_role_needs_only_a_region():
    cloud = CA.clean_cloud("bedrock", {"region": "ap-southeast-1", "auth": "role", "access_key_id": "AKIA-leftover"})
    assert cloud == {"region": "ap-southeast-1", "auth": "role"}  # keys typed earlier are not kept for a role
    assert CA.litellm_kwargs("bedrock", cloud) == {"aws_region_name": "ap-southeast-1"}
    assert not CA.needs_key("bedrock", cloud)


def test_bedrock_keys_and_assumed_role():
    keys = CA.clean_cloud("bedrock", {"region": "us-east-1", "auth": "keys", "access_key_id": "AKIAXXXXXXXXXXXX",
                                      "secret_access_key": "s3cret"})
    assert CA.litellm_kwargs("bedrock", keys)["aws_secret_access_key"] == "s3cret"
    role = CA.clean_cloud("bedrock", {"region": "us-east-1", "auth": "assume_role",
                                      "role_arn": "arn:aws:iam::123456789012:role/aicser"})
    assert CA.litellm_kwargs("bedrock", role) == {"aws_region_name": "us-east-1",
                                                  "aws_role_name": "arn:aws:iam::123456789012:role/aicser",
                                                  "aws_session_name": "aicser"}


def test_a_blank_secret_keeps_the_saved_one():
    saved = {"region": "us-east-1", "auth": "keys", "access_key_id": "AKIAXXXXXXXXXXXX", "secret_access_key": "s3cret"}
    again = CA.clean_cloud("bedrock", {"region": "us-west-2", "auth": "keys", "secret_access_key": ""}, saved)
    assert again["secret_access_key"] == "s3cret" and again["region"] == "us-west-2"


@pytest.mark.parametrize("provider,raw,words", [
    ("bedrock", {"region": "Virginia"}, "region"),
    ("bedrock", {"region": "us-east-1", "auth": "keys"}, "access key"),
    ("bedrock", {"region": "us-east-1", "auth": "assume_role", "role_arn": "aicser"}, "role ARN"),
    ("vertex", {"project": "X"}, "project"),
    ("vertex", {"project": "my-project-1", "auth": "service_account", "service_account_json": "{}"}, "JSON key"),
    ("azure_openai", {"auth": "identity", "client_id": "not-a-uuid"}, "client ID"),
    ("bedrock", {"region": "us-east-1", "auth": "magic"}, "signs in"),
])
def test_wrong_settings_are_refused_in_words(provider, raw, words):
    with pytest.raises(ValueError, match=words):
        CA.clean_cloud(provider, raw)


def test_vertex_workload_identity_or_a_key_file():
    wl = CA.clean_cloud("vertex", {"project": "my-project-1"})
    assert wl == {"project": "my-project-1", "location": "us-central1", "auth": "workload"}
    assert CA.litellm_kwargs("vertex", wl) == {"vertex_project": "my-project-1", "vertex_location": "us-central1"}
    sa = CA.clean_cloud("vertex", {"project": "my-project-1", "location": "europe-west4", "auth": "service_account",
                                   "service_account_json": SA})
    assert CA.litellm_kwargs("vertex", sa)["vertex_credentials"] == SA


def test_the_page_sees_no_secret():
    shown = CA.public_cloud("vertex", {"project": "my-project-1", "auth": "service_account", "service_account_json": SA})
    assert "private_key" not in json.dumps(shown) and shown["has_service_account_json"] is True
    shown = CA.public_cloud("bedrock", {"region": "us-east-1", "access_key_id": "AKIA1234567890AB", "secret_access_key": "s"})
    assert shown["access_key_id"] == "AKIA••••90AB" and "secret_access_key" not in shown


def test_models_carry_a_reference_and_calls_get_the_sign_in():
    row = _parse_store(json.dumps({"region": "ap-southeast-1", "auth": "role",
                                   "models": ["anthropic.claude-sonnet-5-5-v1:0"]}), "bedrock")
    assert row is not None  # no api key needed
    iid, entry = _build_litellm_config("bedrock", row, model="anthropic.claude-sonnet-5-5-v1:0")
    assert entry["model"] == "bedrock/anthropic.claude-sonnet-5-5-v1:0"
    assert entry["api_key"].startswith(CA.REF_PREFIX)
    params = CA.apply({"model": entry["model"], "api_key": entry["api_key"], "api_base": "", "messages": []})
    assert "api_key" not in params and "api_base" not in params
    assert params["aws_region_name"] == "ap-southeast-1"
    assert CA.regional_url(params) == "https://bedrock-runtime.ap-southeast-1.amazonaws.com"


def test_any_other_call_is_unchanged_and_a_lost_reference_says_so():
    plain = {"model": "gpt-x", "api_key": "sk-1", "messages": []}
    assert CA.apply(plain) is plain
    with pytest.raises(CA.CloudSignInMissing):
        CA.apply({"model": "bedrock/x", "api_key": CA.REF_PREFIX + "gone"})


def test_azure_managed_identity_uses_a_token_not_a_key(monkeypatch):
    made = []
    monkeypatch.setattr(CA, "_azure_token_provider", lambda client_id: made.append(client_id) or (lambda: "tok"))
    cloud = CA.clean_cloud("azure_openai", {"auth": "identity", "client_id": "11111111-2222-3333-4444-555555555555"})
    assert not CA.needs_key("azure_openai", cloud)
    row = {"api_key": "", "endpoint": "https://co.openai.azure.com", "model": "gpt-6-luna", "cloud": cloud}
    _, entry = _build_litellm_config("azure_openai", row)
    params = CA.apply({"model": entry["model"], "api_key": entry["api_key"], "api_base": entry["api_base"]})
    assert "api_key" not in params and params["azure_ad_token_provider"]() == "tok"
    assert made == ["11111111-2222-3333-4444-555555555555"]
    assert CA.needs_key("azure_openai", {"auth": "key"})
