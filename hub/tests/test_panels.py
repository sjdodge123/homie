"""Tests for panels and their names: the book the hub keeps, and the hub itself.

The ids here are made up. A real panel works its id out from its own
hardware (firmware/panel/identity.sh); to the hub it is only a string.

Run from the hub folder:  python -m unittest discover -s tests
"""

from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer

from homie_hub import panels
from homie_hub.panels import PanelBook, PanelError
from homie_hub.server import Hub

from test_hub import TOKEN, FakeMusicAssistant, ScreenClient

WALL = "0a1b2c3d4e5f6071"
BAR = "8192a3b4c5d6e7f8"
SHED = "f0e1d2c3b4a59687"


class Clock:
    """A clock the test moves by hand, in milliseconds."""

    def __init__(self) -> None:
        self.now = 1_000_000

    def __call__(self) -> int:
        return self.now


class PanelBookTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name) / "state"
        self.clock = Clock()

    def book(self) -> PanelBook:
        return PanelBook(self.folder, self.clock)

    def names(self, book: PanelBook) -> dict[str, str]:
        return {row["id"]: row["name"] for row in book.listing({})}

    def test_each_new_panel_gets_a_name_of_its_own(self) -> None:
        book = self.book()
        for panel_id in (WALL, BAR, SHED):
            book.meet(panel_id)
        self.assertEqual(self.names(book), {WALL: "Panel 1", BAR: "Panel 2", SHED: "Panel 3"})
        # Meeting one again changes nothing.
        book.meet(BAR)
        self.assertEqual(book.name(BAR), "Panel 2")
        self.assertEqual(len(book), 3)

    def test_a_made_up_name_never_copies_one_in_use(self) -> None:
        book = self.book()
        book.meet(WALL)
        book.rename(WALL, "panel 1")      # somebody typed the hub's own kind of name
        book.meet(BAR)
        self.assertEqual(book.name(BAR), "Panel 2")
        book.forget(WALL)
        book.meet(SHED)                   # the lowest number that is free again
        self.assertEqual(book.name(SHED), "Panel 1")

    def test_rename(self) -> None:
        book = self.book()
        book.meet(WALL)
        book.meet(BAR)
        entry = book.rename(WALL, "  By the\tfront   door \n")
        self.assertEqual((entry["name"], entry["named"]), ("By the front door", True))
        with self.assertRaisesRegex(PanelError, "already called by the FRONT door"):
            book.rename(BAR, "by the FRONT door")
        # Its own name again, in other letters, is a change of letters.
        self.assertEqual(book.rename(WALL, "By The Front Door")["name"], "By The Front Door")
        self.assertEqual(len(book.rename(BAR, "x" * 200)["name"]), panels.NAME_MAX)
        with self.assertRaisesRegex(PanelError, "not one this hub knows"):
            book.rename(SHED, "Shed")

    def test_an_empty_name_puts_the_hubs_own_back(self) -> None:
        book = self.book()
        book.meet(WALL)
        book.meet(BAR)
        book.rename(BAR, "Bar")
        entry = book.rename(BAR, "   ")
        self.assertEqual((entry["name"], entry["named"]), ("Panel 2", False))
        # One that never had a name of its own keeps the one it has.
        self.assertEqual(book.rename(WALL, "")["name"], "Panel 1")

    def test_forget(self) -> None:
        book = self.book()
        book.meet(WALL)
        book.forget(WALL)
        self.assertNotIn(WALL, book)
        self.assertEqual(book.listing({}), [])
        with self.assertRaises(PanelError):
            book.forget(WALL)

    def test_the_listing_says_who_is_here(self) -> None:
        book = self.book()
        book.meet(WALL)
        self.clock.now += 5000
        book.meet(BAR)
        book.rename(BAR, "Bar")
        rows = book.listing({BAR: "kitchen"})
        self.assertEqual([row["name"] for row in rows], ["Bar", "Panel 1"])   # by name
        self.assertEqual(
            rows[0],
            {"id": BAR, "name": "Bar", "named": True, "connected": True, "zone": "kitchen",
             "firstSeen": 1_005_000, "lastSeen": 1_005_000},
        )
        self.assertEqual((rows[1]["connected"], rows[1]["zone"], rows[1]["named"]), (False, None, False))

    def test_names_outlast_a_restart(self) -> None:
        book = self.book()
        book.meet(WALL)
        book.meet(BAR)
        book.rename(BAR, "Bar")
        again = self.book()               # a hub starting up on the same folder
        self.assertEqual(self.names(again), {WALL: "Panel 1", BAR: "Bar"})
        again.meet(SHED)
        self.assertEqual(again.name(SHED), "Panel 2")
        again.forget(WALL)
        self.assertEqual(self.names(self.book()), {BAR: "Bar", SHED: "Panel 2"})
        saved = json.loads((self.folder / panels.FILE).read_text())
        self.assertEqual(saved["version"], 1)
        self.assertFalse(list(self.folder.glob("*.part")))

    def test_when_a_panel_was_last_seen_is_saved_now_and_then(self) -> None:
        book = self.book()
        book.meet(WALL)
        first = self.clock.now
        self.clock.now += 60_000
        book.left(WALL)                   # a minute later: known, not yet written
        self.assertEqual(book.listing({})[0]["lastSeen"], first + 60_000)
        self.assertEqual(self.book().listing({})[0]["lastSeen"], first)
        book.close()                      # the hub stopping writes it
        self.assertEqual(self.book().listing({})[0]["lastSeen"], first + 60_000)
        self.clock.now += panels.SEEN_SAVE_MS
        book.meet(WALL)                   # long enough since the last write
        self.assertEqual(self.book().listing({})[0]["lastSeen"], self.clock.now)

    def test_a_file_that_makes_no_sense_is_set_aside(self) -> None:
        self.folder.mkdir(parents=True)
        (self.folder / panels.FILE).write_text("{ not json")
        with self.assertLogs("homie.panels", "WARNING"):
            book = self.book()
        self.assertEqual(len(book), 0)
        self.assertEqual((self.folder / (panels.FILE + ".unreadable")).read_text(), "{ not json")
        book.meet(WALL)
        self.assertEqual(self.names(self.book()), {WALL: "Panel 1"})

    def test_rows_that_make_no_sense_are_left_out(self) -> None:
        self.folder.mkdir(parents=True)
        rows = [
            {"id": WALL, "name": "Wall", "named": True, "firstSeen": 5, "lastSeen": 9},
            {"id": "short", "name": "Too short an id"},
            {"id": BAR, "name": "   "},
            {"id": WALL, "name": "The same panel twice"},
            "not a row",
            {"id": SHED, "name": "Shed", "firstSeen": "yesterday"},
        ]
        (self.folder / panels.FILE).write_text(json.dumps({"version": 1, "panels": rows}))
        book = self.book()
        self.assertEqual(self.names(book), {WALL: "Wall", SHED: "Shed"})
        shed = next(row for row in book.listing({}) if row["id"] == SHED)
        self.assertEqual((shed["named"], shed["firstSeen"]), (False, 0))

    def test_with_no_folder_names_last_until_the_hub_stops(self) -> None:
        book = PanelBook(None, self.clock)
        book.meet(WALL)
        book.rename(WALL, "Wall")
        book.close()
        self.assertEqual(book.name(WALL), "Wall")
        self.assertEqual(len(PanelBook(None, self.clock)), 0)

    def test_a_folder_that_cannot_be_written_does_not_stop_the_hub(self) -> None:
        blocker = Path(self.tmp.name) / "a-file"
        blocker.write_text("in the way")
        with self.assertLogs("homie.panels", "WARNING") as logged:
            book = PanelBook(blocker / "state", self.clock)
            book.meet(WALL)
            self.assertEqual(book.rename(WALL, "Wall")["name"], "Wall")
        self.assertIn("could not save", logged.output[-1])

    def test_only_sensible_ids_are_kept(self) -> None:
        self.assertEqual(panels.valid_id(WALL), WALL)
        for bad in (None, "", 12345678, "short", "x" * 65, "has spaces in it", "../../etc/passwd", ["a" * 16]):
            self.assertIsNone(panels.valid_id(bad), bad)

    def test_the_book_fills_up(self) -> None:
        book = PanelBook(None, self.clock)
        for n in range(panels.PANELS_MAX):
            self.assertIsNotNone(book.meet(f"panel-number-{n:04d}"))
        with self.assertLogs("homie.panels", "WARNING"):
            self.assertIsNone(book.meet(WALL))
        self.assertIsNotNone(book.meet("panel-number-0007"))   # one it knows is still welcome
        self.assertEqual(len(book), panels.PANELS_MAX)

    def test_names_are_tidied(self) -> None:
        self.assertEqual(panels.tidy_name("  Shed\u0000 \x1b[31m door\r\n"), "Shed [31m door")
        self.assertEqual(panels.tidy_name(None), "")
        self.assertEqual(panels.tidy_name(42), "42")


class HubPanelsTest(unittest.IsolatedAsyncioTestCase):
    """Panels saying hello to a hub, and screens renaming and forgetting them."""

    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name) / "state"
        self.fake = FakeMusicAssistant()
        self.ma_server = TestServer(self.fake.app())
        await self.ma_server.start_server()
        self.client: TestClient | None = None
        self.screens: list[ScreenClient] = []
        await self.start_hub()

    async def start_hub(self) -> None:
        """Start a hub on the folder; called again, it is the hub restarting."""
        await self.stop_hub()
        ui = Path(__file__).resolve().parent.parent.parent / "ui"
        self.hub = Hub(str(self.ma_server.make_url("")).rstrip("/"), TOKEN, ui, set(), panels=PanelBook(self.folder))
        self.client = TestClient(TestServer(self.hub.app()))
        await self.client.start_server()
        for _ in range(100):
            if self.hub.players:
                break
            await asyncio.sleep(0.02)

    async def stop_hub(self) -> None:
        for screen in self.screens:
            await screen.ws.close()
        self.screens = []
        if self.client is not None:
            await self.client.close()
            self.client = None

    async def asyncTearDown(self) -> None:
        await self.stop_hub()
        await self.ma_server.close()

    async def screen(self, **hello) -> ScreenClient:
        ws = await self.client.ws_connect("/homie/ws")
        screen = ScreenClient(ws)
        self.screens.append(screen)
        await screen.hello(**{"kind": "panel", "label": "Car Thing", "name": None, "zone": None, **hello})
        return screen

    async def leave(self, screen: ScreenClient) -> None:
        await screen.ws.close()
        self.screens.remove(screen)

    @staticmethod
    def listed(state: dict) -> dict[str, tuple[str, bool]]:
        return {row["id"]: (row["name"], row["connected"]) for row in state["panels"]}

    async def test_panels_on_the_same_firmware_get_names_of_their_own(self) -> None:
        # All three say the same label, as panels flashed from one image do.
        wall = await self.screen(panel=WALL)
        bar = await self.screen(panel=BAR)
        shed = await self.screen(panel=SHED)
        self.assertEqual(wall.state["me"]["label"], "Panel 1")
        self.assertEqual(wall.state["me"]["panel"], WALL)
        self.assertEqual((await bar.until(lambda s: len(s["panels"]) == 3))["me"]["label"], "Panel 2")
        self.assertEqual(shed.state["me"]["label"], "Panel 3")
        state = await wall.until(lambda s: len(s["panels"]) == 3)
        self.assertEqual(
            self.listed(state), {WALL: ("Panel 1", True), BAR: ("Panel 2", True), SHED: ("Panel 3", True)}
        )
        self.assertFalse(any(row["named"] for row in state["panels"]))

    async def test_a_rename_reaches_the_panel_and_everyone_else(self) -> None:
        bar = await self.screen(panel=BAR)
        phone = await self.screen(kind="phone", label="A phone", name="Priya")
        reply = await phone.cmd("renamePanel", panel=BAR, name="  Bar  ")
        self.assertEqual(reply, {"t": "reply", "id": 1, "ok": True, "result": {"id": BAR, "name": "Bar", "named": True}})
        state = await bar.until(lambda s: s["me"]["label"] == "Bar")       # the panel itself, live
        self.assertEqual(self.listed(state), {BAR: ("Bar", True)})
        state = await phone.until(lambda s: s["panels"] and s["panels"][0]["name"] == "Bar")
        self.assertTrue(state["panels"][0]["named"])
        # An empty name puts the hub's own back.
        self.assertEqual((await phone.cmd("renamePanel", panel=BAR, name=""))["result"]["name"], "Panel 1")
        await bar.until(lambda s: s["me"]["label"] == "Panel 1")

    async def test_renames_that_are_refused_say_why(self) -> None:
        await self.screen(panel=WALL)
        bar = await self.screen(panel=BAR)
        self.assertTrue((await bar.cmd("renamePanel", panel=WALL, name="Wall"))["ok"])
        reply = await bar.cmd("renamePanel", panel=BAR, name="wall")
        self.assertEqual((reply["ok"], reply["error"]), (False, "Another panel is already called wall."))
        reply = await bar.cmd("renamePanel", panel=SHED, name="Shed")
        self.assertEqual((reply["ok"], reply["error"]), (False, "That panel is not one this hub knows."))
        for args in ({}, {"panel": None, "name": None}, {"panel": ["a"], "name": {"b": 1}}):
            self.assertFalse((await bar.cmd("renamePanel", **args))["ok"])
        self.assertEqual(bar.state["me"]["label"], "Panel 2")

    async def test_the_list_follows_panels_coming_and_going(self) -> None:
        desk = await self.screen(kind="phone", label="A phone")
        wall = await self.screen(panel=WALL, zone="bar")
        state = await desk.until(lambda s: self.listed(s) == {WALL: ("Panel 1", True)})
        self.assertEqual(state["panels"][0]["zone"], "bar")       # and which speaker it is on
        seen = state["panels"][0]["lastSeen"]
        await asyncio.sleep(0.01)
        await self.leave(wall)
        state = await desk.until(lambda s: self.listed(s) == {WALL: ("Panel 1", False)})
        self.assertIsNone(state["panels"][0]["zone"])
        self.assertGreater(state["panels"][0]["lastSeen"], seen)
        # Back again, it is the panel it was.
        wall = await self.screen(panel=WALL)
        self.assertEqual(wall.state["me"]["label"], "Panel 1")
        await desk.until(lambda s: self.listed(s) == {WALL: ("Panel 1", True)})

    async def test_forget(self) -> None:
        desk = await self.screen(kind="phone", label="A phone")
        wall = await self.screen(panel=WALL)
        await self.screen(panel=BAR)
        await desk.cmd("renamePanel", panel=WALL, name="Wall")
        # Not while it is here: it would only be met again at once.
        reply = await desk.cmd("forgetPanel", panel=WALL)
        self.assertFalse(reply["ok"])
        self.assertIn("connected now", reply["error"])
        await self.leave(wall)
        await desk.until(lambda s: self.listed(s).get(WALL) == ("Wall", False))
        self.assertEqual((await desk.cmd("forgetPanel", panel=WALL))["result"], {"forgotten": True})
        await desk.until(lambda s: self.listed(s) == {BAR: ("Panel 2", True)})
        reply = await desk.cmd("forgetPanel", panel=WALL)
        self.assertEqual((reply["ok"], reply["error"]), (False, "That panel is not one this hub knows."))
        self.assertFalse((await desk.cmd("forgetPanel"))["ok"])
        # A forgotten panel that turns up again is a new one to the hub.
        wall = await self.screen(panel=WALL)
        self.assertEqual(wall.state["me"]["label"], "Panel 1")

    async def test_names_outlast_the_hub_restarting(self) -> None:
        wall = await self.screen(panel=WALL)
        await self.screen(panel=BAR)
        await wall.cmd("renamePanel", panel=BAR, name="Bar")
        await self.start_hub()
        # Before anything has connected, the new hub already knows them.
        desk = await self.screen(kind="phone", label="A phone")
        self.assertEqual(self.listed(desk.state), {WALL: ("Panel 1", False), BAR: ("Bar", False)})
        # They come back in the other order and keep their names.
        bar = await self.screen(panel=BAR)
        wall = await self.screen(panel=WALL)
        self.assertEqual((bar.state["me"]["label"], wall.state["me"]["label"]), ("Bar", "Panel 1"))
        shed = await self.screen(panel=SHED)
        self.assertEqual(shed.state["me"]["label"], "Panel 2")

    async def test_a_panel_that_says_nothing_about_itself_is_as_before(self) -> None:
        """Older firmware sends no id: it connects and goes by its own label."""
        old = await self.screen(label="Hall panel")
        self.assertEqual(old.state["me"], {"id": old.id, "name": None, "label": "Hall panel", "panel": None})
        self.assertEqual(old.state["panels"], [])
        self.assertTrue((await old.cmd("tuneIn", zone="bar"))["ok"])
        state = await old.until(lambda s: s["zone"] and s["track"])
        self.assertEqual(state["track"]["title"], "Porchlight Samba")
        # It is not listed beside one that does say, and can still rename that one.
        new = await self.screen(panel=WALL)
        state = await old.until(lambda s: len(s["panels"]) == 1)
        self.assertEqual(self.listed(state), {WALL: ("Panel 1", True)})
        self.assertTrue((await old.cmd("renamePanel", panel=WALL, name="Wall"))["ok"])
        await new.until(lambda s: s["me"]["label"] == "Wall")
        self.assertEqual(old.state["me"]["label"], "Hall panel")
        self.assertFalse((self.folder / panels.FILE).read_text().count("Hall panel"))

    async def test_an_id_that_makes_no_sense_is_ignored(self) -> None:
        for bad in ("short", "has spaces in it!", 123456789, {"id": WALL}, "x" * 200):
            screen = await self.screen(label="Odd panel", panel=bad)
            self.assertEqual((screen.state["me"]["label"], screen.state["me"]["panel"]), ("Odd panel", None))
        self.assertEqual(len(self.hub.panels), 0)

    async def test_only_panels_are_kept_as_panels(self) -> None:
        phone = await self.screen(kind="phone", label="A phone", name="Sam", panel=WALL)
        board = await self.screen(kind="board", label="Board", panel=BAR)
        self.assertEqual((phone.state["me"]["label"], phone.state["me"]["panel"]), ("A phone", None))
        self.assertIsNone(board.state["me"]["panel"])
        self.assertEqual(phone.state["panels"], [])

    async def test_one_panel_connected_twice_is_one_panel(self) -> None:
        """A link that drops can leave the old connection open a while."""
        first = await self.screen(panel=WALL)
        second = await self.screen(panel=WALL)
        desk = await self.screen(kind="phone", label="A phone")
        self.assertEqual(self.listed(desk.state), {WALL: ("Panel 1", True)})
        await self.leave(first)
        await asyncio.sleep(0.2)
        self.assertEqual(self.listed((await desk.until(lambda s: True))), {WALL: ("Panel 1", True)})
        self.assertFalse((await desk.cmd("forgetPanel", panel=WALL))["ok"])
        await self.leave(second)
        await desk.until(lambda s: self.listed(s) == {WALL: ("Panel 1", False)})


if __name__ == "__main__":
    unittest.main()
