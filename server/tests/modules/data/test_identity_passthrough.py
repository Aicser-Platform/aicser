"""Opt-in identity in the database session: the database's own row security can see who asks."""

from src.modules.data.services import query_identity as Q


class Conn:
    def __init__(self):
        self.sql = []

    def execute(self, stmt, params=None):
        self.sql.append((str(stmt), dict(params or {})))


def test_nothing_is_set_without_a_passthrough_identity():
    c = Conn()
    assert Q.apply_session_identity(c, "mssql") is None and not c.sql


def test_sql_server_sets_and_clears_session_context():
    c = Conn()
    token = Q.DB_IDENTITY.set({"user": "u1", "email": "an@nestle.com"})
    try:
        family = Q.apply_session_identity(c, "sqlserver")
    finally:
        Q.DB_IDENTITY.reset(token)
    Q.clear_session_identity(c, family)
    assert family == "mssql"
    assert [p for _, p in c.sql] == [{"k": "aicser_user", "v": "u1"}, {"k": "aicser_email", "v": "an@nestle.com"},
                                     {"k": "aicser_user"}, {"k": "aicser_email"}]
    assert all("sp_set_session_context" in s for s, _ in c.sql) and "NULL" in c.sql[-1][0]


def test_postgres_sets_transaction_local_settings():
    c = Conn()
    token = Q.DB_IDENTITY.set({"user": "u2", "email": "b@x.com"})
    try:
        assert Q.apply_session_identity(c, "postgresql") == "postgres"
    finally:
        Q.DB_IDENTITY.reset(token)
    assert "set_config('aicser.user', :u, true)" in c.sql[0][0] and c.sql[0][1] == {"u": "u2", "e": "b@x.com"}


def test_opt_in_is_per_connection():
    assert Q.passthrough_enabled({"connection_config": {"identity_passthrough": True}})
    assert not Q.passthrough_enabled({"connection_config": {}})
