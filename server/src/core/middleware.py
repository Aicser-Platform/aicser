"""HTTP middleware: rate limiting and embed token validation."""
import re
import time
import uuid
import hashlib
import logging
import os
from datetime import datetime
from typing import Any, Optional

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from starlette.middleware.base import BaseHTTPMiddleware

from src.core.cache import cache
from src.core.request_id import LIVE_SESSION as _LIVE_SESSION
from src.core.request_id import REQUEST_ID as _REQUEST_ID  # noqa: F401 -- re-exported, see below

logger = logging.getLogger(__name__)

_ai_rl_fallback_store: dict = {}

# OBSERVABILITY: there was no request-ID/correlation-ID mechanism anywhere in
# the backend -- tracing a single request across app logs, the ARQ worker,
# and Redis/Postgres had no supporting infrastructure at all. The ContextVar
# itself (not a plain global, so concurrent requests handled on the same
# event loop never see each other's ID) and the log record factory that
# reads it live in src.core.request_id instead of here -- that module is
# import-cheap (stdlib only) so it can be installed before anything else in
# the app logs a single line, including this module's own `from
# src.core.cache import cache` above, which logs a message as a side effect
# of import. Re-imported here (rather than every call site importing straight
# from request_id) purely so RequestIDMiddleware below keeps a short, local
# name for it.


# Embed dashboards are iframed, so the embed JWT/DB token (EmbedTokenMiddleware
# above) has to travel as a URL query param -- an <iframe src="..."> can't send
# custom headers. uvicorn's access logger records the full request line
# (method + path + query string) at INFO by default, which put every embed
# token in plaintext in stdout/Docker logs for as long as those logs are
# retained, well past the token's own short expiry. Same shape of leak for any
# other bearer-style query param (?api_key=, ?access_token=, ?signature=), so
# this redacts by param name rather than special-casing "token" alone.
_SENSITIVE_QUERY_PARAM_RE = re.compile(
    r"(?i)([?&](?:token|api[_-]?key|access[_-]?token|auth|signature|secret)=)[^&\s\"']+"
)


def _redact_sensitive_query_params(text: str) -> str:
    return _SENSITIVE_QUERY_PARAM_RE.sub(r"\1***REDACTED***", text)


class SensitiveQueryParamLogFilter(logging.Filter):
    """Redacts token-like URL query param values from uvicorn's access log line.

    Runs on the uvicorn.access logger specifically (wired in main.py) — the
    request line is uvicorn's own %-args (client_addr, "METHOD path HTTP/ver",
    status_code), not something this app's request handlers format, so it has
    to be scrubbed here rather than at the call site.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str) and "%" not in record.msg:
            record.msg = _redact_sensitive_query_params(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(
                _redact_sensitive_query_params(a) if isinstance(a, str) else a
                for a in record.args
            )
        return True


class QuietProbeLogFilter(logging.Filter):
    """Leaves successful health probes out of the access log.

    A load balancer and the container healthcheck ask every few seconds; at 2xx those lines say nothing and they
    were the biggest single share of log volume (billed per GB on hosted logs). Failures are always kept. The paths
    are ACCESS_LOG_QUIET_PATHS (comma separated); set it empty to log every probe.
    """

    def __init__(self) -> None:
        super().__init__()
        raw = os.getenv("ACCESS_LOG_QUIET_PATHS", "/health,/api/health,/status,/health/live,/health/ready")
        self.paths = tuple(p.strip() for p in raw.split(",") if p.strip())

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if not self.paths or not isinstance(args, tuple) or len(args) < 5:
            return True
        try:  # uvicorn: (client, method, path, http_version, status)
            path, code = str(args[2]).split("?", 1)[0], int(args[4])
        except (TypeError, ValueError):
            return True
        return not (code < 400 and path in self.paths)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Baseline security response headers — table-stakes for enterprise
    security review (SOC 2 / ISO 27001 control evidence), previously absent
    entirely: only X-Request-ID and a route-scoped embed CSP existed.

    Registered outermost (last add_middleware call — see main.py), so this
    runs after every other middleware's response processing, including
    EmbedTokenMiddleware's. HSTS/nosniff/Referrer-Policy are safe
    unconditionally. Framing control is deliberately NOT unconditional:
    EmbedTokenMiddleware already sets its own `frame-ancestors` CSP on embed
    routes specifically so those pages CAN be iframed on allow-listed
    external domains — a blanket X-Frame-Options here would silently break
    that (X-Frame-Options has no allow-list concept and wins over a
    permissive CSP in browsers that honor both), so it's only added when no
    CSP is already present on the response.
    """

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000"  # this host only: its siblings may not be HTTPS
        )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if "Content-Security-Policy" not in response.headers:
            response.headers["X-Frame-Options"] = "SAMEORIGIN"
        return response


class RequestIDMiddleware(BaseHTTPMiddleware):
    """Generate (or propagate) a request ID, expose it on request.state and
    the response header, and make it available to every log line emitted
    while handling this request via the record factory installed by
    src.core.request_id.install_request_id_log_record_factory()."""

    async def dispatch(self, request: Request, call_next):
        incoming = request.headers.get("X-Request-ID")
        request_id = incoming.strip() if incoming and incoming.strip() else str(uuid.uuid4())
        request.state.request_id = request_id
        token = _REQUEST_ID.set(request_id)
        live = request.headers.get("X-Live-Session") or ""
        live_token = _LIVE_SESSION.set(live if re.fullmatch(r"[A-Za-z0-9_-]{8,40}", live) else "")
        try:
            response = await call_next(request)
        finally:
            _REQUEST_ID.reset(token)
            _LIVE_SESSION.reset(live_token)
        response.headers["X-Request-ID"] = request_id
        return response


# ---------------------------------------------------------------------------
# Path helpers — kept at module level so tests can import them directly.
# ---------------------------------------------------------------------------

def _embed_protected_path(path: str) -> bool:
    """Return True when the request path requires embed token validation."""
    if path.startswith("/embed/dashboards/") or path.startswith("/embed/dashboard/"):
        return True
    if path.startswith("/charts/dashboards/") and path.rstrip("/").endswith("/embed"):
        return True
    return False


def _extract_dashboard_id_from_embed_path(path: str) -> Optional[str]:
    """Extract the dashboard UUID/slug from an embed URL path.

    Returns *None* if the ID segment cannot be located — callers treat this
    as a fail-safe signal to tighten (not loosen) access control.
    """
    parts = [p for p in path.split("/") if p]
    for i, part in enumerate(parts):
        if part == "dashboards" and i + 1 < len(parts):
            candidate = parts[i + 1]
            if candidate != "embed":
                return candidate
        if part == "dashboard" and i + 1 < len(parts):
            return parts[i + 1]
    return None


def client_ip(request: Request) -> str:
    """The visitor's address. Behind Aicser's own proxy (Next.js, a load balancer) every request
    arrives from a private address, so without this every visitor shares one rate-limit bucket.
    X-Forwarded-For is trusted only when the direct peer is private/internal: a caller on the
    internet reaches us from a public address and can't spoof its way into another bucket.
    Within the header, the address nearest us that isn't one of our own proxies is the visitor:
    each proxy appends what it saw, so entries to the left of it are whatever the visitor sent."""
    import ipaddress

    def _internal(value: str) -> bool:
        try:
            ip = ipaddress.ip_address(value)
        except ValueError:
            return False
        return ip.is_private or ip.is_loopback

    peer = request.client.host if request.client else ""
    forwarded = request.headers.get("x-forwarded-for") or ""
    if _internal(peer) and forwarded:
        hops = [h.strip() for h in forwarded.split(",") if h.strip()]
        for hop in reversed(hops):
            try:
                ipaddress.ip_address(hop)
            except ValueError:
                break
            if not _internal(hop):
                return hop
        if hops:
            try:
                ipaddress.ip_address(hops[0])
                return hops[0]
            except ValueError:
                pass
    return peer or "unknown"


class ApiRouteRateLimitMiddleware(BaseHTTPMiddleware):
    """Per-IP rate limits for auth, query execution, and file uploads."""

    # (path suffix or exact path, limit per window, window seconds)
    RULES: tuple[tuple[str, int, int], ...] = (
        ("/auth/login", 15, 60),
        ("/auth/register", 10, 60),
        # SECURITY: forgot-password/reset-password/change-password had no
        # rate limiting at all -- unlike /auth/login and /auth/register,
        # which are the more obviously brute-forceable endpoints, these were
        # left uncovered even though forgot-password enumerates account
        # existence via response timing/shape and reset-password brute-forces
        # a 6-digit code (PASSWORD_RESET_CODE_ATTEMPT_LIMIT caps attempts per
        # token server-side, but with no per-IP limit an attacker can just
        # request fresh tokens/codes for other targets indefinitely).
        # Both send email to an address someone typed.
        ("/feed/public/digest/subscribe", 5, 60),
        ("/auth/forgot-password", 5, 60),
        ("/auth/password-check", 20, 60),
        ("/auth/desktop-handoff/redeem", 20, 60),
        ("/telegram/link", 20, 60), ("/telegram/link-ticket", 30, 60), ("/telegram/phone-signup", 10, 60),
        ("/telegram/phone-signup/status", 40, 60),
        ("/auth/passkeys/login/options", 30, 60), ("/auth/passkeys/login/verify", 30, 60),
        ("/auth/passkeys/register/options", 20, 60), ("/auth/passkeys/register/verify", 20, 60),
        ("/auth/merge/start", 10, 60), ("/auth/merge/preview", 20, 60), ("/auth/merge/confirm", 5, 60),
        ("/auth/sign-in-methods/telegram", 10, 60),
        ("/auth/reset-password", 10, 60),
        ("/auth/change-password", 10, 60),
        ("/auth/token/api-key", 30, 60),
        ("/data/query/execute", 40, 60),
        # Opening an embed (a metered view); a page opens one session, so this is generous.
        ("/api/embed/session", 30, 60),
        # Location analysis reads whole tables and may call the routing service.
        ("/api/spatial/analyze", 20, 60),
        # Real-time predictions: generous per caller address; each call carries up to 1,000 rows.
        ("/predict", 600, 60),
        ("/data/upload", 25, 60),
        ("/knowledge/upload", 25, 60),
    )

    # Anonymous embedded / public dashboards: every visitor's widget loads hit these with a token
    # and no login. Per-IP ceiling so one visitor (or bot) can't hammer the customer's warehouse;
    # signed-in users are unaffected, and the 30-minute result cache absorbs normal repeat views.
    _EMBED_DATA_PATH = re.compile(
        r"^/api/dashboards/[^/]+/(charts/[^/]+/data|refresh|filter-options|filter-field-stats|embed)$"
    )
    EMBED_DATA_LIMIT = (240, 60)

    def _embed_rule(self, request: Request, path: str):
        if "token" not in request.query_params:
            return None
        if request.headers.get("authorization") or request.cookies.get("auth_token"):
            return None
        if self._EMBED_DATA_PATH.match(path):
            return ("embed-data", *self.EMBED_DATA_LIMIT)
        return None

    async def dispatch(self, request: Request, call_next):
        path = (request.url.path or "").rstrip("/")
        rule = self._match_rule(path) or self._embed_rule(request, path)
        if not rule:
            return await call_next(request)

        _prefix, limit, window = rule
        identifier = client_ip(request)
        allowed, remaining, reset_epoch, retry_after = self._check(
            f"api:{_prefix}:{identifier}", limit, window
        )

        if not allowed:
            resp = JSONResponse(
                status_code=429,
                content={
                    "error": "rate_limit_exceeded",
                    "message": "Too many requests. Please try again later.",
                    "retry_after": retry_after,
                    "reset_time": reset_epoch,
                },
            )
            RateLimitMiddleware._attach_headers(resp, limit, 0, reset_epoch, retry_after)
            return resp

        response = await call_next(request)
        RateLimitMiddleware._attach_headers(response, limit, remaining or 0, reset_epoch)
        return response

    @classmethod
    def _match_rule(cls, path: str) -> Optional[tuple[str, int, int]]:
        for prefix, limit, window in cls.RULES:
            p = prefix.rstrip("/")
            if path == p or path.endswith(p):
                return prefix, limit, window
        return None

    def _check(self, key: str, limit: int, window: int) -> tuple:
        try:
            rc = cache.redis_client if cache else None
            if rc is None:
                raise RuntimeError("no redis")
            bucket = int(time.time() // window)
            redis_key = f"api_rl:{key}:{bucket}"
            current = rc.incr(redis_key)
            if current == 1:
                rc.expire(redis_key, window)
            ttl = rc.ttl(redis_key)
            allowed = current <= limit
            remaining = max(0, limit - int(current))
            reset_epoch = int(time.time()) + (ttl if ttl and ttl > 0 else window)
            retry_after = max(1, ttl) if not allowed and ttl else None
            return allowed, remaining, reset_epoch, retry_after
        except Exception:
            now = int(time.time())
            bucket = now // window
            store_key = f"{key}:{bucket}"
            entry = _ai_rl_fallback_store.get(store_key)
            if not entry:
                entry = {"count": 0, "reset": (bucket + 1) * window}
                _ai_rl_fallback_store[store_key] = entry
            entry["count"] += 1
            allowed = entry["count"] <= limit
            remaining = max(0, limit - int(entry["count"]))
            reset_epoch = entry["reset"]
            retry_after = max(1, reset_epoch - now) if not allowed else None
            return allowed, remaining, reset_epoch, retry_after


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Rate limiting for /ai/* endpoints: 60 requests a minute for each signed-in person, or for each address when nobody
    is signed in. An office or a phone network shares one address, so people in it are counted apart; an address as a
    whole still has a ceiling, whatever sign-ins it claims."""

    WINDOW = 60
    LIMIT = 60
    ADDRESS_LIMIT = 900

    async def dispatch(self, request: Request, call_next):
        try:
            path = request.url.path or ""
            if not path.startswith("/ai/"):
                return await call_next(request)

            # Discovery chips are Redis-cached server-side; don't compete with analyze in the IP bucket.
            if path.rstrip("/") == "/ai/chat/discover":
                return await call_next(request)

            address = client_ip(request)
            signed_in = request.cookies.get("auth_token") or request.headers.get("authorization")
            if signed_in:
                who = "s:" + hashlib.sha256(signed_in.encode()).hexdigest()[:24]
                allowed, remaining, reset_epoch, retry_after = self._check(f"all:{address}", self.ADDRESS_LIMIT)
                if allowed:
                    allowed, remaining, reset_epoch, retry_after = self._check(who)
            else:
                allowed, remaining, reset_epoch, retry_after = self._check(address)

            if not allowed:
                resp = JSONResponse(
                    status_code=429,
                    content={
                        "error": "Rate limit exceeded",
                        "message": "Too many requests. Please try again later.",
                        "retry_after": retry_after,
                        "reset_time": reset_epoch,
                    },
                )
                self._attach_headers(resp, self.LIMIT, 0, reset_epoch, retry_after)
                return resp

            response = await call_next(request)
            self._attach_headers(response, self.LIMIT, remaining or 0, reset_epoch)
            return response
        except Exception:
            return await call_next(request)

    @staticmethod
    def _attach_headers(resp, limit, remaining, reset, retry_after=None):
        resp.headers["X-RateLimit-Limit"] = str(limit)
        resp.headers["X-RateLimit-Remaining"] = str(remaining)
        resp.headers["X-RateLimit-Reset"] = str(reset or 0)
        if retry_after:
            resp.headers["Retry-After"] = str(retry_after)

    def _check(self, identifier: str, limit: Optional[int] = None) -> tuple:
        limit = limit or self.LIMIT
        try:
            rc = cache.redis_client if cache else None
            if rc is None:
                raise RuntimeError("no redis")
            key = f"ai_rl:{identifier}:{int(time.time() // self.WINDOW)}"
            current = rc.incr(key)
            if current == 1:
                rc.expire(key, self.WINDOW)
            ttl = rc.ttl(key)
            allowed = current <= limit
            remaining = max(0, limit - int(current))
            reset_epoch = int(time.time()) + (ttl if ttl and ttl > 0 else self.WINDOW)
            retry_after = max(1, ttl) if not allowed and ttl else None
            return allowed, remaining, reset_epoch, retry_after
        except Exception:
            now = int(time.time())
            bucket = now // self.WINDOW
            key = f"{identifier}:{bucket}"
            entry = _ai_rl_fallback_store.get(key)
            if not entry:
                for old in [k for k in _ai_rl_fallback_store if not k.endswith(f":{bucket}")]:
                    _ai_rl_fallback_store.pop(old, None)  # past minutes
                entry = {"count": 0, "reset": (bucket + 1) * self.WINDOW}
                _ai_rl_fallback_store[key] = entry
            entry["count"] += 1
            allowed = entry["count"] <= limit
            remaining = max(0, limit - int(entry["count"]))
            reset_epoch = entry["reset"]
            retry_after = max(1, reset_epoch - now) if not allowed else None
            return allowed, remaining, reset_epoch, retry_after


def _normalize_host(value: str) -> str:
    value = (value or "").strip().lower()
    if value.startswith("http://") or value.startswith("https://"):
        try:
            from urllib.parse import urlparse
            return (urlparse(value).hostname or "").lower()
        except Exception:
            return value
    return value.split("/")[0].split(":")[0]


def _check_embed_domain(
    request: Request, allowed_domains: list, *, session: bool = False
) -> Optional[JSONResponse]:
    """Referer/Origin check for a request made with a raw embed link. A session token was
    checked against the embedding site when the page opened it (embed/service.py
    open_embed_session); its data requests come from Aicser's own page, so their Referer is
    Aicser, not the host site, and checking it again would wrongly refuse them."""
    if not allowed_domains or session:
        return None
    origin = request.headers.get("origin") or request.headers.get("referer") or ""
    host = _normalize_host(origin)
    if not host:
        return None
    allowed = {_normalize_host(d) for d in allowed_domains if d}
    if host not in allowed and not any(host.endswith(f".{d}") for d in allowed if d):
        logger.warning("Embed domain mismatch: host=%s allowed=%s", host, allowed)
        return JSONResponse(status_code=403, content={"detail": "Embed origin not allowed"})
    return None


class EmbedTokenMiddleware(BaseHTTPMiddleware):
    """Validate embed tokens for legacy DB tokens and JWT embed routes.

    Security invariants
    -------------------
    * Any exception during validation is treated as a *denial*, never a pass-through.
    * JWT embed tokens with a ``resource_id`` claim are always bound to the dashboard
      extracted from the URL.  If the URL cannot be parsed (``dashboard_id`` is None)
      the request is rejected when ``resource_id`` is present — fail-safe.
    * Legacy DB embed tokens are additionally filtered by ``dashboard_id`` so a token
      for dashboard A cannot be replayed against dashboard B.
    """

    async def dispatch(self, request: Request, call_next):
        if not _embed_protected_path(request.url.path):
            return await call_next(request)

        # --- token extraction ---
        token = (
            request.query_params.get("token")
            or request.headers.get("x-embed-token")
        )
        if not token:
            return JSONResponse(
                status_code=401, content={"detail": "Embed token required"}
            )

        # Wrap *all* validation in a try/except that returns 403 on any failure.
        # Never fall through to call_next on an exception.
        try:
            dashboard_id = _extract_dashboard_id_from_embed_path(request.url.path)

            # Prefer signed JWT embed tokens; legacy DB tokens optional via env.
            import os
            jwt_only = os.getenv("EMBED_JWT_ONLY", "true").strip().lower() in ("1", "true", "yes")
            if jwt_only and not token.startswith("eyJ"):
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Legacy embed tokens disabled; use JWT embed tokens"},
                )

            if token.startswith("eyJ"):
                return await self._validate_jwt_token(
                    request, call_next, token, dashboard_id
                )

            return await self._validate_db_token(
                request, call_next, token, dashboard_id
            )

        except Exception as exc:
            logger.error("EmbedTokenMiddleware: unexpected error during validation: %s", exc)
            return JSONResponse(
                status_code=403,
                content={"detail": "Embed token validation failed"},
            )

    # ------------------------------------------------------------------
    # JWT path
    # ------------------------------------------------------------------
    async def _validate_jwt_token(
        self, request: Request, call_next, token: str, dashboard_id: Optional[str]
    ):
        try:
            from src.modules.embed import service as embed_service

            verified = await embed_service.verify_embed_token(
                token, required_scope="dashboard"
            )
            resource_id = verified.get("resource_id")

            # Binding check — fail-safe:
            # • If resource_id is set, dashboard_id must match.
            # • If dashboard_id could NOT be parsed from the URL and resource_id is
            #   set, we cannot verify the binding → reject.
            if resource_id:
                if not dashboard_id:
                    logger.warning(
                        "JWT embed token has resource_id=%s but dashboard_id could not "
                        "be parsed from path %r — rejecting (fail-safe).",
                        resource_id, request.url.path,
                    )
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Embed token binding could not be verified"},
                    )
                if str(resource_id) != str(dashboard_id):
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Embed token not valid for this dashboard"},
                    )

            allowed_domains = verified.get("allowed_domains") or []
            domain_err = _check_embed_domain(request, allowed_domains, session=bool(verified.get("session")))
            if domain_err:
                return domain_err

            request.state.embed_jwt = verified
            response = await call_next(request)
            if allowed_domains:
                # Browser-enforced counterpart to the domain check above —
                # deliberately NOT a blanket X-Frame-Options/CSP (these pages
                # are meant to be iframed on external domains, that's the
                # point of embedding); only set, and only frame-ancestors,
                # when this token actually carries a non-empty allowed_domains
                # list — matching the "unrestricted when not configured"
                # behavior _check_embed_domain already has.
                response.headers["Content-Security-Policy"] = f"frame-ancestors {' '.join(allowed_domains)}"
            return response

        except Exception as exc:  # JWTError and anything else
            logger.warning("JWT embed token rejected: %s", exc)
            return JSONResponse(
                status_code=403,
                content={"detail": "Invalid embed token"},
            )

    # ------------------------------------------------------------------
    # Legacy DB token path
    # ------------------------------------------------------------------
    async def _validate_db_token(
        self, request: Request, call_next, token: str, dashboard_id: Optional[str]
    ):
        from src.modules.charts.models import DashboardEmbed
        from src.db.session import get_async_session

        async with get_async_session() as db:
            query = select(DashboardEmbed).where(
                DashboardEmbed.embed_token == token,
                DashboardEmbed.is_active == True,  # noqa: E712
            )
            # Always filter by dashboard_id when we have one.
            if dashboard_id:
                query = query.where(DashboardEmbed.dashboard_id == dashboard_id)
            res = await db.execute(query)
            embed = res.scalar_one_or_none()
            if not embed:
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Invalid or inactive embed token"},
                )

            if embed.expires_at and isinstance(embed.expires_at, datetime):
                if embed.expires_at < datetime.utcnow():
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Embed token expired"},
                    )

            embed.access_count = (embed.access_count or 0) + 1
            embed.last_accessed_at = func.now()
            await db.flush()
            await db.commit()
            request.state.embed = embed

        return await call_next(request)


# ---------------------------------------------------------------------------
# Prometheus HTTP metrics
# ---------------------------------------------------------------------------

try:
    from prometheus_client import Counter as _PromCounter, Histogram as _PromHistogram

    _HTTP_REQUESTS_TOTAL = _PromCounter(
        "http_requests_total",
        "Total HTTP requests",
        ["method", "path", "status"],
    )
    _HTTP_REQUEST_DURATION_SECONDS = _PromHistogram(
        "http_request_duration_seconds",
        "HTTP request latency in seconds",
        ["method", "path"],
        buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30),
    )
    _PROMETHEUS_METRICS_ENABLED = True
except ImportError:
    _PROMETHEUS_METRICS_ENABLED = False

_METRICS_SKIP_PATHS = frozenset({"/metrics", "/health"})


def _route_template(request: Request) -> str:
    route = request.scope.get("route")
    if route is not None and getattr(route, "path", None):
        return route.path
    return request.url.path


class PrometheusMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        if not _PROMETHEUS_METRICS_ENABLED or request.url.path in _METRICS_SKIP_PATHS:
            return await call_next(request)

        start = time.perf_counter()
        response = await call_next(request)
        duration = time.perf_counter() - start

        method = request.method
        path = _route_template(request)
        status = str(response.status_code)

        _HTTP_REQUESTS_TOTAL.labels(method=method, path=path, status=status).inc()
        _HTTP_REQUEST_DURATION_SECONDS.labels(method=method, path=path).observe(duration)
        return response
