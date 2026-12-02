import logging

from src.core.log_redaction import SecretInAddressFilter, redact


def test_tokens_in_addresses_never_reach_a_log_line():
    assert redact('POST https://api.telegram.org/bot6613047248:AAFOHc-x_y/getMe "HTTP/1.1 200 OK"') == 'POST https://api.telegram.org/bot***/getMe "HTTP/1.1 200 OK"'
    assert redact("GET https://x.com/v1/a?key=abc123&q=1") == "GET https://x.com/v1/a?key=***&q=1"
    assert redact("GET https://x.com/robots.txt") == "GET https://x.com/robots.txt"
    rec = logging.LogRecord("httpx", logging.INFO, "", 0, "HTTP Request: %s %s", ("POST", "https://api.telegram.org/bot1:abc/sendMessage"), None)
    assert SecretInAddressFilter().filter(rec) and rec.getMessage() == "HTTP Request: POST https://api.telegram.org/bot***/sendMessage"
