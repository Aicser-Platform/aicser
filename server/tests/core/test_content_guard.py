"""Secrets, card numbers and bulk personal data are caught before an agent writes or sends them."""

from src.core.content_guard import approval_reason, scan


def kinds(value):
    return sorted({f.kind for f in scan(value)})


def test_credentials_are_found_wherever_they_sit_in_the_arguments():
    assert kinds({"markdown": "Use key AKIAABCDEFGHIJKLMNOP for S3"}) == ["secret"]
    assert kinds({"operations": [{"markdown": "password: hunter2pass"}]}) == ["secret"]
    assert kinds({"body": "postgres://admin:s3cretpw@db.internal:5432/app"}) == ["secret"]
    assert kinds({"text": "-----BEGIN RSA PRIVATE KEY-----\nMIIE"}) == ["secret"]
    assert kinds({"note": "token sk-proj-abcdefghijklmnopqrstuv"}) == ["secret"]


def test_card_numbers_need_a_valid_checksum():
    assert kinds({"t": "Card 4111 1111 1111 1111 on file"}) == ["card"]
    assert kinds({"t": "Order 1234567812345678 shipped"}) == []


def test_personal_data_counts_only_in_bulk():
    few = ", ".join(f"user{i}@acme.com" for i in range(5))
    many = ", ".join(f"user{i}@acme.com" for i in range(25))
    assert kinds({"t": few}) == []
    assert kinds({"t": many}) == ["personal"]


def test_ordinary_work_and_pictures_pass():
    assert scan({"markdown": "# Q3 review\n\nRevenue grew 12% to $4.2M; contact sales@acme.com."}) == []
    assert scan({"src": "data:image/png;base64," + "A" * 5000, "element": {"src": "data:image/png;base64,xyz"}}) == []
    reason = approval_reason(scan({"t": "AKIAABCDEFGHIJKLMNOP"}))
    assert "an AWS access key" in reason and "you decide" in reason


def test_every_caller_asks_before_writing_sensitive_content():
    from src.core.tool_registry import ALLOW, ASK_EVERY_TIME, ToolSpec, ToolTier, approval_for

    async def noop(caller, args):
        return {}

    write = ToolSpec(name="docs_edit", handler=noop, tier=ToolTier.WORKSPACE, description="Edit a document.", input_schema={})
    read = ToolSpec(name="docs_read", handler=noop, tier=ToolTier.READ, description="Read a document.", input_schema={})
    secret = {"operations": [{"op": "append", "markdown": "key AKIAABCDEFGHIJKLMNOP"}]}
    assert approval_for(write, pre_approved=["docs_edit"], args=secret) == ASK_EVERY_TIME
    assert approval_for(write, pre_approved=["docs_edit"], args={"operations": [{"op": "append", "markdown": "ok"}]}) == ALLOW
    assert approval_for(read, args=secret) == ALLOW
