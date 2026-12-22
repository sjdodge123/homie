"""Tests for noticing music Homie did not start.

The players here are shaped like what Music Assistant 2.11 reports for a Cast
speaker (trimmed, with invented names): its own id as the active source while
it plays its own queue, the app's name while another app has the speaker.

Run from the hub folder:  python -m unittest discover -s tests
"""

from __future__ import annotations

import asyncio
import json
import unittest

from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestServer

from homie_hub import elsewhere

TOKEN = "test-token"
STAMP = 1_700_000_000.0


def speaker(player_id: str, name: str, **more) -> dict:
    return {
        "player_id": player_id, "type": "player", "name": name, "display_name": name,
        "available": True, "enabled": True, "hide_in_ui": False,
        "state": "idle", "playback_state": "idle",
        "active_source": player_id, "active_group": None, "synced_to": None,
        "source_list": [{"id": player_id, "name": "Music Assistant Queue", "passive": False}],
        "current_media": None, "elapsed_time": 0, "elapsed_time_last_updated": STAMP,
        **more,
    }


def app_source(app_id: str, name: str, *, pause=True, skip=True) -> dict:
    return {
        "id": app_id, "name": name, "passive": True, "is_input": False,
        "can_play_pause": pause, "can_seek": pause, "can_next_previous": skip,
    }


def casting(player_id: str, name: str, app_id: str, app: str, *, state="playing", media=None, **more) -> dict:
    """A speaker that another app is cast to."""
    base = speaker(player_id, name)
    return {
        **base,
        "state": state, "playback_state": state,
        "active_source": app_id,
        "source_list": [*base["source_list"], app_source(app_id, app)],
        "current_media": media,
        "elapsed_time": 41.5, "elapsed_time_last_updated": STAMP,
        **more,
    }


SONG = {
    "uri": "spotify:track:0000000000000000000000", "media_type": "track",
    "title": "Porchlight Samba", "artist": "Odette", "album": "Screen Door Summer",
    "image_url": "https://img.example/porchlight.jpg", "duration": 203,
    "queue_item_id": None, "source_id": None,
}


class ElsewhereTest(unittest.TestCase):
    def test_another_app_is_noticed_with_its_song(self) -> None:
        busy = elsewhere.elsewhere(casting("kitchen", "Kitchen speaker", "spotify", "Spotify", media=SONG))
        self.assertEqual(busy["app"], "Spotify")
        self.assertEqual(busy["appId"], "spotify")
        self.assertEqual(busy["kind"], "app")
        self.assertEqual(busy["playback"], "playing")
        self.assertEqual(busy["can"], {"pause": True, "skip": True})
        self.assertIsNone(busy["via"])
        self.assertEqual((busy["position"], busy["positionAt"]), (41.5, int(STAMP * 1000)))
        track = busy["track"]
        self.assertEqual((track["title"], track["artist"], track["album"]), ("Porchlight Samba", "Odette", "Screen Door Summer"))
        self.assertEqual((track["source"], track["duration"]), ("Spotify", 203))
        self.assertEqual(track["image"], "https://img.example/porchlight.jpg")
        self.assertTrue(track["id"].startswith("elsewhere:"))
        self.assertEqual(elsewhere.line(busy), "Spotify: Porchlight Samba, Odette")

    def test_homies_own_music_is_not_elsewhere(self) -> None:
        own = speaker("kitchen", "Kitchen speaker", state="playing", playback_state="playing",
                      current_media={"uri": "http://ma.example/flow/x", "title": "Kettle On", "queue_item_id": "q3"})
        self.assertIsNone(elsewhere.elsewhere(own))
        # A speaker playing another speaker's queue, or a group's.
        borrowed = dict(own, active_source="downstairs")
        self.assertIsNone(elsewhere.elsewhere(borrowed, ours={"downstairs"}))
        self.assertIsNotNone(elsewhere.elsewhere(borrowed))

    def test_a_quiet_speaker_is_not_busy(self) -> None:
        self.assertIsNone(elsewhere.elsewhere(None))
        self.assertIsNone(elsewhere.elsewhere(speaker("den", "Den speaker")))
        # An app left open with nothing playing in it.
        idle = casting("den", "Den speaker", "spotify", "Spotify", state="idle")
        self.assertIsNone(elsewhere.elsewhere(idle))
        self.assertIsNone(elsewhere.elsewhere(speaker("den", "Den speaker", active_source=None, state="playing")))

    def test_paused_elsewhere_still_counts(self) -> None:
        busy = elsewhere.elsewhere(casting("kitchen", "Kitchen speaker", "pandora", "Pandora", state="paused", media=SONG))
        self.assertEqual((busy["app"], busy["playback"]), ("Pandora", "paused"))
        self.assertEqual(elsewhere.line(busy), "Pandora: Porchlight Samba, Odette (paused)")

    def test_an_app_that_says_nothing_about_its_song(self) -> None:
        silent = casting("tv", "Den screen", "netflix", "Netflix", media={"uri": "x", "title": None})
        silent["source_list"][-1].update(can_play_pause=False, can_next_previous=False)
        busy = elsewhere.elsewhere(silent)
        self.assertEqual(busy["app"], "Netflix")
        self.assertIsNone(busy["track"])
        self.assertEqual(busy["can"], {"pause": False, "skip": False})
        self.assertEqual(elsewhere.line(busy), "Netflix")

    def test_only_the_state_alias_is_enough(self) -> None:
        # Older servers send "state" alone; newer ones both names.
        player = casting("kitchen", "Kitchen speaker", "spotify", "Spotify", media=SONG)
        del player["playback_state"]
        self.assertEqual(elsewhere.elsewhere(player)["playback"], "playing")

    def test_names(self) -> None:
        self.assertEqual(elsewhere.app_name("spotify", {"name": "Spotify"}), "Spotify")
        self.assertEqual(elsewhere.app_name("tidal", {"name": "TIDAL"}), "TIDAL")
        self.assertEqual(elsewhere.app_name("youtube_music"), "Youtube Music")
        self.assertEqual(elsewhere.app_name("tv"), "TV")
        self.assertEqual(elsewhere.app_name("unknown_app", {"name": "Unknown App"}), "Another app")
        self.assertEqual(elsewhere.app_name("somewhere://audio_source/1"), "Another source")

    def test_a_missing_source_entry_falls_back_to_the_id(self) -> None:
        player = casting("kitchen", "Kitchen speaker", "youtube_music", "YouTube Music", media=SONG)
        player["source_list"] = []
        busy = elsewhere.elsewhere(player)
        self.assertEqual((busy["app"], busy["kind"]), ("Youtube Music", "app"))
        self.assertEqual(busy["can"], {"pause": False, "skip": False})

    def test_inputs_and_sources_inside_music_assistant(self) -> None:
        line_in = casting("amp", "Den amplifier", "line_in", "Line-in", media=None)
        line_in["source_list"][-1].update(is_input=True, passive=False)
        self.assertEqual(elsewhere.elsewhere(line_in)["kind"], "input")
        receiver = casting("kitchen", "Kitchen speaker", "receiver--abc://audio_source/kitchen", "Spotify Connect", media=SONG)
        busy = elsewhere.elsewhere(receiver)
        self.assertEqual((busy["app"], busy["kind"]), ("Spotify Connect", "source"))

    def test_position_prefers_the_songs_own_clock(self) -> None:
        media = dict(SONG, elapsed_time=7.0, elapsed_time_last_updated=STAMP + 5)
        busy = elsewhere.elsewhere(casting("kitchen", "Kitchen speaker", "spotify", "Spotify", media=media))
        self.assertEqual((busy["position"], busy["positionAt"]), (7.0, int((STAMP + 5) * 1000)))

    def test_a_picture_that_is_not_a_web_address_is_left_out(self) -> None:
        media = dict(SONG, image_url="/local/cover.jpg")
        busy = elsewhere.elsewhere(casting("kitchen", "Kitchen speaker", "spotify", "Spotify", media=media))
        self.assertNotIn("image", busy["track"])

    def test_report_covers_the_house(self) -> None:
        group = casting("downstairs", "Downstairs", "spotify", "Spotify", media=SONG, type="group")
        member = casting("kitchen", "Kitchen speaker", "spotify", "Spotify", media=SONG, active_group="downstairs")
        players = {
            "downstairs": group,
            "kitchen": member,
            # Following a group that plays Homie's own queue.
            "hall": speaker("hall", "Hall speaker", state="playing", playback_state="playing", active_source="upstairs",
                            active_group="upstairs"),
            "upstairs": speaker("upstairs", "Upstairs", state="playing", playback_state="playing", type="group"),
            "den": speaker("den", "Den speaker"),
            "gone": casting("gone", "Portable speaker", "spotify", "Spotify", media=SONG, available=False),
        }
        found = elsewhere.report(players, {"upstairs": {}, "downstairs": {}})
        self.assertEqual(set(found), {"downstairs", "kitchen"})
        self.assertIsNone(found["downstairs"]["via"])
        self.assertEqual(found["kitchen"]["via"], "downstairs")
        # The same song gets the same id wherever it is heard.
        self.assertEqual(found["kitchen"]["track"]["id"], found["downstairs"]["track"]["id"])


class StandInMusicAssistant:
    """Enough of Music Assistant's WebSocket API to be listened to."""

    def __init__(self, players: list[dict]) -> None:
        self.players = players
        self.commands: list[str] = []
        self.sockets: list[web.WebSocketResponse] = []

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_get("/ws", self.handle)
        return app

    async def push(self, event: str, object_id: str, data) -> None:
        for ws in self.sockets:
            await ws.send_json({"event": event, "object_id": object_id, "data": data})

    async def handle(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        await ws.send_json({"server_version": "2.11.1", "schema_version": 133})
        self.sockets.append(ws)
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            data = json.loads(msg.data)
            mid, command, args = data["message_id"], data["command"], data.get("args") or {}
            if command == "auth":
                await ws.send_json({"message_id": mid, "result": {"authenticated": args.get("token") == TOKEN}})
                continue
            self.commands.append(command)
            result = {
                "players/all": self.players,
                "player_queues/all": [{"queue_id": p["player_id"]} for p in self.players],
            }.get(command)
            await ws.send_json({"message_id": mid, "result": result})
        self.sockets.remove(ws)
        return ws


class WatchTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.fake = StandInMusicAssistant([
            speaker("kitchen", "Kitchen speaker"),
            casting("den", "Den speaker", "pandora", "Pandora", media=SONG),
        ])
        self.server = TestServer(self.fake.app())
        await self.server.start_server()
        self.url = str(self.server.make_url("")).rstrip("/")
        self.said: list[str] = []

    async def asyncTearDown(self) -> None:
        await self.server.close()

    async def test_one_look_only_asks_and_never_commands(self) -> None:
        await elsewhere.watch(self.url, TOKEN, once=True, out=self.said.append)
        self.assertEqual(self.said, ["Den speaker: Pandora: Porchlight Samba, Odette"])
        self.assertEqual(self.fake.commands, ["players/all", "player_queues/all"])

    async def test_watching_says_when_something_changes(self) -> None:
        watching = asyncio.create_task(elsewhere.watch(self.url, TOKEN, out=self.said.append))
        try:
            await self._until(lambda: len(self.said) == 1)
            taken = casting("kitchen", "Kitchen speaker", "spotify", "Spotify", media=SONG)
            await self.fake.push("player_updated", "kitchen", taken)
            await self._until(lambda: len(self.said) == 3)
            self.assertEqual(self.said[1:], [
                "Den speaker: Pandora: Porchlight Samba, Odette",
                "Kitchen speaker: Spotify: Porchlight Samba, Odette",
            ])
            # The same news twice is said once.
            await self.fake.push("player_updated", "kitchen", taken)
            await self.fake.push("player_updated", "den", speaker("den", "Den speaker"))
            await self.fake.push("player_updated", "kitchen", speaker("kitchen", "Kitchen speaker"))
            await self._until(lambda: self.said[-1].endswith("none busy with anything else."))
            self.assertEqual(self.said[-1], "2 speakers, none busy with anything else.")
            self.assertEqual(self.fake.commands, ["players/all", "player_queues/all"])
        finally:
            watching.cancel()
            await asyncio.gather(watching, return_exceptions=True)

    async def _until(self, done) -> None:
        for _ in range(200):
            if done():
                return
            await asyncio.sleep(0.01)
        self.fail(f"gave up waiting; heard {self.said}")


if __name__ == "__main__":
    unittest.main()
