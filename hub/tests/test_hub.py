"""Tests for the hub, run against a stand-in for Music Assistant.

The stand-in speaks the same WebSocket protocol and returns data shaped like
what a real Music Assistant 2.11 server sends (trimmed, with invented names).

Run from the hub folder:  python -m unittest discover -s tests
"""

from __future__ import annotations

import asyncio
import json
import time
import unittest
from pathlib import Path

from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestClient, TestServer

from unittest import mock

from homie_hub import model, server
from homie_hub.cast import CastError
from homie_hub.firmware import FirmwareShelf
from homie_hub.server import Hub, SpeechToText, search_phrase

TOKEN = "test-token"
PICTURE_PIECES = [b"\xff\xd8" + bytes([n]) * 30000 for n in range(4)]
PICTURE = b"".join(PICTURE_PIECES)


def queue_item(qid: str, title: str, artist: str, *, provider="siriusxm", duration=200, genres=None) -> dict:
    return {
        "queue_id": "bar",
        "queue_item_id": qid,
        "name": f"{artist} - {title}",
        "duration": duration,
        "streamdetails": {"provider": provider},
        "media_item": {
            "name": title,
            "uri": f"{provider}://track/{qid}",
            "provider": provider,
            "media_type": "track",
            "duration": duration,
            "metadata": {"genres": genres, "images": None},
            "artists": [{"name": artist, "metadata": {"genres": None}}],
            "album": None,
        },
        "image": {"path": f"https://img.example/{qid}.jpg", "remotely_accessible": True},
    }


def make_house() -> dict:
    items = [
        queue_item("q0", "Porchlight Samba", "Odette", genres=["latin pop"]),
        queue_item("q1", "Left Sock Boogie", "The Laundry Day Parade"),
        queue_item("q2", "Tin Roof Lullaby", "Marlow Finch"),
        queue_item("q3", "Kettle On", "Biscuit Orchestra"),
    ]
    return {
        "items": {"bar": items, "house": []},
        "players": [
            {
                "player_id": "bar", "type": "player", "name": "Kitchen speaker", "display_name": "Kitchen speaker",
                "available": True, "enabled": True, "hide_in_ui": False, "state": "playing",
                "volume_level": 60, "group_volume": 60, "device_info": {"model": "Google Home Mini"},
                "current_media": {
                    "queue_item_id": "q0", "image_url": "http://ma.example/imageproxy/abc?size=512",
                    "palette": {"primary": [231, 212, 170]},
                },
            },
            {
                "player_id": "house", "type": "group", "name": "Downstairs", "display_name": "Downstairs",
                "available": True, "enabled": True, "hide_in_ui": False, "state": "idle",
                "volume_level": 53, "group_volume": 80, "device_info": {"model": "Google Cast Group"},
                "current_media": None,
            },
            {
                "player_id": "gone", "type": "player", "name": "Portable speaker", "display_name": "Portable speaker",
                "available": False, "enabled": True, "hide_in_ui": False, "state": "idle", "volume_level": 20,
            },
            {
                "player_id": "den", "type": "player", "name": "Den display", "display_name": "Den display",
                "available": True, "enabled": True, "hide_in_ui": False, "state": "idle", "volume_level": 30,
                "device_info": {"model": "Google Nest Hub"},
            },
        ],
        "queues": [
            {
                "queue_id": "bar", "state": "playing", "items": 4, "current_index": 0,
                "elapsed_time": 12.0, "elapsed_time_last_updated": time.time(), "current_item": items[0],
            },
            {
                "queue_id": "house", "state": "idle", "items": 0, "current_index": None,
                "elapsed_time": 0, "elapsed_time_last_updated": time.time(), "current_item": None,
            },
        ],
    }


class FakeCaster:
    """Stands in for the part of the hub that talks to Chromecast screens."""

    def __init__(self) -> None:
        self.available = False
        self.shown: dict[str, dict] = {}
        self.calls: list[tuple] = []
        self.busy: set[str] = set()

    async def start(self) -> bool:
        self.available = True
        return True

    async def close(self) -> None:
        self.available = False

    def displays(self) -> list[dict]:
        return [
            {"id": "tv", "name": "Den TV", "model": "Chromecast", "kind": "screen", "showing": self.shown.get("tv")},
            {"id": "hub", "name": "Hall display", "model": "Nest Hub", "kind": "screen", "showing": self.shown.get("hub")},
        ]

    async def show(self, display_id: str, base_url: str, zone: str | None = None, *, takeover: bool = False) -> dict:
        self.calls.append(("show", display_id, base_url, zone, takeover))
        if display_id in self.busy:
            raise CastError("Den TV is busy with Netflix.")
        self.shown[display_id] = {"zone": zone, "url": f"{base_url}/board.html"}
        return {"id": display_id, "name": "Den TV", "url": f"{base_url}/board.html", "zone": zone}

    async def stop_showing(self, display_id: str) -> bool:
        self.calls.append(("stop", display_id))
        return self.shown.pop(display_id, None) is not None

    async def tend(self) -> dict[str, str]:
        return {}


class Refused(Exception):
    """The pretend Music Assistant says no to a command."""


class FakeMusicAssistant:
    """Enough of Music Assistant's WebSocket API to exercise the hub."""

    def __init__(self) -> None:
        self.house = make_house()
        self.calls: list[tuple[str, dict]] = []
        self.image_requests: list[dict] = []
        self.sockets: list[web.WebSocketResponse] = []
        # Ways for adding a song to go: slowly, not at all, or without the
        # song ever showing in the queue.
        self.add_delay = 0.0
        self.add_refused = False
        self.add_unseen = False

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_get("/ws", self.handle)
        app.router.add_get("/imageproxy/{key}", self.handle_image)
        return app

    async def handle_image(self, request: web.Request) -> web.StreamResponse:
        self.image_requests.append(dict(request.query))
        # Sent in several pieces, as a real picture arrives over a network.
        response = web.StreamResponse(headers={"Content-Type": "image/jpeg"})
        await response.prepare(request)
        for piece in PICTURE_PIECES:
            await response.write(piece)
            await asyncio.sleep(0.01)
        await response.write_eof()
        return response

    async def push(self, event: str, object_id: str, data) -> None:
        for ws in self.sockets:
            await ws.send_json({"event": event, "object_id": object_id, "data": data})

    async def handle(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        await ws.send_json({"server_version": "2.11.1", "schema_version": 133})
        self.sockets.append(ws)
        authed = False
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            data = json.loads(msg.data)
            mid, command, args = data["message_id"], data["command"], data.get("args") or {}
            if command == "auth":
                authed = args.get("token") == TOKEN
                await ws.send_json({"message_id": mid, "result": {"authenticated": authed}})
                continue
            if not authed:
                await ws.send_json({"message_id": mid, "error_code": 20, "details": "Authentication required"})
                continue
            self.calls.append((command, args))
            try:
                result = await self.answer(command, args)
            except Refused as err:
                await ws.send_json({"message_id": mid, "error_code": 999, "details": str(err)})
                continue
            await ws.send_json({"message_id": mid, "result": result})
        self.sockets.remove(ws)
        return ws

    async def answer(self, command: str, args: dict):
        house = self.house
        if command == "players/all":
            return house["players"]
        if command == "player_queues/all":
            return house["queues"]
        if command == "player_queues/items":
            return house["items"][args["queue_id"]][args.get("offset", 0):][: args.get("limit", 100)]
        if command == "music/radios/library_items":
            return [{"uri": "library://radio/1", "name": "Slow Morning Radio", "provider": "library",
                     "provider_mappings": [{"provider_domain": "siriusxm"}]}]
        if command == "music/playlists/library_items":
            return [{"uri": "library://playlist/17", "name": "Party Starter", "provider": "library",
                     "provider_mappings": [{"provider_domain": "pandora"}]}]
        if command == "music/search":
            return {
                "tracks": [{"uri": "ytmusic--x://track/abc", "name": "Stairwell Disco", "provider": "ytmusic--x",
                            "media_type": "track", "duration": 228, "artists": [{"name": "Velvet Hallway"}],
                            "metadata": {"genres": ["nu-disco"]}}],
                "radio": [{"uri": "siriusxm://radio/9", "name": "Disco Channel", "provider": "siriusxm",
                           "media_type": "radio"}],
            }
        if command == "players/cmd/volume_set":
            player = next(p for p in house["players"] if p["player_id"] == args["player_id"])
            player["volume_level"] = args["volume_level"]
            asyncio.get_running_loop().create_task(self.push("player_updated", player["player_id"], player))
        if command == "player_queues/next":
            queue = house["queues"][0]
            queue["current_index"] += 1
            queue["current_item"] = house["items"]["bar"][queue["current_index"]]
            queue["elapsed_time"], queue["elapsed_time_last_updated"] = 0, time.time()
            house["players"][0]["current_media"] = None
            asyncio.get_running_loop().create_task(self.push("queue_updated", "bar", queue))
        if command == "player_queues/play_media":
            if self.add_delay:
                await asyncio.sleep(self.add_delay)
            if self.add_refused:
                raise Refused("no such song")
            if self.add_unseen:
                return None
            new = queue_item("q9", "Stairwell Disco", "Velvet Hallway", provider="ytmusic--x")
            new["media_item"]["uri"] = args["media"]
            house["items"][args["queue_id"]].append(new)
            queue = next(q for q in house["queues"] if q["queue_id"] == args["queue_id"])
            queue["items"] += 1
            asyncio.get_running_loop().create_task(self.push("queue_items_updated", queue["queue_id"], queue))
        return None


class FakeSpeechToText:
    """Answers the common transcription request with whatever it is told to."""

    def __init__(self) -> None:
        self.heard = "Play Stairwell Disco."
        self.status = 200
        self.requests: list[dict] = []

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_post("/v1/audio/transcriptions", self.handle)
        return app

    async def handle(self, request: web.Request) -> web.Response:
        form = await request.post()
        clip = form["file"]
        self.requests.append({
            "model": form.get("model"), "language": form.get("language"), "filename": clip.filename,
            "type": clip.content_type, "bytes": len(clip.file.read()), "auth": request.headers.get("Authorization"),
        })
        if self.status != 200:
            return web.json_response({"detail": "broken"}, status=self.status)
        return web.json_response({"text": self.heard})


class ScreenClient:
    """A screen as the hub sees one: a WebSocket that says hello."""

    def __init__(self, ws) -> None:
        self.ws = ws
        self.state: dict | None = None
        self.replies: dict[int, dict] = {}
        self.id = None
        self._next = 0

    async def hello(self, **fields) -> None:
        await self.ws.send_json({"t": "hello", **fields})
        while self.id is None or self.state is None:
            await self.read()

    async def read(self, timeout: float = 2.0) -> dict:
        msg = await self.ws.receive_json(timeout=timeout)
        if msg["t"] == "welcome":
            self.id = msg["id"]
        elif msg["t"] == "state":
            self.state = msg["state"]
        elif msg["t"] == "reply":
            self.replies[msg["id"]] = msg
        return msg

    async def cmd(self, name: str, **args) -> dict:
        self._next += 1
        mid = self._next
        await self.ws.send_json({"t": "cmd", "id": mid, "name": name, "args": args})
        while mid not in self.replies:
            await self.read()
        return self.replies[mid]

    async def until(self, test, timeout: float = 3.0) -> dict:
        deadline = time.time() + timeout
        while not (self.state and test(self.state)):
            remaining = deadline - time.time()
            if remaining <= 0:
                raise AssertionError(f"state never matched; last state: {json.dumps(self.state)[:600]}")
            try:
                await self.read(timeout=remaining)
            except asyncio.TimeoutError:
                pass
        return self.state


class HubTest(unittest.IsolatedAsyncioTestCase):
    def stt(self):
        return self._stt

    async def asyncSetUp(self) -> None:
        self.fake = FakeMusicAssistant()
        self.ma_server = TestServer(self.fake.app())
        await self.ma_server.start_server()
        self.fake.house["players"][0]["current_media"]["image_url"] = str(
            self.ma_server.make_url("/imageproxy/abc").with_query(size="512", fmt="jpg")
        )
        ui = Path(__file__).resolve().parent.parent.parent / "ui"
        self.speech = FakeSpeechToText()
        self.stt_server = TestServer(self.speech.app())
        await self.stt_server.start_server()
        self._stt = SpeechToText(url=str(self.stt_server.make_url("")).rstrip("/"), model="test-model", language="en")
        self.caster = FakeCaster()
        self.hub = Hub(
            str(self.ma_server.make_url("")).rstrip("/"), TOKEN, ui, {"den display"}, self.stt(),
            caster=self.caster, cast_url="http://192.0.2.10:8380",
        )
        self.client = TestClient(TestServer(self.hub.app()))
        await self.client.start_server()
        for _ in range(100):
            if self.hub.players:
                break
            await asyncio.sleep(0.02)
        self.screens: list[ScreenClient] = []

    async def asyncTearDown(self) -> None:
        for screen in self.screens:
            await screen.ws.close()
        await self.client.close()
        await self.ma_server.close()
        await self.stt_server.close()

    async def screen(self, **hello) -> ScreenClient:
        ws = await self.client.ws_connect("/homie/ws")
        screen = ScreenClient(ws)
        self.screens.append(screen)
        await screen.hello(**{"kind": "panel", "label": "Test panel", "name": None, "zone": None, **hello})
        return screen

    async def test_health_and_pages(self) -> None:
        health = await (await self.client.get("/homie/health")).json()
        self.assertTrue(health["ok"])
        self.assertTrue(health["musicAssistant"])
        page = await self.client.get("/panel.html")
        self.assertEqual(page.status, 200)
        self.assertEqual(page.headers["Cache-Control"], "no-cache")

    async def test_speakers_on_offer(self) -> None:
        screen = await self.screen()
        names = [z["name"] for z in screen.state["zones"]]
        # Groups first; the unavailable and the hidden speakers are left out.
        self.assertEqual(names, ["Downstairs", "Kitchen speaker"])
        self.assertIsNone(screen.state["zone"])
        self.assertEqual(screen.state["playback"], "stopped")
        bar = screen.state["zones"][1]
        self.assertEqual((bar["playback"], bar["title"]), ("playing", "Porchlight Samba"))

    async def test_tune_in_shows_the_music(self) -> None:
        screen = await self.screen()
        self.assertTrue((await screen.cmd("tuneIn", zone="bar"))["ok"])
        state = await screen.until(lambda s: s["zone"] and len(s["queue"]) == 3)
        track = state["track"]
        self.assertEqual((track["title"], track["artist"], track["source"]), ("Porchlight Samba", "Odette", "SiriusXM"))
        self.assertEqual(track["genres"], ["latin pop"])
        self.assertTrue(track["image"].startswith("/homie/art/"))
        self.assertIn("palette", track)
        self.assertEqual(state["playback"], "playing")
        self.assertEqual(state["volume"], 60)
        self.assertAlmostEqual(state["position"], 12.0, delta=0.01)
        self.assertLess(abs(state["positionAt"] - time.time() * 1000), 5000)
        self.assertEqual([t["title"] for t in state["queue"]], ["Left Sock Boogie", "Tin Roof Lullaby", "Kettle On"])
        self.assertEqual(state["queue"][0]["qid"], "q1")
        self.assertEqual(state["event"]["type"], "tuned")
        self.assertEqual([p["title"] for p in state["picks"]], ["Slow Morning Radio", "Party Starter"])
        self.assertEqual(state["picks"][0]["note"], "SiriusXM station")

    async def test_two_screens_share_a_speaker(self) -> None:
        panel = await self.screen(zone="bar")
        phone = await self.screen(kind="phone", label="Sam's phone", name="Sam", zone="bar")
        await phone.cmd("nudgeVolume", delta=5)
        for screen in (panel, phone):
            state = await screen.until(lambda s: s["volume"] == 65 and s["event"] and s["event"]["type"] == "volume")
            self.assertEqual(state["event"]["data"], {"dir": 1, "volume": 65, "by": "Sam"})
        self.assertEqual(panel.state["event"]["seq"], phone.state["event"]["seq"])
        self.assertIn(("players/cmd/volume_set", {"player_id": "bar", "volume_level": 65}), self.fake.calls)
        self.assertEqual(panel.state["zones"][1]["listeners"], 2)

    async def test_loud_reaction_and_group_volume(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.cmd("setVolume", volume=90)
        state = await screen.until(lambda s: s["event"] and s["event"]["type"] == "loud")
        self.assertEqual(state["event"]["data"]["volume"], 90)
        group = await self.screen(zone="house")
        self.assertEqual(group.state["volume"], 80)
        await group.cmd("setVolume", volume=70)
        self.assertIn(("players/cmd/group_volume", {"player_id": "house", "volume_level": 70}), self.fake.calls)

    async def test_skip_moves_the_queue(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: len(s["queue"]) == 3)
        self.assertTrue((await screen.cmd("next"))["ok"])
        state = await screen.until(lambda s: s["track"] and s["track"]["title"] == "Left Sock Boogie")
        await screen.until(lambda s: [t["title"] for t in s["queue"]] == ["Tin Roof Lullaby", "Kettle On"])
        self.assertEqual(state["event"]["type"], "skip")
        self.assertNotIn("palette", state["track"])
        self.assertTrue(state["track"]["image"].startswith("/homie/art/"))

    async def test_artwork_comes_through_the_hub(self) -> None:
        screen = await self.screen(zone="bar")
        state = await screen.until(lambda s: s["track"] and s["track"].get("image"))
        for _ in range(2):  # the second time is answered from the hub's memory
            picture = await self.client.get(state["track"]["image"])
            self.assertEqual(picture.status, 200)
            self.assertEqual(picture.content_type, "image/jpeg")
            self.assertEqual(await picture.read(), PICTURE)  # all of it, not just the first piece
            self.assertIn("max-age", picture.headers["Cache-Control"])
        # Asked for once, and for a small picture.
        self.assertEqual(self.fake.image_requests, [{"size": "256", "fmt": "jpg"}])
        # The hub only fetches addresses it handed out itself.
        self.assertEqual((await self.client.get("/homie/art/not-a-key")).status, 404)

    async def test_the_plain_address_suits_the_device(self) -> None:
        async def lands(agent: str) -> str:
            reply = await self.client.get("/", headers={"User-Agent": agent}, allow_redirects=False)
            self.assertEqual(reply.status, 302)
            return reply.headers["Location"]

        self.assertEqual(await lands("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile Safari/537.36"), "/phone.html")
        self.assertEqual(await lands("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1"), "/phone.html")
        self.assertEqual(await lands("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36"),
                         "/panel.html?pointer=1&fit=1")
        self.assertEqual(await lands(""), "/panel.html?pointer=1&fit=1")

    async def test_music_started_elsewhere_is_shown(self) -> None:
        screen = await self.screen(zone="bar")
        self.assertIsNone(screen.state["elsewhere"])
        self.assertNotIn("elsewhere", next(z for z in screen.state["zones"] if z["id"] == "bar"))
        # Somebody casts from another app to the kitchen speaker.
        kitchen = self.fake.house["players"][0]
        kitchen.update(
            state="playing", active_source="spotify",
            source_list=[{"id": "spotify", "name": "Spotify", "can_play_pause": True, "can_next_previous": True}],
            current_media={"title": "Borrowed Tune", "artist": "Someone Else", "image_url": "http://cdn.example/x.jpg",
                           "elapsed_time": 12, "elapsed_time_last_updated": time.time()},
        )
        await self.fake.push("player_updated", "bar", kitchen)
        state = await screen.until(lambda s: s["elsewhere"])
        self.assertEqual(state["elsewhere"]["app"], "Spotify")
        self.assertEqual(state["elsewhere"]["playback"], "playing")
        self.assertEqual(state["elsewhere"]["track"]["title"], "Borrowed Tune")
        self.assertEqual(state["elsewhere"]["can"], {"pause": True, "skip": True})
        # The picture comes through the hub, like every other.
        self.assertTrue(state["elsewhere"]["track"]["image"].startswith("/homie/art/"))
        in_list = next(z for z in state["zones"] if z["id"] == "bar")["elsewhere"]
        self.assertEqual(in_list, {"app": "Spotify", "playback": "playing", "title": "Borrowed Tune"})
        # A screen on another speaker sees it in the list, not as its own.
        other = await self.screen(zone="house")
        self.assertIsNone(other.state["elsewhere"])
        self.assertEqual(next(z for z in other.state["zones"] if z["id"] == "bar")["elsewhere"]["app"], "Spotify")
        # The app lets go: back to Homie's own.
        kitchen.update(state="idle", active_source="bar", current_media=None)
        await self.fake.push("player_updated", "bar", kitchen)
        state = await screen.until(lambda s: s["elsewhere"] is None)
        self.assertNotIn("elsewhere", next(z for z in state["zones"] if z["id"] == "bar"))

    async def test_the_board_goes_on_a_screen_and_comes_off(self) -> None:
        screen = await self.screen(zone="bar")
        self.assertEqual([d["name"] for d in screen.state["displays"]], ["Den TV", "Hall display"])
        self.assertIsNone(screen.state["displays"][0]["showing"])
        reply = await screen.cmd("showBoard", display="tv")
        self.assertEqual(reply["result"], {"name": "Den TV", "zone": "bar"})
        # Follows the asker's speaker, at the address a Chromecast can open, and never takes a screen over.
        self.assertEqual(self.caster.calls[-1], ("show", "tv", "http://192.0.2.10:8380", "bar", False))
        state = await screen.until(lambda s: s["displays"][0]["showing"])
        self.assertEqual(state["displays"][0]["showing"]["zone"], "bar")
        # Another speaker can be named, but not one that does not exist.
        self.assertTrue((await screen.cmd("showBoard", display="hub", zone="house"))["ok"])
        self.assertEqual(self.caster.calls[-1][3], "house")
        self.assertEqual((await screen.cmd("showBoard", display="hub", zone="nowhere"))["error"], "That speaker is not available.")
        # A busy screen is refused with the reason, and left alone.
        self.caster.busy.add("tv")
        self.assertEqual((await screen.cmd("showBoard", display="tv"))["error"], "Den TV is busy with Netflix.")
        self.caster.busy.clear()
        self.assertEqual((await screen.cmd("stopBoard", display="tv"))["result"], {"stopped": True})
        state = await screen.until(lambda s: s["displays"][0]["showing"] is None)
        self.assertEqual((await screen.cmd("stopBoard", display="tv"))["result"], {"stopped": False})

    async def test_a_hub_that_does_not_cast_says_so(self) -> None:
        self.hub.caster = None
        screen = await self.screen(zone="bar")
        self.assertEqual(screen.state["displays"], [])
        self.assertEqual((await screen.cmd("showBoard", display="tv"))["error"], "Casting is not set up on this hub.")

    async def test_guest_search_and_add(self) -> None:
        phone = await self.screen(kind="phone", label="Priya's phone", name="Priya", zone="bar")
        found = await phone.cmd("search", text="disco")
        self.assertTrue(found["ok"])
        titles = [(t["title"], t["artist"], t["source"]) for t in found["result"]]
        self.assertEqual(titles[0], ("Stairwell Disco", "Velvet Hallway", "YouTube Music"))
        self.assertEqual(titles[1], ("Disco Channel", "Station", "SiriusXM"))
        self.assertTrue((await phone.cmd("enqueue", track=found["result"][0]))["ok"])
        state = await phone.until(lambda s: len(s["queue"]) == 4)
        self.assertEqual(state["queue"][-1]["addedBy"], "Priya")
        self.assertEqual(state["event"]["type"], "added")
        self.assertEqual(state["event"]["data"]["by"], "Priya")
        call = next(args for name, args in self.fake.calls if name == "player_queues/play_media")
        self.assertEqual(call, {"queue_id": "bar", "media": "ytmusic--x://track/abc", "option": "add"})
        # The event points at the new row, so a screen can show which it is.
        self.assertEqual(state["event"]["data"]["qid"], state["queue"][-1]["qid"])
        self.assertEqual(state["event"]["data"]["title"], "Stairwell Disco")

    async def test_a_panel_with_no_name_is_shown_its_new_row(self) -> None:
        panel = await self.screen(zone="bar")
        found = await panel.cmd("search", text="disco")
        self.assertTrue((await panel.cmd("enqueue", track=found["result"][0]))["ok"])
        state = await panel.until(lambda s: (s["event"] or {}).get("type") == "added")
        self.assertEqual(state["event"]["data"]["qid"], state["queue"][-1]["qid"])
        self.assertIsNone(state["event"]["data"]["by"])
        self.assertIsNone(state["queue"][-1]["addedBy"])

    async def test_a_second_press_does_not_add_the_song_twice(self) -> None:
        panel = await self.screen(zone="bar")
        found = await panel.cmd("search", text="disco")
        self.fake.add_delay = 0.4
        # The first press, sent without waiting for its answer.
        panel._next += 1
        first = panel._next
        await panel.ws.send_json({"t": "cmd", "id": first, "name": "enqueue", "args": {"track": found["result"][0]}})
        await asyncio.sleep(0.1)
        again = await panel.cmd("enqueue", track=found["result"][0])
        self.assertFalse(again["ok"])
        self.assertEqual(again["error"], "That one is already on its way.")
        while first not in panel.replies:
            await panel.read()
        self.assertTrue(panel.replies[first]["ok"])
        adds = [args for name, args in self.fake.calls if name == "player_queues/play_media"]
        self.assertEqual(len(adds), 1)
        # Once it has been answered, the same song may be added again.
        self.fake.add_delay = 0
        self.assertTrue((await panel.cmd("enqueue", track=found["result"][0]))["ok"])

    async def test_a_refused_add_says_so_and_adds_nothing(self) -> None:
        panel = await self.screen(zone="bar")
        found = await panel.cmd("search", text="disco")
        before = len(panel.state["queue"])
        self.fake.add_refused = True
        reply = await panel.cmd("enqueue", track=found["result"][0])
        self.assertFalse(reply["ok"])
        self.assertTrue(reply["error"])
        await asyncio.sleep(0.3)
        self.assertEqual(len(panel.state["queue"]), before)
        self.assertNotEqual((panel.state["event"] or {}).get("type"), "added")
        # A refusal does not leave the song marked as on its way.
        self.fake.add_refused = False
        self.assertTrue((await panel.cmd("enqueue", track=found["result"][0]))["ok"])

    async def test_an_add_whose_row_never_shows_is_still_said(self) -> None:
        panel = await self.screen(zone="bar")
        found = await panel.cmd("search", text="disco")
        self.fake.add_unseen = True
        with mock.patch.object(server, "ADDED_WAIT_SECONDS", 0.2):
            self.assertTrue((await panel.cmd("enqueue", track=found["result"][0]))["ok"])
            state = await panel.until(lambda s: (s["event"] or {}).get("type") == "added")
        self.assertIsNone(state["event"]["data"]["qid"])
        self.assertEqual(state["event"]["data"]["title"], "Stairwell Disco")

    async def test_starting_shows_until_the_music_begins(self) -> None:
        screen = await self.screen(zone="house")
        await screen.until(lambda s: s["picks"])
        self.assertIsNone(screen.state["starting"])
        self.assertTrue((await screen.cmd("playPick", id="library://playlist/17"))["ok"])
        state = await screen.until(lambda s: s["starting"])
        self.assertEqual(state["starting"]["title"], "Party Starter")
        self.assertLess(abs(state["starting"]["at"] - time.time() * 1000), 5000)
        # The speaker wakes and the stream begins: the mark goes away.
        queue = self.fake.house["queues"][1]
        queue.update(state="playing", items=1, current_index=0, current_item=queue_item("p0", "Opening Song", "A Band"))
        await self.fake.push("queue_updated", "house", queue)
        state = await screen.until(lambda s: s["starting"] is None and s["playback"] == "playing")
        self.assertEqual(state["track"]["title"], "Opening Song")

    def moved_on(self, index: int, elapsed: float = 0) -> dict:
        """The kitchen speaker's queue, now on another of its songs."""
        queue = self.fake.house["queues"][0]
        queue.update(
            current_index=index, current_item=self.fake.house["items"]["bar"][index],
            elapsed_time=elapsed, elapsed_time_last_updated=time.time(),
        )
        return queue

    async def test_a_song_dropped_unheard_is_announced(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: len(s["queue"]) == 3)
        # The next song comes up, and is passed over before any of it plays.
        await self.fake.push("queue_updated", "bar", self.moved_on(1))
        await screen.until(lambda s: s["track"]["title"] == "Left Sock Boogie")
        await self.fake.push("queue_updated", "bar", self.moved_on(2))
        state = await screen.until(lambda s: s["event"] and s["event"]["type"] == "unplayable")
        self.assertEqual(state["event"]["data"], {"title": "Left Sock Boogie"})
        self.assertEqual(state["track"]["title"], "Tin Roof Lullaby")
        # One that played for a while and then ended is not news.
        seq = state["event"]["seq"]
        await self.fake.push("queue_time_updated", "bar", 2.0)
        await self.fake.push("queue_updated", "bar", self.moved_on(3))
        state = await screen.until(lambda s: s["track"]["title"] == "Kettle On")
        await asyncio.sleep(0.2)
        self.assertEqual(screen.state["event"]["seq"], seq)

    async def test_a_skip_from_a_screen_is_not_unplayable(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: len(s["queue"]) == 3)
        await self.fake.push("queue_updated", "bar", self.moved_on(1))
        await screen.until(lambda s: s["track"]["title"] == "Left Sock Boogie")
        self.assertTrue((await screen.cmd("next"))["ok"])
        state = await screen.until(lambda s: s["track"]["title"] == "Tin Roof Lullaby" and s["event"]["type"] == "skip")
        self.assertEqual(self.hub._unplayable_said, {})

    async def test_asking_for_a_song_that_will_not_play(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: len(s["queue"]) == 3)
        self.assertTrue((await screen.cmd("playQueueItem", index=1))["ok"])
        state = await screen.until(lambda s: s["starting"])
        self.assertEqual(state["starting"]["title"], "Tin Roof Lullaby")
        # The song already on carries on for a moment: still starting.
        await self.fake.push("queue_updated", "bar", self.moved_on(0, 14.0))
        await asyncio.sleep(0.2)
        self.assertIsNotNone(screen.state["starting"])
        # Then a different song comes on: the one asked for was passed over.
        await self.fake.push("queue_updated", "bar", self.moved_on(3))
        state = await screen.until(lambda s: s["starting"] is None and s["event"]["type"] == "unplayable")
        self.assertEqual(state["event"]["data"], {"title": "Tin Roof Lullaby"})
        self.assertEqual(state["track"]["title"], "Kettle On")

    async def test_asking_for_a_song_that_plays(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: len(s["queue"]) == 3)
        self.assertTrue((await screen.cmd("playQueueItem", index=1))["ok"])
        await screen.until(lambda s: s["starting"])
        await self.fake.push("queue_updated", "bar", self.moved_on(2))
        state = await screen.until(lambda s: s["starting"] is None and s["track"]["title"] == "Tin Roof Lullaby")
        self.assertEqual(state["event"]["type"], "skip")
        self.assertEqual(self.hub._unplayable_said, {})

    async def test_a_song_marked_unavailable_leaves_the_queue(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: len(s["queue"]) == 3)
        self.fake.house["items"]["bar"][2]["available"] = False
        await self.fake.push("queue_items_updated", "bar", self.fake.house["queues"][0])
        state = await screen.until(lambda s: [t["title"] for t in s["queue"]] == ["Left Sock Boogie", "Kettle On"])
        state = await screen.until(lambda s: s["event"]["type"] == "unplayable")
        self.assertEqual(state["event"]["data"], {"title": "Tin Roof Lullaby"})

    async def test_friendly_errors(self) -> None:
        screen = await self.screen()
        self.assertEqual((await screen.cmd("next"))["error"], "Tune in to a speaker first.")
        self.assertEqual((await screen.cmd("tuneIn", zone="gone"))["error"], "That speaker is not available.")
        self.assertEqual((await screen.cmd("tuneIn", zone="den"))["error"], "That speaker is not available.")
        self.assertFalse((await screen.cmd("selfDestruct"))["ok"])
        await screen.cmd("tuneIn", zone="house")
        self.assertEqual((await screen.cmd("play"))["error"], "Nothing to play yet. Pick something first.")
        self.assertFalse((await screen.cmd("playQueueItem", index=5))["ok"])

    async def speak(self, screen: ScreenClient, audio: bytes = b"\x1aE\xdf\xa3 pretend webm", kind: str = "audio/webm"):
        return await self.client.post(f"/homie/voice/{screen.id}", data=audio, headers={"Content-Type": kind})

    async def test_voice_search_end_to_end(self) -> None:
        panel = await self.screen(zone="bar")
        other = await self.screen(label="Second panel", zone="bar")
        self.assertEqual(panel.state["volume"], 60)

        self.assertTrue((await panel.cmd("voiceStart"))["ok"])
        for screen in (panel, other):
            state = await screen.until(lambda s: s["voice"]["phase"] == "listening" and s["ducked"])
            # People still see the level they set; the speaker is really lower.
            self.assertEqual((state["volume"], state["outputVolume"]), (60, 18))
            self.assertEqual(state["voice"]["owner"], panel.id)
            self.assertEqual(state["event"]["type"], "voice")
        self.assertIn(("players/cmd/volume_set", {"player_id": "bar", "volume_level": 18}), self.fake.calls)

        reply = await self.speak(panel)
        self.assertEqual(await reply.json(), {"ok": True, "text": "Stairwell Disco", "results": 2})
        sent = self.speech.requests[0]
        self.assertEqual((sent["model"], sent["language"], sent["filename"], sent["type"]),
                         ("test-model", "en", "clip.webm", "audio/webm"))
        state = await panel.until(lambda s: s["voice"]["phase"] == "results")
        self.assertEqual(state["voice"]["text"], "Stairwell Disco")
        self.assertEqual(state["voice"]["results"][0]["title"], "Stairwell Disco")
        # The music is back up as soon as the talking is over.
        state = await panel.until(lambda s: not s["ducked"] and s["outputVolume"] == 60)
        search = next(args for name, args in self.fake.calls if name == "music/search")
        self.assertEqual(search["search_query"], "Stairwell Disco")

        self.assertTrue((await panel.cmd("voicePick", index=0))["ok"])
        state = await panel.until(lambda s: s["voice"]["phase"] == "off" and len(s["queue"]) == 4)
        self.assertEqual(state["queue"][-1]["title"], "Stairwell Disco")

    async def test_voice_cancel_restores_the_volume(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.cmd("voiceStart")
        await screen.until(lambda s: s["ducked"])
        await screen.cmd("nudgeVolume", delta=10)  # a wish made while lowered
        await screen.until(lambda s: s["volume"] == 70 and s["outputVolume"] == 18)
        await screen.cmd("voiceCancel")
        state = await screen.until(lambda s: not s["ducked"] and s["voice"]["phase"] == "off")
        self.assertEqual((state["volume"], state["outputVolume"]), (70, 70))

    async def test_voice_nothing_heard_and_failures(self) -> None:
        screen = await self.screen(zone="bar")
        self.speech.heard = "  "
        await screen.cmd("voiceStart")
        await screen.until(lambda s: s["voice"]["phase"] == "listening")
        await self.speak(screen)
        state = await screen.until(lambda s: s["voice"]["phase"] == "error")
        self.assertIn("didn't catch that", state["voice"]["text"])
        await screen.until(lambda s: not s["ducked"])

        await screen.until(lambda s: s["voice"]["phase"] == "off", timeout=5)
        self.speech.status = 500
        await screen.cmd("voiceStart")
        await screen.until(lambda s: s["voice"]["phase"] == "listening")
        self.assertEqual((await self.speak(screen)).status, 502)
        state = await screen.until(lambda s: s["voice"]["phase"] == "error" and not s["ducked"])
        self.assertIn("couldn't work out", state["voice"]["text"])

    async def test_voice_only_for_the_screen_that_asked(self) -> None:
        panel = await self.screen(zone="bar")
        other = await self.screen(label="Second panel", zone="bar")
        self.assertEqual((await self.speak(panel)).status, 409)  # not listening
        await panel.cmd("voiceStart")
        await panel.until(lambda s: s["voice"]["phase"] == "listening")
        self.assertEqual((await other.cmd("voiceStart"))["error"], "Homie is already listening to someone else.")
        self.assertEqual((await self.speak(other)).status, 409)
        # If the screen that asked goes away, the music must come back up.
        await panel.ws.close()
        await other.until(lambda s: not s["ducked"] and s["voice"]["phase"] == "off")
        self.assertEqual(other.state["outputVolume"], 60)

    async def test_position_updates_only_on_a_jump(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: s["track"])
        await self.fake.push("queue_time_updated", "bar", 12.5)  # in step: no news
        await asyncio.sleep(0.3)
        self.assertAlmostEqual(screen.state["position"], 12.0, delta=0.01)
        await self.fake.push("queue_time_updated", "bar", 95.0)  # a seek
        await screen.until(lambda s: abs(s["position"] - 95.0) < 0.01)


class NoSpeechToTextTest(HubTest):
    """A hub with no speech-to-text server says so politely."""

    def stt(self):
        return None

    async def test_voice_search_end_to_end(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.cmd("voiceStart")
        state = await screen.until(lambda s: s["voice"]["phase"] == "error")
        self.assertIn("isn't set up", state["voice"]["text"])
        self.assertFalse(state["ducked"])
        self.assertEqual((await self.speak(screen)).status, 409)
        self.assertFalse((await (await self.client.get("/homie/health")).json())["voice"])

    test_voice_cancel_restores_the_volume = None
    test_voice_nothing_heard_and_failures = None
    test_voice_only_for_the_screen_that_asked = None


class ModelTest(unittest.TestCase):
    def test_search_phrase(self) -> None:
        self.assertEqual(search_phrase(" Play Stairwell Disco. "), "Stairwell Disco")
        self.assertEqual(search_phrase("Can you play some jazz?"), "some jazz")
        self.assertEqual(search_phrase("Player One soundtrack"), "Player One soundtrack")
        self.assertEqual(search_phrase("search for the Cushion Kings"), "the Cushion Kings")
        self.assertEqual(search_phrase("..."), "")

    def test_idle_queue_with_a_song_left_is_paused(self) -> None:
        item = queue_item("q0", "Song", "Artist", duration=171)
        self.assertEqual(model.playback({"state": "idle", "current_item": item, "elapsed_time": 40}, None), "paused")
        self.assertEqual(model.playback({"state": "idle", "current_item": item, "elapsed_time": 170.6}, None), "stopped")
        self.assertEqual(model.playback({"state": "idle", "current_item": None}, None), "stopped")

    def test_source_names(self) -> None:
        self.assertEqual(model.source_name("pandora--jVC6kzZY"), "Pandora")
        self.assertEqual(model.source_name("some_new_service"), "Some New Service")
        self.assertEqual(model.source_name(None), "")

    def test_radio_station_shows_the_song_it_is_on(self) -> None:
        station = {
            "queue_item_id": "r1", "name": "8 - 80s on 8", "duration": 0,
            "media_item": {"name": "8 - 80s on 8", "media_type": "radio", "provider": "siriusxm",
                           "metadata": {"genres": ["Pop"]}},
        }
        plain = model.track_from_queue_item(station)
        self.assertEqual((plain["title"], plain["artist"]), ("8 - 80s on 8", ""))
        player = {"current_media": {"queue_item_id": "r1", "title": "Take On Me", "artist": "a-ha", "album": None}}
        live = model.track_from_queue_item(station, player)
        self.assertEqual((live["title"], live["artist"], live["album"]), ("Take On Me", "a-ha", "8 - 80s on 8"))
        self.assertEqual(live["genres"], ["Pop"])
        self.assertTrue(live["live"])
        # The next song on the same station is a different track to a screen.
        player["current_media"].update(title="Africa", artist="Toto")
        later = model.track_from_queue_item(station, player)
        self.assertNotEqual(live["id"], later["id"])
        self.assertTrue(later["id"].startswith("r1#"))

    def test_live_position_counts_from_when_the_song_came_on(self) -> None:
        station = {
            "queue_item_id": "r1", "name": "80s on 8", "duration": 0,
            "media_item": {"name": "80s on 8", "media_type": "radio", "provider": "siriusxm", "metadata": {}},
        }
        queue = {"state": "playing", "current_item": station, "elapsed_time": 429.0, "elapsed_time_last_updated": 2000.0}
        player = {"current_media": {"queue_item_id": "r1", "title": "Africa", "artist": "Toto",
                                    "duration": 0.0, "elapsed_time_last_updated": 1900.0}}
        state = model.zone_state(player, queue, [])
        self.assertEqual((state["position"], state["positionAt"]), (0, 1900000))
        self.assertTrue(state["track"]["live"])

    def test_title_falls_back_to_the_item_name(self) -> None:
        track = model.track_from_queue_item({"queue_item_id": "x", "name": "Neil Diamond - Cracklin' Rosie (70)"})
        self.assertEqual((track["artist"], track["title"]), ("Neil Diamond", "Cracklin' Rosie (70)"))
        self.assertEqual(track["genres"], [])


class FirmwareShelfTest(unittest.IsolatedAsyncioTestCase):
    """Publishing a build to the hub and fetching it back, as a panel would."""

    SYSTEM = "/nix/store/" + "a" * 32 + "-nixos-system-superbird-25.05"
    NARINFO = "a" * 32 + ".narinfo"
    NAR = "nar/" + "b" * 52 + ".nar.zst"

    async def asyncSetUp(self) -> None:
        import tempfile

        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name) / "firmware"
        await self.serve(FirmwareShelf(self.folder, "s3cret"))

    async def serve(self, shelf: FirmwareShelf) -> None:
        if getattr(self, "client", None):
            await self.client.close()
        app = web.Application()
        shelf.add_routes(app)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

    async def asyncTearDown(self) -> None:
        await self.client.close()
        self.tmp.cleanup()

    async def put(self, name: str, body: bytes, token: str | None = "s3cret") -> int:
        headers = {"Authorization": f"Bearer {token}"} if token is not None else {}
        return (await self.client.put(f"/homie/firmware/{name}", data=body, headers=headers)).status

    async def test_publish_then_fetch(self) -> None:
        self.assertEqual((await self.client.get("/homie/firmware/latest.json")).status, 404)
        latest = json.dumps({"version": "v9", "system": self.SYSTEM, "published": "now"}).encode()
        # A build cannot be named before its own entry has arrived.
        self.assertEqual(await self.put("latest.json", latest), 409)
        big = bytes(range(256)) * 4000
        self.assertEqual(await self.put("cache/" + self.NAR, big), 200)
        self.assertEqual(await self.put("cache/" + self.NARINFO, b"StorePath: x\n"), 200)
        self.assertEqual(await self.put("cache/nix-cache-info", b"StoreDir: /nix/store\n"), 200)
        self.assertEqual(await self.put("latest.json", latest), 200)
        got = await self.client.get("/homie/firmware/cache/" + self.NAR)
        self.assertEqual(await got.read(), big)
        self.assertEqual((await (await self.client.get("/homie/firmware/latest.json")).json())["version"], "v9")
        self.assertEqual((await self.client.head("/homie/firmware/cache/" + self.NARINFO)).status, 200)
        self.assertEqual((await self.client.head("/homie/firmware/cache/" + "c" * 32 + ".narinfo")).status, 404)
        # Nothing half-written is left behind.
        self.assertEqual([p.name for p in self.folder.rglob("*.part")], [])

    async def test_uploads_need_the_token(self) -> None:
        self.assertEqual(await self.put("cache/" + self.NARINFO, b"x", token=None), 401)
        self.assertEqual(await self.put("cache/" + self.NARINFO, b"x", token="wrong"), 401)
        self.assertFalse((self.folder / "cache" / self.NARINFO).exists())
        # A hub with no token takes nothing, whatever is presented.
        await self.serve(FirmwareShelf(self.folder, ""))
        self.assertEqual(await self.put("cache/" + self.NARINFO, b"x", token=""), 403)
        # The token may live in a file beside the builds, and is never served.
        (self.folder).mkdir(parents=True, exist_ok=True)
        (self.folder / "upload-token").write_text("from-a-file\n")
        self.assertEqual(await self.put("cache/" + self.NARINFO, b"x", token="from-a-file"), 200)
        self.assertEqual((await self.client.get("/homie/firmware/cache/upload-token")).status, 404)
        self.assertEqual((await self.client.get("/homie/firmware/upload-token")).status, 404)

    async def test_only_cache_files_are_taken(self) -> None:
        for name in ("cache/../upload-token", "cache/evil.sh", "cache/nar/../../x", "cache/" + "A" * 32 + ".narinfo",
                     "cache/nar/short.nar"):
            self.assertIn(await self.put(name, b"x"), (400, 404, 405), name)
        self.assertEqual(await self.put("latest.json", b"not json"), 400)
        bad = json.dumps({"version": "v9", "system": "/etc/passwd"}).encode()
        self.assertEqual(await self.put("latest.json", bad), 400)
        self.assertEqual(sorted(p.name for p in self.folder.rglob("*") if p.is_file()), [])

    async def test_the_installer_is_served_in_pieces(self) -> None:
        self.assertEqual((await self.client.get("/homie/firmware/installer/meta.json")).status, 404)
        image = bytes(range(256)) * 2048   # half a megabyte standing in for gigabytes
        self.assertEqual(await self.put("installer/rootfs.img", image, token="wrong"), 401)
        self.assertEqual(await self.put("installer/rootfs.img", image), 200)
        self.assertEqual(await self.put("installer/meta.json", b'{"steps": []}'), 200)
        self.assertEqual(await self.put("installer/boot/superbird.bootloader.img", b"boot"), 200)
        whole = await self.client.get("/homie/firmware/installer/rootfs.img")
        self.assertEqual(whole.status, 200)
        self.assertEqual(int(whole.headers["Content-Length"]), len(image))
        self.assertTrue(whole.headers.get("ETag") or whole.headers.get("Last-Modified"))
        self.assertEqual(await whole.read(), image)
        # A piece from the middle, as the browser asks for it.
        piece = await self.client.get("/homie/firmware/installer/rootfs.img", headers={"Range": "bytes=1000-4999"})
        self.assertEqual(piece.status, 206)
        self.assertEqual(piece.headers["Content-Range"], f"bytes 1000-4999/{len(image)}")
        self.assertEqual(await piece.read(), image[1000:5000])
        # Only an installer's own files, and never anything from elsewhere on the shelf.
        for name in ("installer/evil.sh", "installer/../upload-token", "installer/boot/../../latest.json", "installer/boot/x.txt"):
            self.assertIn(await self.put(name, b"x"), (400, 404, 405), name)
        self.assertEqual((await self.client.get("/homie/firmware/installer/upload-token")).status, 404)
        self.assertEqual((await self.client.get("/homie/firmware/installer/nothing.img")).status, 404)

    async def test_a_hub_with_no_shelf_offers_nothing(self) -> None:
        await self.serve(FirmwareShelf(None, "s3cret"))
        self.assertEqual((await self.client.get("/homie/firmware/latest.json")).status, 404)
        self.assertEqual(await self.put("cache/" + self.NARINFO, b"x"), 403)


if __name__ == "__main__":
    unittest.main()
