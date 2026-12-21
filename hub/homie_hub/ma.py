"""A small client for Music Assistant's WebSocket API.

Keeps one connection open, signs in with a long-lived token, sends commands
and hands every event to a callback. Reconnects by itself.
"""

from __future__ import annotations

import asyncio
import itertools
import json
import logging
from typing import Any, Awaitable, Callable

import aiohttp

log = logging.getLogger("homie.ma")

EventHandler = Callable[[str, str | None, Any], Awaitable[None]]


class MusicAssistantError(Exception):
    """Music Assistant refused a command."""


class MusicAssistant:
    def __init__(self, url: str, token: str, on_event: EventHandler, on_connected: Callable[[], Awaitable[None]]):
        self._ws_url = url.rstrip("/").replace("http", "ws", 1) + "/ws"
        self._token = token
        self._on_event = on_event
        self._on_connected = on_connected
        self._ws: aiohttp.ClientWebSocketResponse | None = None
        self._ids = itertools.count(1)
        self._waiting: dict[str, asyncio.Future] = {}
        self._partial: dict[str, list] = {}
        self.connected = False
        self.server_info: dict = {}

    async def run(self) -> None:
        """Connect and stay connected until cancelled."""
        delay = 1.0
        async with aiohttp.ClientSession() as session:
            while True:
                try:
                    await self._session(session)
                    delay = 1.0
                except asyncio.CancelledError:
                    raise
                except Exception as err:  # noqa: BLE001 - any failure means reconnect
                    log.warning("Music Assistant connection lost: %s", err)
                finally:
                    self.connected = False
                    self._fail_waiting("connection closed")
                await asyncio.sleep(delay)
                delay = min(delay * 2, 30.0)

    async def _session(self, session: aiohttp.ClientSession) -> None:
        async with session.ws_connect(self._ws_url, heartbeat=30, max_msg_size=0) as ws:
            self._ws = ws
            reader = asyncio.create_task(self._read(ws))
            try:
                result = await self.command("auth", token=self._token)
                if not (isinstance(result, dict) and result.get("authenticated", True)):
                    raise MusicAssistantError("Music Assistant did not accept the token")
                self.connected = True
                log.info("connected to Music Assistant at %s", self._ws_url)
                await self._on_connected()
                await reader
            finally:
                reader.cancel()
                self._ws = None

    async def _read(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except ValueError:
                continue
            if "event" in data:
                try:
                    await self._on_event(data["event"], data.get("object_id"), data.get("data"))
                except Exception:  # noqa: BLE001 - one bad event must not end the connection
                    log.exception("failed handling event %s", data.get("event"))
            elif "message_id" in data:
                self._resolve(data)
            elif "server_version" in data:
                self.server_info = data
        raise ConnectionError("Music Assistant closed the connection")

    def _resolve(self, data: dict) -> None:
        mid = str(data["message_id"])
        if data.get("partial"):
            # Long lists arrive in pieces, the last one without "partial".
            self._partial.setdefault(mid, []).extend(data.get("result") or [])
            return
        future = self._waiting.pop(mid, None)
        if future is None or future.done():
            self._partial.pop(mid, None)
            return
        if "error_code" in data or "error" in data:
            future.set_exception(MusicAssistantError(str(data.get("details") or data.get("error") or data.get("error_code"))))
            self._partial.pop(mid, None)
            return
        result = data.get("result")
        if mid in self._partial:
            result = self._partial.pop(mid) + (result or [])
        future.set_result(result)

    def _fail_waiting(self, reason: str) -> None:
        for future in self._waiting.values():
            if not future.done():
                future.set_exception(MusicAssistantError(reason))
        self._waiting.clear()
        self._partial.clear()

    async def command(self, name: str, timeout: float = 20.0, **args: Any) -> Any:
        """Send one command and wait for its answer."""
        ws = self._ws
        if ws is None or ws.closed:
            raise MusicAssistantError("not connected to Music Assistant")
        mid = str(next(self._ids))
        future: asyncio.Future = asyncio.get_running_loop().create_future()
        self._waiting[mid] = future
        await ws.send_json({"message_id": mid, "command": name, "args": args})
        try:
            return await asyncio.wait_for(future, timeout)
        finally:
            self._waiting.pop(mid, None)
