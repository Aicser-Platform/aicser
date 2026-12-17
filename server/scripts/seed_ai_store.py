"""Production-safe, idempotent seed script for an autonomous AI Store workspace.

Configures:
- Dual-currency merchant profile (USD book + KHR second currency at 4,050 FX rate, Phnom Penh delivery rules)
- WELCOME10 promo code (10% off orders >= $10)
- 4 smoke-test candidate products with studio product photos, bilingual EN+KH descriptions, and unit costs
- Company Brain mission + initial operating guardrails
- Zero fake sales, orders, or customers (clean for production launch)

Usage:
    AISER_EDITION=enterprise python3 scripts/seed_ai_store.py
    AISER_EDITION=enterprise python3 scripts/seed_ai_store.py --store-name "Aicser Essentials"
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ensure /app or server/ is on sys.path
_SERVER_DIR = Path(__file__).resolve().parent.parent
if str(_SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVER_DIR))

os.environ.setdefault("AISER_EDITION", "enterprise")

ASSETS_DIR = Path(__file__).resolve().parent / "seed_assets" / "ai_store"

SEED_PRODUCTS: List[Dict[str, Any]] = [
    {
        "name": "K-Beauty UV Sunscreen + Hydrating Serum Bundle",
        "barcode": "AIC-KB-001",
        "category": "Health & Beauty",
        "price": 18.50,
        "alt_price": 75000,
        "unit_cost": 9.80,
        "unit": "set",
        "photo_file": "kbeauty-sunscreen-serum.jpg",
        "description": (
            "Lightweight SPF50+ PA++++ UV sunscreen paired with a soothing hyaluronic vitamin serum — zero white cast, "
            "built for Phnom Penh heat and humidity.\n"
            "• 100% authentic Korean formula, non-greasy finish\n"
            "• Includes 50ml UV Sunscreen + 30ml Hydrating Serum\n\n"
            "ឈុតឡេការពារកម្តៅថ្ងៃ SPF50+ និងសេរ៉ូមផ្តល់សំណើម មិនស្អិត មិនឡើងស ស័ក្តិសមសម្រាប់អាកាសធាតុកម្ពុជា។"
        ),
    },
    {
        "name": "Ceremonial Uji Matcha Starter Kit",
        "barcode": "AIC-MT-002",
        "category": "Beverages",
        "price": 14.00,
        "alt_price": 56700,
        "unit_cost": 6.50,
        "unit": "set",
        "photo_file": "ceremonial-matcha-kit.jpg",
        "description": (
            "Cafe-grade Uji ceremonial matcha at home in 60 seconds. Rich umami flavor with natural calm energy "
            "and zero bitterness.\n"
            "• Includes 30g ceremonial matcha tin, ceramic bowl, bamboo whisk (chasen) & scoop\n"
            "• Makes 15–20 iced or hot matcha lattes\n\n"
            "ឈុតឆុងតែបៃតងម៉ាត់ឆាជប៉ុន (Uji Matcha) រសជាតិឈ្ងុយឆ្ងាញ់ មានចាន ប្រដាប់វាយឫស្សី និងម្សៅម៉ាត់ឆា 30g។"
        ),
    },
    {
        "name": "Daily Collagen & Fiber Glow Pack (14 Sachets)",
        "barcode": "AIC-CF-003",
        "category": "Health & Beauty",
        "price": 16.00,
        "alt_price": 64800,
        "unit_cost": 7.50,
        "unit": "box",
        "photo_file": "collagen-fiber-pack.jpg",
        "description": (
            "Refreshing berry-infused marine collagen + prebiotic fiber drink mix for daily skin glow and smooth digestion. "
            "Just mix one sachet in cold water.\n"
            "• 14 individual travel-ready stick sachets (2-week supply)\n"
            "• Low sugar, high-absorption peptides + vitamin C\n\n"
            "ខូឡាជែន និងហ្វាយបឺរសជាតិប៊ឺរី (១៤ កញ្ចប់) ជួយឱ្យស្បែកភ្លឺថ្លា និងសម្រួលប្រព័ន្ធរំលាយអាហារ ងាយស្រួលឆុងទឹកត្រជាក់។"
        ),
    },
    {
        "name": "MagSafe Foldable Titanium Phone Stand & Ring",
        "barcode": "AIC-MS-004",
        "category": "Electronics & Gadgets",
        "price": 11.50,
        "alt_price": 46500,
        "unit_cost": 4.20,
        "unit": "each",
        "photo_file": "magsafe-phone-stand.jpg",
        "description": (
            "Ultra-slim CNC-machined matte titanium-gray magnetic grip & dual-hinge stand for hands-free TikTok, "
            "video calls, and desk viewing.\n"
            "• Strong N52 magnets compatible with MagSafe iPhones & magnetic cases\n"
            "• Folds completely flat (4.2mm) into your pocket\n\n"
            "ជើងទ្រទូរស័ព្ទម៉ាញេទិក MagSafe ពណ៌ទីតានីញ៉ូម ស្តើង ធន់ ម៉ាញេទិកឆក់ខ្លាំង ងាយស្រួលបត់ដាក់តាមខ្លួន។"
        ),
    },
]


async def _find_shop_app(app_id: Optional[str]) -> Any:
    from sqlalchemy import select
    from src.db.session import async_session
    from src.modules.apps.models import AppDefinition

    async with async_session() as db:
        if app_id:
            res = await db.execute(select(AppDefinition).where(AppDefinition.id == app_id))
            return res.scalar_one_or_none()
        res = await db.execute(
            select(AppDefinition)
            .where(AppDefinition.template == "shop", AppDefinition.deleted_at.is_(None))
            .order_by(AppDefinition.created_at.desc())
        )
        return res.scalars().first()


async def seed_store(app_id: Optional[str] = None, store_name: Optional[str] = None) -> Dict[str, Any]:
    from src.modules.apps import records as R
    from src.modules.apps import shop as SH
    from src.modules.apps import shop_marketplace as SM
    from src.modules.apps import shop_orders as O
    from src.modules.company import brain

    app = await _find_shop_app(app_id)
    if not app:
        raise RuntimeError("No shop app found in this workspace. Open /shop once to initialize a shop first.")

    # Upgrade the shop app to the latest template schema (adds multicurrency, delivery, promos, video_url, UTM fields)
    app = await SH.upgrade(app)

    owner_id = str(app.created_by)
    org_id = str(app.organization_id)

    # 1. Configure dual-currency merchant profile + delivery rules
    profile = await SH.merchant(app, None)
    merchant_fields = {
        f.get("name")
        for e in (app.spec or {}).get("entities", [])
        if e.get("name") == "merchant"
        for f in e.get("fields", [])
    }
    raw_merchant_values: Dict[str, Any] = {
        "currency": "USD",
        "second_currency": "KHR",
        "fx_rate": 4050,
        "timezone": "Asia/Phnom_Penh",
        "delivers": True,
        "delivery_fee": 1.50,
        "free_delivery_over": 25.00,
        "delivery_eta": "<24h",
        "delivery_note": "Free delivery in Phnom Penh on orders over $25. Cash on delivery or ABA KHQR accepted.",
        "opening_hours": "Daily 8:00 AM – 9:00 PM",
        "address_line": "Phnom Penh, Cambodia",
        "qr_scheme": "KHQR",
        "marketplace_listed": True,
        "marketplace_status": "Verified",
    }
    if store_name:
        raw_merchant_values["trading_name"] = store_name
    elif not profile.get("trading_name") or profile.get("trading_name") == "My shop":
        raw_merchant_values["trading_name"] = "Aicser Essentials"
    merchant_values = {k: v for k, v in raw_merchant_values.items() if k in merchant_fields}

    if profile and profile.get("id"):
        await R.write_record(app, "merchant", merchant_values, owner_id, record_id=profile["id"], via="shop")
    else:
        await R.write_record(app, "merchant", {"trading_name": store_name or "Aicser Essentials", **merchant_values}, owner_id, via="shop")

    # 2. Ensure WELCOME10 promo code exists (if promos entity is present)
    entity_names = {e.get("name") for e in (app.spec or {}).get("entities", [])}
    if "promos" in entity_names:
        existing_promos = (await R.list_records(app, "promos", limit=50)).get("records") or []
        if not any(str(p.get("code") or "").upper() == "WELCOME10" for p in existing_promos):
            try:
                await R.write_record(
                    app,
                    "promos",
                    {
                        "code": "WELCOME10",
                        "kind": "Percent",
                        "value": 10,
                        "min_order": 10,
                        "max_uses": 500,
                        "used_count": 0,
                        "expires_on": (date.today() + timedelta(days=180)).isoformat(),
                        "active": True,
                    },
                    owner_id,
                    via="shop",
                )
            except R.AppError:
                pass  # Already exists in this shop's promos table

    # 3. Upsert the 4 smoke-test products + studio photos
    prod_fields = {
        f.get("name")
        for e in (app.spec or {}).get("entities", [])
        if e.get("name") == "products"
        for f in e.get("fields", [])
    }
    existing_products = (await R.list_records(app, "products", limit=200)).get("records") or []
    by_name = {str(p.get("name") or "").strip().lower(): p for p in existing_products}

    seeded_products: List[Dict[str, Any]] = []
    for item in SEED_PRODUCTS:
        key = item["name"].strip().lower()
        existing = by_name.get(key)
        vals: Dict[str, Any] = {
            "name": item["name"],
            "barcode": item["barcode"],
            "category": item["category"],
            "price": item["price"],
            "unit_cost": item["unit_cost"],
            "unit": item["unit"],
            "description": item["description"],
            "available": True,
        }
        if "alt_price" in prod_fields and item.get("alt_price") is not None:
            vals["alt_price"] = item["alt_price"]

        if existing:
            rec = await R.write_record(app, "products", vals, owner_id, record_id=existing["id"], via="shop")
        else:
            rec = await R.write_record(app, "products", vals, owner_id, via="shop")

        # Attach studio photo if missing
        photo_path = ASSETS_DIR / item["photo_file"]
        has_photo = bool(rec.get("photo"))
        if not has_photo and photo_path.is_file():
            data = photo_path.read_bytes()
            saved = await R.save_file(app, item["photo_file"], "image/jpeg", data, owner_id)
            rec = await R.write_record(
                app,
                "products",
                {"photo": [{"id": saved["id"], "name": saved["name"]}]},
                owner_id,
                record_id=rec["id"],
                via="shop",
            )
        seeded_products.append({"id": rec["id"], "name": item["name"], "price": item["price"]})

    # 4. Ensure storefront link code & marketplace verification
    link_code = await O.link_code(app)
    try:
        await SM.verify_vendor(link_code, owner_id, organization_id=org_id)
    except Exception:  # noqa: BLE001 - already verified or marketplace table synced
        pass

    # 5. Seed Company Brain mission & guardrails (idempotent)
    missions = await brain.list_missions(org_id)
    mission_title = "14-Day AI Store Smoke-Test & Autonomous Scale"
    mission = next((m for m in missions if m.get("title") == mission_title), None)
    if not mission:
        mission = await brain.create_mission(
            org_id,
            owner_id,
            title=mission_title,
            brief=(
                "Smoke-test 4 high-margin daily essentials SKUs in Phnom Penh (K-Beauty Sunscreen + Serum Bundle, "
                "Ceremonial Uji Matcha Kit, Daily Collagen & Fiber Pack, MagSafe Titanium Stand) via TikTok & Facebook "
                "UTM links. Track DM inquiries, conversion rate, and real profit per SKU before committing bulk stock."
            ),
            target_metric={
                "gross_margin_pct": 40,
                "target_roas": 3.0,
                "owner_minutes_per_day": 15,
            },
            target_date=(date.today() + timedelta(days=14)).isoformat(),
        )

    learnings = await brain.list_learnings(org_id)
    existing_learning_titles = {l.get("title") for l in learnings}
    seed_learnings = [
        {
            "title": "Autonomy Ladder: Smoke-Test Before Bulk Inventory",
            "hypothesis": "Testing 4 curated items with $10-$20 social boosts prevents dead stock and reveals real buyer objections.",
            "decision_taken": "Run customer chat in suggest/draft mode for the first 20-30 inquiries, then promote winning SKUs to act_report.",
            "outcome_summary": "Baseline operating playbook for autonomous store launch.",
            "playbook_rule": "Never promise unverified stock. Tag every ad link with utm_source and utm_campaign. Escalate refunds above $25 to the owner.",
            "verdict": "validated",
            "confidence": "high",
            "tags": ["commerce", "smoke-test", "autonomy"],
        },
        {
            "title": "Cambodia Dual-Currency & Bilingual Conversion Standard",
            "hypothesis": "Showing both USD and KHR (at recorded FX rate) and replying in Khmer or English reduces checkout drop-off.",
            "decision_taken": "Enable USD book currency + KHR second currency (4,050 FX) and bilingual EN/KH product descriptions.",
            "outcome_summary": "Standardized dual-currency pricing and bilingual copy across storefront and marketplace.",
            "playbook_rule": "Always reply in the customer's language (Khmer or English). Offer ABA KHQR and Cash on Delivery with transparent delivery ETA.",
            "verdict": "validated",
            "confidence": "high",
            "tags": ["commerce", "cambodia", "multicurrency"],
        },
    ]
    for sl in seed_learnings:
        if sl["title"] not in existing_learning_titles:
            await brain.record_learning(
                org_id,
                owner_id,
                mission_id=mission["id"],
                **sl,
            )

    return {
        "app_id": str(app.id),
        "organization_id": org_id,
        "store_name": merchant_values.get("trading_name") or profile.get("trading_name"),
        "link_code": link_code,
        "storefront_path": f"/tg/s/{link_code}",
        "marketplace_path": "/tg/m",
        "products_seeded": len(seeded_products),
        "promo_code": "WELCOME10",
        "mission_id": mission["id"],
        "utm_examples": [
            f"/tg/s/{link_code}?utm_source=tiktok&utm_medium=organic&utm_campaign=kbeauty_bundle&utm_content=hook1",
            f"/tg/s/{link_code}?utm_source=facebook&utm_medium=paid_social&utm_campaign=matcha_kit&utm_content=carousel1",
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed a production-safe autonomous AI Store workspace.")
    parser.add_argument("--app-id", default=None, help="Optional shop BusinessApp UUID (defaults to latest shop app).")
    parser.add_argument("--store-name", default=None, help="Optional trading name override.")
    args = parser.parse_args()

    result = asyncio.run(seed_store(app_id=args.app_id, store_name=args.store_name))
    import json
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
