"""The organization's brand: one place, checked on the way in, read by the theme, decks and reports."""

import pytest

B = pytest.importorskip("ee.modules.organizations.brand")


def test_brand_values_are_checked():
    brand, white = B.clean({"primary_color": "#1a73e8", "font_family": "Lato", "chart_colors": ["#112233"],
                            "theme": {"preset": "ocean", "light": {"--color-primary": "#1A73E8",
                                                                   "--font-body": "'Lato', sans-serif"}},
                            "app_name": "Acme", "unknown": 1})
    assert brand["primary_color"] == "#1A73E8" and brand["chart_colors"] == ["#112233"]
    assert brand["theme"]["light"]["--font-body"] == "'Lato', sans-serif" and brand["theme"]["dark"] == {}
    assert white == {"app_name": "Acme"} and "unknown" not in brand
    for bad in ({"primary_color": "blue"}, {"font_family": "Lato; color:red"}, {"chart_colors": []},
                {"chart_colors": ["#000000"] * 13}, {"app_name": ""}, {"hide_aiser_branding": "yes"},
                {"theme": {"light": {"--x": "red; } body { display:none"}}},
                {"theme": {"light": {"--x": "url(https://evil.example/x.png)"}}},
                {"theme": {"light": {"color": "red"}}}):
        with pytest.raises(ValueError):
            B.clean(bad)
    assert B.apply({"primary_color": "#000000", "font_family": "Lato"}, {"font_family": None}) == {"primary_color": "#000000"}


def test_members_see_the_brand_and_white_label_only_with_the_plan():
    settings = {"branding": {"primary_color": "#111111", "app_name": "Acme", "hide_aiser_branding": True,
                             "logo_url": "data:image/png;base64,AA"}}
    assert B.brand_of(settings, white_label=False) == {"primary_color": "#111111", "logo_url": "data:image/png;base64,AA"}
    assert B.brand_of(settings, white_label=True)["app_name"] == "Acme"


def test_decks_and_reports_get_the_organization_brand():
    class Org:
        name, color, logo_url = "Acme Bank", "#0057B8", None
        settings = {"branding": {"accent_color": "#FFB000", "font_family": "Lora", "chart_colors": ["#0057B8"],
                                 "logo_url": "data:image/png;base64,AA"}}

    f = B.brand_config_fields(Org())
    assert f == {"primary": "#0057B8", "accent": "#FFB000", "font_family": "Lora", "font_family_heading": "Lora",
                 "chart_colors": ["#0057B8"], "logo_url": "data:image/png;base64,AA", "org_name": "Acme Bank"}

    class Bare:
        name, color, logo_url, settings = None, None, None, {}

    assert B.brand_config_fields(Bare()) == {}
