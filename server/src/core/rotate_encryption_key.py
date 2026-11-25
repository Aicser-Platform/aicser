"""Re-encrypt every stored secret with the current ENCRYPTION_KEY.

1. Put the new key in ENCRYPTION_KEY and the old one in ENCRYPTION_KEYS_OLD (comma separated); restart.
2. python -m src.core.rotate_encryption_key          (what would change)
   python -m src.core.rotate_encryption_key --apply  (change it; safe to run again)
3. When it reports nothing left, remove ENCRYPTION_KEYS_OLD and restart. Keep the old key with old database backups.

Finds encrypted values wherever they are: any text or JSON column, by the form of the value (a Fernet token this
installation's keys can open). Values already on the current key are left alone.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from typing import Any, Dict, Tuple

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from sqlalchemy import text

from src.db.session import async_session
from src.modules.data.utils.credentials import encryption_keys

PAGE = 500


class Rotator:
    def __init__(self) -> None:
        keys = encryption_keys()
        if not keys:
            raise SystemExit("ENCRYPTION_KEY is not set.")
        self.current, self.every = Fernet(keys[0]), MultiFernet([Fernet(k) for k in keys])
        self.unreadable = 0

    def token(self, value: str) -> str:
        """The value on the current key; itself when it already is, or isn't one of ours."""
        raw = value.encode()
        try:
            self.current.decrypt(raw)
            return value
        except (InvalidToken, ValueError):
            pass
        try:
            return self.every.rotate(raw).decode()
        except (InvalidToken, ValueError):
            self.unreadable += 1
            return value

    def walk(self, value: Any) -> Any:
        if isinstance(value, str):
            return self.token(value) if value.startswith("gAAAAA") else value
        if isinstance(value, dict):
            return {k: self.walk(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self.walk(v) for v in value]
        return value


async def rotate(apply: bool) -> Dict[str, Any]:
    r = Rotator()
    changed: Dict[str, int] = {}
    async with async_session() as db:
        columns = (await db.execute(text(
            "SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c JOIN information_schema.tables t "
            "USING (table_schema, table_name) WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' "
            "AND c.data_type IN ('text', 'character varying', 'json', 'jsonb') ORDER BY 1, 2"))).all()
        for table, column, kind in columns:
            is_json = kind.startswith("json")
            last: Tuple[Any, ...] = ("(0,0)",)
            while True:
                rows = (await db.execute(text(
                    f'SELECT ctid::text, "{column}"::text FROM "{table}" WHERE ctid > CAST(:c AS tid) AND '
                    f'"{column}"::text LIKE :like ORDER BY ctid LIMIT {PAGE}'),
                    {"c": last[0], "like": "%gAAAAA%" if is_json else "gAAAAA%"})).all()
                if not rows:
                    break
                for ctid, value in rows:
                    new = json.dumps(r.walk(json.loads(value)), ensure_ascii=False) if is_json else r.token(value)
                    same = json.loads(new) == json.loads(value) if is_json else new == value
                    if same:
                        continue
                    changed[f"{table}.{column}"] = changed.get(f"{table}.{column}", 0) + 1
                    if apply:  # only if the row is still what was read
                        await db.execute(text(f'UPDATE "{table}" SET "{column}" = CAST(:n AS {kind}) WHERE ctid = CAST(:c AS tid) '
                                              f'AND "{column}"::text = :v'), {"n": new, "c": ctid, "v": value})
                last = rows[-1]
                if apply:
                    await db.commit()
    return {"changed": changed, "unreadable": r.unreadable}


def main() -> None:
    p = argparse.ArgumentParser(description="Re-encrypt stored secrets with the current ENCRYPTION_KEY.")
    p.add_argument("--apply", action="store_true", help="change the values (otherwise only count them)")
    args = p.parse_args()
    out = asyncio.run(rotate(args.apply))
    for where, n in sorted(out["changed"].items()):
        print(f"{where}: {n}")
    print(f"{sum(out['changed'].values())} value(s) {'re-encrypted' if args.apply else 'to re-encrypt'}.")
    if out["unreadable"]:
        print(f"{out['unreadable']} value(s) look encrypted but none of the keys opens them.")


if __name__ == "__main__":
    main()
