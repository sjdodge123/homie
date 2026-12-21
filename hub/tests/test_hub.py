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

from homie_hub import model
from homie_hub.server import Hub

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


class FakeMusicAssistant:
    """Enough of Music Assistant's WebSocket API to exercise the hub."""

    def __init__(self) -> None:
        self.house = make_house()
        self.calls: list[tuple[str, dict]] = []
        self.image_requests: list[dict] = []
        self.sockets: list[web.WebSocketResponse] = []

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
            await ws.send_json({"message_id": mid, "result": await self.answer(command, args)})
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
            new = queue_item("q9", "Stairwell Disco", "Velvet Hallway", provider="ytmusic--x")
            new["media_item"]["uri"] = args["media"]
            house["items"][args["queue_id"]].append(new)
            queue = next(q for q in house["queues"] if q["queue_id"] == args["queue_id"])
            queue["items"] += 1
            asyncio.get_running_loop().create_task(self.push("queue_items_updated", queue["queue_id"], queue))
        return None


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
    async def asyncSetUp(self) -> None:
        self.fake = FakeMusicAssistant()
        self.ma_server = TestServer(self.fake.app())
        await self.ma_server.start_server()
        self.fake.house["players"][0]["current_media"]["image_url"] = str(
            self.ma_server.make_url("/imageproxy/abc").with_query(size="512", fmt="jpg")
        )
        ui = Path(__file__).resolve().parent.parent.parent / "ui"
        self.hub = Hub(str(self.ma_server.make_url("")).rstrip("/"), TOKEN, ui, {"den display"})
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

    async def test_friendly_errors(self) -> None:
        screen = await self.screen()
        self.assertEqual((await screen.cmd("next"))["error"], "Tune in to a speaker first.")
        self.assertEqual((await screen.cmd("tuneIn", zone="gone"))["error"], "That speaker is not available.")
        self.assertEqual((await screen.cmd("tuneIn", zone="den"))["error"], "That speaker is not available.")
        self.assertFalse((await screen.cmd("selfDestruct"))["ok"])
        await screen.cmd("tuneIn", zone="house")
        self.assertEqual((await screen.cmd("play"))["error"], "Nothing to play yet. Pick something first.")
        self.assertFalse((await screen.cmd("playQueueItem", index=5))["ok"])

    async def test_voice_is_a_polite_not_yet(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.cmd("voiceStart")
        state = await screen.until(lambda s: s["voice"]["phase"] == "error")
        self.assertEqual(state["voice"]["owner"], screen.id)

    async def test_position_updates_only_on_a_jump(self) -> None:
        screen = await self.screen(zone="bar")
        await screen.until(lambda s: s["track"])
        await self.fake.push("queue_time_updated", "bar", 12.5)  # in step: no news
        await asyncio.sleep(0.3)
        self.assertAlmostEqual(screen.state["position"], 12.0, delta=0.01)
        await self.fake.push("queue_time_updated", "bar", 95.0)  # a seek
        await screen.until(lambda s: abs(s["position"] - 95.0) < 0.01)


class ModelTest(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
