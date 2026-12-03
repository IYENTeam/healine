import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from socket import AF_INET, SOCK_STREAM, socket

import httpx
import pytest
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from synthetic_sleep.server import TOOL, Trial, create_app

START = datetime(2026, 12, 3, 12, tzinfo=UTC)
EXPIRY = datetime(2026, 12, 3, 12, 15, tzinfo=UTC)


class TrialServer(uvicorn.Server):
    @property
    def ready(self) -> asyncio.Event:
        return self._ready

    def __init__(self, trial: Trial) -> None:
        super().__init__(uvicorn.Config(create_app(trial), log_level="warning", ws="none"))
        self._ready = asyncio.Event()

    async def startup(self, sockets: list[socket] | None = None) -> None:
        await super().startup(sockets=sockets)
        if self.started:
            self.ready.set()


@asynccontextmanager
async def run_trial(trial: Trial) -> AsyncIterator[str]:
    with socket(AF_INET, SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        server = TrialServer(trial)
        task = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            await asyncio.wait_for(server.ready.wait(), timeout=5)
            yield f"http://127.0.0.1:{listener.getsockname()[1]}"
        finally:
            server.should_exit = True
            await task


@pytest.mark.parametrize("end", ["revoke", "expire"])
async def test_consent_scope_and_end_in_same_mcp_session(end: str) -> None:
    now = START
    trial = Trial(expires_at=EXPIRY, now=lambda: now)
    async with (
        run_trial(trial) as url,
        httpx.AsyncClient(base_url=url, follow_redirects=True, trust_env=False) as owner,
        httpx.AsyncClient(headers={"Authorization": f"Bearer {trial.client_key}"}, trust_env=False) as agent,
    ):
        assert (await owner.get("/")).status_code == 401
        assert (await owner.post("/consent/approve", headers={"Origin": url})).status_code == 401
        page = await owner.get(f"/owner/{trial.owner_login}")
        assert page.status_code == 200
        assert (await owner.get(f"/owner/{trial.owner_login}")).status_code == 404
        for text in (
            "Healine 검증 에이전트",
            "내 수면 요약 (읽기 전용)",
            "최근 7일",
            "2026-12-03 12:15:00 UTC",
            "에이전트가 이미 받은 응답이나 대화 기록은 Healine에서 지울 수 없습니다.",
        ):
            assert text in page.text

        async with (
            streamable_http_client(f"{url}/mcp", http_client=agent) as (reader, writer, get_session_id),
            ClientSession(reader, writer) as session,
        ):
            await session.initialize()
            session_id = get_session_id()
            assert session_id is not None
            assert [tool.name for tool in (await session.list_tools()).tools] == [TOOL]
            assert (await session.call_tool(TOOL)).isError
            assert (await owner.post("/consent/approve", headers={"Origin": "https://example.org"})).status_code == 403
            assert "공유 중" in (await owner.post("/consent/approve", headers={"Origin": url})).text

            allowed = await session.call_tool(TOOL)
            assert not allowed.isError
            assert allowed.structuredContent == {
                "synthetic": True,
                "days": [
                    {"date": day, "total_sleep_minutes": minutes}
                    for day, minutes in zip(
                        (
                            "2026-11-27",
                            "2026-11-28",
                            "2026-11-29",
                            "2026-11-30",
                            "2026-12-01",
                            "2026-12-02",
                            "2026-12-03",
                        ),
                        (423, 438, 461, 397, 449, 472, 430),
                        strict=True,
                    )
                ],
            }
            for arguments in (
                {"user_id": "other"},
                {"start_date": "2026-11-26"},
                {"end_date": "2026-12-04"},
                {"raw": True},
            ):
                denied = await session.call_tool(TOOL, arguments)
                assert denied.isError
                assert denied.structuredContent is None
            assert (await session.call_tool("get_activity")).isError
            wrong_client = await owner.post("/mcp", headers={"Authorization": "Bearer wrong"})
            assert wrong_client.status_code == 401

            if end == "revoke":
                page = await owner.post("/consent/revoke", headers={"Origin": url})
                assert "연결 해제됨" in page.text
            else:
                now = EXPIRY
                assert "연결 만료됨" in (await owner.get("/")).text
            denied = await session.call_tool(TOOL)
            assert denied.isError
            assert denied.structuredContent is None
            assert get_session_id() == session_id
            assert (await owner.post("/consent/approve", headers={"Origin": url})).status_code == 409
