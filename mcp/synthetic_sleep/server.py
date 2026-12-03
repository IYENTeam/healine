"""IYEN-45: standalone loopback-only consent and MCP verification, never a production entry point."""

import argparse
import hmac
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from secrets import token_urlsafe

import uvicorn
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import HTMLResponse, PlainTextResponse, RedirectResponse, Response
from starlette.routing import Route
from starlette.types import Receive, Scope, Send

CLIENT = "Healine 검증 에이전트"
TOOL = "get_my_sleep_summary"
COOKIE = "iyen45_owner"
LOOPBACK = "127.0.0.1"
PAGE = Path(__file__).with_name("consent.html")
HEADERS = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
    ),
}


def matches(value: str, secret: str) -> bool:
    return hmac.compare_digest(value.encode(), secret.encode())


@dataclass
class Trial:
    expires_at: datetime
    now: Callable[[], datetime] = field(default=lambda: datetime.now(UTC))
    owner_login: str = field(default_factory=token_urlsafe)
    owner_session: str = field(default_factory=token_urlsafe)
    client_key: str = field(default_factory=token_urlsafe)
    owner_signed_in: bool = False
    approved: bool = False
    revoked: bool = False

    def status(self, at: datetime) -> str:
        if self.revoked:
            return "revoked"
        if at >= self.expires_at:
            return "expired"
        return "active" if self.approved else "pending"


def synthetic_summary(at: datetime) -> dict[str, object]:
    # The UTC date of lookup and the preceding six dates, inclusive.
    start = at.date() - timedelta(days=6)
    minutes = (423, 438, 461, 397, 449, 472, 430)
    return {
        "synthetic": True,
        "days": [
            {"date": (start + timedelta(days=i)).isoformat(), "total_sleep_minutes": total}
            for i, total in enumerate(minutes)
        ],
    }


def create_app(trial: Trial) -> Starlette:
    mcp = Server("healine-synthetic-sleep")

    @mcp.list_tools()
    async def tools() -> list[types.Tool]:
        return [
            types.Tool(
                name=TOOL,
                description="Read the consenting synthetic account's sleep totals for the most recent 7 UTC dates.",
                inputSchema={"type": "object", "properties": {}, "additionalProperties": False},
                annotations=types.ToolAnnotations(readOnlyHint=True),
            ),
        ]

    @mcp.call_tool()
    async def read_summary(name: str, arguments: dict[str, object]) -> dict[str, object]:
        if name != TOOL or arguments:
            raise ValueError("Only the most recent 7 days of your own synthetic sleep summary are supported.")
        # A session ID is not a grant. Check live state on every call, even within the same session.
        at = trial.now()
        if trial.status(at) != "active":
            raise PermissionError("Sleep sharing is not active.")
        return synthetic_summary(at)

    sessions = StreamableHTTPSessionManager(
        mcp,
        json_response=True,
        security_settings=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=[LOOPBACK, f"{LOOPBACK}:*"],
        ),
    )

    @asynccontextmanager
    async def lifespan(_app: Starlette) -> AsyncIterator[None]:
        async with sessions.run():
            yield

    class AgentEndpoint:
        async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
            request = Request(scope)
            auth = request.headers.get("authorization", "")
            if "origin" in request.headers or not matches(auth, f"Bearer {trial.client_key}"):
                denied = PlainTextResponse("Designated client required.", status_code=401, headers=HEADERS)
                await denied(scope, receive, send)
                return
            await sessions.handle_request(scope, receive, send)

    async def sign_in(request: Request) -> Response:
        if request.method != "GET":
            return Response(status_code=405, headers={**HEADERS, "Allow": "GET"})
        if trial.owner_signed_in or not matches(request.path_params["code"], trial.owner_login):
            return PlainTextResponse("Not found.", status_code=404, headers=HEADERS)
        trial.owner_signed_in = True
        response = RedirectResponse("/", status_code=303, headers=HEADERS)
        response.set_cookie(COOKIE, trial.owner_session, httponly=True, samesite="strict")
        return response

    async def consent(request: Request) -> Response:
        if not matches(request.cookies.get(COOKIE, ""), trial.owner_session):
            return PlainTextResponse("Open the synthetic owner link shown in the console.", 401, headers=HEADERS)

        state = trial.status(trial.now())
        if request.method == "POST":
            if request.headers.get("origin") != str(request.base_url).rstrip("/"):
                return PlainTextResponse("Same-origin request required.", 403, headers=HEADERS)
            action = request.path_params["action"]
            if action == "approve" and state == "pending":
                trial.approved = True
            elif action == "revoke" and state == "active":
                trial.revoked = True
            else:
                return PlainTextResponse("This trial no longer allows that action.", 409, headers=HEADERS)
            return RedirectResponse("/", status_code=303, headers=HEADERS)

        message, action_html = {
            "pending": (
                "동의 대기",
                '<form method="post" action="/consent/approve"><button>동의하고 연결</button></form>',
            ),
            "active": ("공유 중", '<form method="post" action="/consent/revoke"><button>연결 끊기</button></form>'),
            "revoked": ("연결 해제됨 · 새 조회가 차단됩니다.", ""),
            "expired": ("연결 만료됨 · 새 조회가 차단됩니다.", ""),
        }[state]
        expires = trial.expires_at.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")
        page = PAGE.read_text(encoding="utf-8")
        return HTMLResponse(
            page.replace("@@CLIENT@@", CLIENT)
            .replace("@@EXPIRES@@", expires)
            .replace("@@STATUS@@", message)
            .replace("@@ACTION@@", action_html),
            headers={**HEADERS, "Referrer-Policy": "same-origin"},
        )

    return Starlette(
        routes=[
            Route("/owner/{code}", sign_in),
            Route("/", consent),
            Route("/consent/{action}", consent, methods=["POST"]),
            Route("/mcp", AgentEndpoint(), methods=["GET", "POST", "DELETE"]),
        ],
        middleware=[Middleware(TrustedHostMiddleware, allowed_hosts=[LOOPBACK])],
        lifespan=lifespan,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    trial = Trial(expires_at=datetime.now(UTC) + timedelta(minutes=15))
    base = f"http://{LOOPBACK}:{args.port}"
    print(f"Synthetic owner (one-time link): {base}/owner/{trial.owner_login}", flush=True)
    print(f"Designated MCP client: {base}/mcp  (Bearer {trial.client_key})", flush=True)
    uvicorn.run(create_app(trial), host=LOOPBACK, port=args.port, access_log=False, proxy_headers=False)


if __name__ == "__main__":
    main()
