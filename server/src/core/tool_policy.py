"""Kernel routes (health, jobs, the app root): none is a tool."""

from src.core.route_catalog import hidden

_OPS = "Operations endpoint for monitoring and the platform itself."

ROUTES = {
    "core.root": hidden(_OPS), "core.licensing.get_license_status": hidden("Licence status shown in Settings."),
    "core.get_data_source_proxy": hidden("Compatibility path; covered by describe_data_source."),
    "core.delete_data_source_proxy": hidden("Deleting is done by a person in Connections."),
    "main.health_check": hidden(_OPS), "main.readiness_check": hidden(_OPS), "main.metrics_export": hidden(_OPS),
    "main.service_status": hidden(_OPS),
    "main.get_job_status_endpoint": hidden("Job polling for the app."),
    "main.enqueue_job_endpoint": hidden("Internal job queue."),
}
