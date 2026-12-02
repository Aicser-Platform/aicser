import logging

from src.core.middleware import QuietProbeLogFilter


def _line(path, code):
    return logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                             ("1.2.3.4", "GET", path, "1.1", code), None)


def test_successful_probes_are_left_out_failures_kept(monkeypatch):
    f = QuietProbeLogFilter()
    assert not f.filter(_line("/health", 200))
    assert not f.filter(_line("/status?x=1", 200))
    assert f.filter(_line("/health", 503))
    assert f.filter(_line("/api/apps", 200))
    monkeypatch.setenv("ACCESS_LOG_QUIET_PATHS", "")
    assert QuietProbeLogFilter().filter(_line("/health", 200))
