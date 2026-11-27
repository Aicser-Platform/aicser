"""An app spec written the way people (and the Agent) write it is understood, not rejected."""
import pytest

from ee.modules.apps.spec import AppSpec


def test_the_complaints_tracker_as_the_agent_wrote_it():
    spec = AppSpec.model_validate({
        "name": "Customer Complaints",
        "entities": [{
            "name": "Complaint",
            "title_field": "Customer Name",
            "fields": [
                {"name": "Customer Name", "type": "string", "required": True},
                {"name": "About", "type": "textarea"},
                {"name": "Priority", "type": "select", "options": ["Low", "Medium", "High", "Urgent"], "required": True},
                {"name": "Status", "type": "dropdown", "choices": "Open, In progress, Resolved"},
                {"name": "Resolved on", "type": "date"},
                {"name": "Amount refunded", "type": "currency"},
                {"name": "id", "type": "text"},
            ],
        }, {
            "name": "Follow up", "fields": [{"name": "Complaint", "type": "reference", "relation": "Complaint"}],
        }],
    })
    e = spec.entities[0]
    assert e.name == "complaint" and e.label == "Complaint" and e.title_field == "customer_name"
    f = {x.name: x for x in e.fields}
    assert f["customer_name"].label == "Customer Name" and f["customer_name"].type == "text"
    assert f["priority"].type == "choice" and f["priority"].choices == ["Low", "Medium", "High", "Urgent"]
    assert f["status"].choices == ["Open", "In progress", "Resolved"]
    assert f["resolved_on"].type == "date" and f["amount_refunded"].type == "money" and f["about"].type == "long_text"
    assert "id_value" in f  # a reserved name is kept clear of the system's own
    assert spec.entities[1].fields[0].relation == "complaint"


def test_what_cannot_be_read_still_fails_clearly():
    with pytest.raises(ValueError, match="choice field lists its choices"):
        AppSpec.model_validate({"name": "x", "entities": [{"name": "t", "fields": [{"name": "p", "type": "choice"}]}]})
