"""Give sample sources made before their certified metrics existed the same metrics new ones get.

    python -m scripts.seed_sample_metrics            # dry run: list the sources
    python -m scripts.seed_sample_metrics --apply    # add and certify their metrics

Metrics a source already has under the same name are updated in place (ids come from the name).
"""

from __future__ import annotations

import argparse
import asyncio


async def run(apply: bool) -> int:
    import src.main  # noqa: F401  (registers every ORM model the lookups touch)
    from sqlalchemy import text

    from src.db.session import async_session
    from src.enterprise.modules.ai.sample_metrics import SAMPLE_METRICS, seed_sample_metrics

    async with async_session() as db:
        rows = (await db.execute(text(
            "SELECT id::text, project_id::text, connection_config->>'domain' FROM data_sources "
            "WHERE type = 'sample_duckdb' AND COALESCE(is_active, true)"))).all()
    todo = [(ds, project, domain) for ds, project, domain in rows if (domain or "").lower() in SAMPLE_METRICS]
    for ds, project, domain in todo:
        if apply:
            n = await seed_sample_metrics(ds, domain, project)
            print(f"{ds} ({domain}): {n} certified")
        else:
            print(f"{ds} ({domain}): would add {len(SAMPLE_METRICS[domain.lower()])}")
    return len(todo)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    print(f"{asyncio.run(run(args.apply))} sample source(s)")


if __name__ == "__main__":
    main()
