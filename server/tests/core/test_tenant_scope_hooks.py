"""The scope hooks run inside SQLAlchemy's begin/commit/rollback: they must never raise there."""
from src.core import tenant_scope as T


class _Broken:
    @property
    def info(self):
        raise RuntimeError("Can't reconnect until invalid transaction is rolled back")


def test_forget_on_a_broken_connection_does_not_raise():
    T._forget(_Broken())  # raising here broke the rollback itself and left the worker's jobs stuck


class _Raw:
    def __init__(self):
        self.sent = []

    def cursor(self):
        raw = self

        class C:
            def execute(self, sql):
                raw.sent.append(sql)

            def close(self):
                pass

        return C()


class _Conn:
    def __init__(self, raw):
        self.info = {}
        self.connection = type("P", (), {"dbapi_connection": raw})()


def test_scope_is_sent_again_on_a_new_database_connection():
    first = _Raw()
    conn = _Conn(first)
    T._apply(conn)
    T._apply(conn)
    assert len(first.sent) == 1  # same connection, same scope: sent once
    second = _Raw()
    conn.connection.dbapi_connection = second  # reconnected after an error: a new session
    T._apply(conn)
    assert len(second.sent) == 1
