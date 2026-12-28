"""A scheduled report shows a saved view, and can go out once per value of a dashboard parameter."""

from ee.modules.schedule_email.service import report_copies


def test_one_copy_without_a_burst():
    assert report_copies({}, ["a@x.com"], {"page_id": "p"}) == [("", ["a@x.com"], {"page_id": "p"})]


def test_one_copy_per_value_over_the_view():
    meta = {"burst": {"parameter_id": "region", "values": ["North", "South"]}}
    copies = report_copies(meta, ["a@x.com"], {"parameters": {"year": [2026]}, "page_id": "p"})
    assert [c[0] for c in copies] == [" — North", " — South"]
    assert copies[1][2] == {"parameters": {"year": [2026], "region": ["South"]}, "page_id": "p"}


def test_each_value_to_its_own_people_only_among_the_recipients():
    meta = {"burst": {"parameter_id": "region", "values": ["North", "South", "East"],
                      "recipients": {"North": ["n@x.com", "outsider@y.com"], "South": ["S@x.com"]}}}
    copies = report_copies(meta, ["n@x.com", "s@x.com"], None)
    assert [(c[0], c[1]) for c in copies] == [(" — North", ["n@x.com"]), (" — South", ["S@x.com"])]


def test_a_bad_burst_sends_one_copy():
    assert len(report_copies({"burst": {"parameter_id": "a b", "values": [1]}}, ["a@x.com"], None)) == 1
