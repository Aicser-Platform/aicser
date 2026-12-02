"""Live app tables in the warehouse: read in place through the app's read-only role, never cached, embedded."""

import types

import pytest

from src.modules.warehouse import engine as E
from src.modules.warehouse.catalog import app_table_name


class _Conn:
    def __init__(self):
        self.sql = []

    def execute(self, sql):
        self.sql.append(sql)


APP = {"name": "app__crm__deals", "format": "app", "app_id": "a1", "view": "deals",
       "pg": {"host": "postgres", "port": 5432, "database": "aicser", "username": "app_x_ro",
              "password": "s3cr'et", "schema": "app_x_r"}}


def test_an_app_is_attached_once_read_only_and_its_password_stays_in_a_secret():
    conn = _Conn()
    second = {**APP, "name": "app__crm__contacts", "view": "contacts"}
    out = E._attach_apps(conn, [APP, second, {"name": "orders_daily", "format": "iceberg"}])
    assert out == {"app__crm__deals": 'app_0."app_x_r"."deals"', "app__crm__contacts": 'app_0."app_x_r"."contacts"'}
    attach = [s for s in conn.sql if s.startswith("ATTACH")]
    assert attach == ["ATTACH '' AS app_0 (TYPE postgres, SECRET app_0_login, READ_ONLY)"]
    assert "s3cr''et" in next(s for s in conn.sql if "SECRET app_0_login" in s and s.startswith("CREATE"))


def test_without_a_sign_in_the_table_is_refused_and_app_queries_run_embedded():
    with pytest.raises(E.WarehouseError):
        E._attach_apps(_Conn(), [{**APP, "pg": {}}])
    wh = types.SimpleNamespace(id="w", max_concurrent=2)
    assert E.choose_engine(wh, [APP, {"format": "iceberg", "byte_size": 10**13, "identifier": "a.b"}]) == "embedded"


def test_table_names_are_stable_and_readable():
    assert app_table_name("Sales CRM (2026)", "deals") == "app__sales_crm_2026__deals"
    assert app_table_name("ការលក់", "orders") == "app__app__orders"
