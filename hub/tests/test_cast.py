"""Tests for casting the board, run against stand-ins for the network.

Nothing here looks for or talks to a real Cast device. `BoardCaster` is
tested against a pretend backend, and `PyChromecastBackend` against a pretend
pychromecast with invented devices. When the real library is installed, one
more test checks that it still offers what the backend calls, so the pretend
one cannot drift from it unnoticed.

Run from the hub folder:  python -m unittest discover -s tests
"""

from __future__ import annotations

import importlib.util
import inspect
import unittest
from types import SimpleNamespace
from uuid import UUID

from homie_hub import cast
from homie_hub.cast import BoardCaster, CastError, Display, PyChromecastBackend, Running, board_url

TV = "00000000-0000-4000-8000-000000000001"
HUB_DISPLAY = "00000000-0000-4000-8000-000000000002"
SPEAKER = "00000000-0000-4000-8000-000000000003"
GROUP = "00000000-0000-4000-8000-000000000004"
OTHER_TV = "00000000-0000-4000-8000-000000000005"

HTTP_HUB = "http://192.0.2.10:8380"
HTTPS_HUB = "https://homie.example.com"

IDLE = Running(None, None)
BACKDROP = Running("E8C28D3C", "Backdrop")
BOARD = Running(cast.DASHCAST_APP, "DashCast", "Application ready")
MUSIC = Running("CC1AD845", "Default Media Receiver", "Casting: Porchlight Samba")


class FakeBackend:
    """A house with a television, a smart display, a speaker and a speaker group."""

    def __init__(self):
        self.devices = [
            Display(TV, "Snug TV", "Chromecast Ultra", "screen"),
            Display(HUB_DISPLAY, "Kitchen display", "Google Nest Hub", "screen"),
            Display(SPEAKER, "Bar speaker", "Nest Audio", "speaker"),
            Display(GROUP, "Downstairs", "Google Cast Group", "group"),
            Display(OTHER_TV, "Attic telly", "Some Other Maker 55", "unknown"),
        ]
        self.now: dict[str, Running] = {d.id: IDLE for d in self.devices}
        self.unreachable: set[str] = set()
        self.refuses_load: set[str] = set()
        self.calls: list[tuple] = []
        self.start_error: Exception | None = None

    def start(self):
        if self.start_error:
            raise self.start_error
        self.calls.append(("start",))

    def close(self):
        self.calls.append(("close",))

    def found(self):
        return list(self.devices)

    def running(self, display_id):
        if display_id in self.unreachable:
            raise CastError("That screen is not answering.")
        return self.now[display_id]

    def load(self, display_id, url, replace_page):
        self.calls.append(("load", display_id, url, replace_page))
        if display_id in self.unreachable or display_id in self.refuses_load:
            raise CastError("That screen would not open the board.")
        self.now[display_id] = BOARD

    def quit(self, display_id):
        self.calls.append(("quit", display_id))
        self.now[display_id] = IDLE

    def release(self, display_id):
        self.calls.append(("release", display_id))

    def did(self, what):
        return [call for call in self.calls if call[0] == what]


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class BoardAddressTest(unittest.TestCase):
    def test_address_of_the_board(self):
        self.assertEqual(board_url(HTTP_HUB), "http://192.0.2.10:8380/board.html")
        self.assertEqual(board_url(HTTP_HUB + "/", "kitchen"), "http://192.0.2.10:8380/board.html?zone=kitchen")
        self.assertEqual(board_url("https://example.com/homie/", "bar"), "https://example.com/homie/board.html?zone=bar")

    def test_a_speaker_id_with_awkward_characters_is_escaped(self):
        self.assertEqual(
            board_url(HTTP_HUB, "up stairs&x=1/é"),
            "http://192.0.2.10:8380/board.html?zone=up%20stairs%26x%3D1%2F%C3%A9",
        )

    def test_an_address_a_chromecast_cannot_open_is_refused(self):
        for bad in ("", "192.0.2.10:8380", "ftp://192.0.2.10", "http://", "http://localhost:8380", "http://127.0.0.1:8380"):
            with self.subTest(bad), self.assertRaises(CastError):
                board_url(bad)

    def test_plain_http_cannot_be_framed(self):
        self.assertTrue(cast.must_replace_page("http://192.0.2.10:8380/board.html"))
        self.assertFalse(cast.must_replace_page("https://homie.example.com/board.html"))
        self.assertFalse(cast.must_replace_page("HTTPS://homie.example.com/board.html"))


class BoardCasterTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.backend = FakeBackend()
        self.clock = Clock()
        self.caster = BoardCaster(self.backend, clock=self.clock)
        self.assertTrue(await self.caster.start())

    async def test_lists_only_things_with_a_screen_by_name(self):
        shown = self.caster.displays()
        self.assertEqual([d["name"] for d in shown], ["Attic telly", "Kitchen display", "Snug TV"])
        self.assertEqual(shown[2], {"id": TV, "name": "Snug TV", "model": "Chromecast Ultra", "kind": "screen", "showing": None})
        self.assertEqual(shown[0]["kind"], "unknown")

    async def test_without_the_library_the_hub_carries_on(self):
        backend = FakeBackend()
        backend.start_error = ImportError("No module named 'pychromecast'")
        caster = BoardCaster(backend)
        self.assertFalse(await caster.start())
        self.assertFalse(caster.available)
        self.assertEqual(caster.displays(), [])
        with self.assertRaisesRegex(CastError, "not set up"):
            await caster.show(TV, HTTP_HUB)
        with self.assertRaisesRegex(CastError, "not set up"):
            await caster.stop_showing(TV)
        self.assertEqual(await caster.tend(), {})
        await caster.close()
        self.assertEqual(backend.did("close"), [])

    async def test_a_network_that_will_not_listen_is_not_fatal(self):
        backend = FakeBackend()
        backend.start_error = OSError("no multicast here")
        with self.assertLogs("homie.cast", "WARNING"):
            self.assertFalse(await BoardCaster(backend).start())

    async def test_shows_the_board_on_an_idle_screen(self):
        result = await self.caster.show(TV, HTTP_HUB, "kitchen")
        url = "http://192.0.2.10:8380/board.html?zone=kitchen"
        self.assertEqual(result, {"id": TV, "name": "Snug TV", "url": url, "zone": "kitchen"})
        # Plain http cannot sit in DashCast's frame, so the page replaces it.
        self.assertEqual(self.backend.did("load"), [("load", TV, url, True)])
        showing = {d["id"]: d["showing"] for d in self.caster.displays()}
        self.assertEqual(showing[TV], {"zone": "kitchen", "url": url})
        self.assertIsNone(showing[HUB_DISPLAY])

    async def test_an_https_board_goes_in_the_frame(self):
        await self.caster.show(TV, HTTPS_HUB)
        self.assertEqual(self.backend.did("load"), [("load", TV, "https://homie.example.com/board.html", False)])

    async def test_a_screen_showing_its_clock_counts_as_idle(self):
        self.backend.now[HUB_DISPLAY] = BACKDROP
        await self.caster.show(HUB_DISPLAY, HTTP_HUB)
        self.assertEqual(len(self.backend.did("load")), 1)

    async def test_will_not_interrupt_a_screen_that_is_playing(self):
        self.backend.now[TV] = MUSIC
        with self.assertRaisesRegex(CastError, "Snug TV is busy with Default Media Receiver"):
            await self.caster.show(TV, HTTP_HUB, "kitchen")
        self.assertEqual(self.backend.did("load"), [])
        self.assertEqual(self.backend.now[TV], MUSIC)
        self.assertEqual(self.backend.did("release"), [("release", TV)])
        self.assertIsNone({d["id"]: d["showing"] for d in self.caster.displays()}[TV])

    async def test_takes_a_busy_screen_over_only_when_told_to(self):
        self.backend.now[TV] = MUSIC
        await self.caster.show(TV, HTTP_HUB, takeover=True)
        self.assertEqual(len(self.backend.did("load")), 1)

    async def test_changing_the_speaker_reloads_the_board(self):
        await self.caster.show(TV, HTTP_HUB, "kitchen")
        await self.caster.show(TV, HTTP_HUB, "bar")
        self.assertEqual([call[2] for call in self.backend.did("load")], [
            "http://192.0.2.10:8380/board.html?zone=kitchen",
            "http://192.0.2.10:8380/board.html?zone=bar",
        ])
        self.assertEqual({d["id"]: d["showing"] for d in self.caster.displays()}[TV]["zone"], "bar")

    async def test_refuses_speakers_groups_and_strangers(self):
        for display_id, message in ((SPEAKER, "Bar speaker has no screen"), (GROUP, "Downstairs has no screen"), ("nope", "not on the network")):
            with self.subTest(display_id), self.assertRaisesRegex(CastError, message):
                await self.caster.show(display_id, HTTP_HUB)
        self.assertEqual(self.backend.did("load"), [])

    async def test_a_bad_address_is_refused_before_anything_is_touched(self):
        with self.assertRaises(CastError):
            await self.caster.show(TV, "http://localhost:8380")
        self.assertEqual(self.backend.calls, [("start",)])

    async def test_a_screen_that_refuses_is_reported_and_let_go(self):
        self.backend.refuses_load.add(TV)
        with self.assertRaisesRegex(CastError, "would not open the board"):
            await self.caster.show(TV, HTTP_HUB)
        self.assertEqual(self.backend.did("release"), [("release", TV)])
        self.assertIsNone({d["id"]: d["showing"] for d in self.caster.displays()}[TV])

    async def test_a_failed_change_keeps_the_board_that_is_up(self):
        await self.caster.show(TV, HTTP_HUB, "kitchen")
        self.backend.refuses_load.add(TV)
        with self.assertRaises(CastError):
            await self.caster.show(TV, HTTP_HUB, "bar")
        self.assertEqual(self.backend.did("release"), [])
        self.assertEqual({d["id"]: d["showing"] for d in self.caster.displays()}[TV]["zone"], "kitchen")

    async def test_stop_takes_the_board_off(self):
        await self.caster.show(TV, HTTP_HUB)
        self.assertTrue(await self.caster.stop_showing(TV))
        self.assertEqual(self.backend.did("quit"), [("quit", TV)])
        self.assertEqual(self.backend.did("release"), [("release", TV)])
        self.assertIsNone({d["id"]: d["showing"] for d in self.caster.displays()}[TV])

    async def test_stop_never_closes_somebody_elses_app(self):
        await self.caster.show(TV, HTTP_HUB)
        self.backend.now[TV] = MUSIC
        self.assertFalse(await self.caster.stop_showing(TV))
        self.assertEqual(self.backend.did("quit"), [])
        self.assertEqual(self.backend.now[TV], MUSIC)

    async def test_stop_works_on_a_board_put_up_before_a_restart(self):
        self.backend.now[TV] = BOARD
        self.assertTrue(await self.caster.stop_showing(TV))
        self.assertEqual(self.backend.did("quit"), [("quit", TV)])

    async def test_tend_leaves_a_board_that_is_up(self):
        await self.caster.show(TV, HTTP_HUB)
        self.assertEqual(await self.caster.tend(), {TV: "kept"})
        self.assertEqual(len(self.backend.did("load")), 1)

    async def test_tend_puts_back_a_board_the_screen_dropped(self):
        await self.caster.show(TV, HTTP_HUB, "kitchen")
        self.backend.now[TV] = BACKDROP
        self.assertEqual(await self.caster.tend(), {TV: "shown again"})
        loads = self.backend.did("load")
        self.assertEqual(len(loads), 2)
        self.assertEqual(loads[0], loads[1])
        self.assertEqual(self.backend.now[TV], BOARD)

    async def test_tend_lets_go_when_somebody_casts_something_else(self):
        await self.caster.show(TV, HTTP_HUB)
        self.backend.now[TV] = MUSIC
        self.assertEqual(await self.caster.tend(), {TV: "taken over"})
        self.assertEqual(self.backend.did("quit"), [])
        self.assertEqual(len(self.backend.did("load")), 1)
        self.assertIsNone({d["id"]: d["showing"] for d in self.caster.displays()}[TV])
        # And it stays let go: the board does not come back when the music ends.
        self.backend.now[TV] = IDLE
        self.assertEqual(await self.caster.tend(), {})

    async def test_tend_gives_up_on_a_screen_that_keeps_dropping_the_board(self):
        await self.caster.show(HUB_DISPLAY, HTTP_HUB)
        outcomes = []
        for _ in range(3):
            self.backend.now[HUB_DISPLAY] = BACKDROP
            self.clock.sleep(60)
            outcomes.append((await self.caster.tend()).get(HUB_DISPLAY))
        self.assertEqual(outcomes, ["shown again", "shown again", "gave up"])
        self.assertEqual(len(self.backend.did("load")), 3)
        entry = {d["id"]: d for d in self.caster.displays()}[HUB_DISPLAY]
        self.assertIsNone(entry["showing"])
        self.assertEqual(entry["problem"], "This screen keeps closing the board.")
        self.assertEqual(await self.caster.tend(), {})
        # Asking again clears the complaint.
        await self.caster.show(HUB_DISPLAY, HTTP_HUB)
        self.assertNotIn("problem", {d["id"]: d for d in self.caster.displays()}[HUB_DISPLAY])

    async def test_an_occasional_drop_is_forgiven(self):
        await self.caster.show(TV, HTTP_HUB)
        for _ in range(5):
            self.backend.now[TV] = IDLE
            self.clock.sleep(cast.DROPS_WINDOW)
            self.assertEqual(await self.caster.tend(), {TV: "shown again"})

    async def test_tend_waits_for_a_screen_that_is_not_answering(self):
        await self.caster.show(TV, HTTP_HUB)
        self.backend.unreachable.add(TV)
        self.assertEqual(await self.caster.tend(), {TV: "unreachable"})
        self.backend.unreachable.clear()
        self.assertEqual(await self.caster.tend(), {TV: "kept"})

    async def test_close_lets_go_without_closing_boards(self):
        await self.caster.show(TV, HTTP_HUB)
        await self.caster.close()
        self.assertEqual(self.backend.did("quit"), [])
        self.assertEqual(self.backend.did("close"), [("close",)])
        self.assertEqual(self.caster.displays(), [])


# ---- a pretend pychromecast -------------------------------------------------


class LibError(Exception):
    pass


class FakeStatus(SimpleNamespace):
    pass


def status(app_id=None, name=None, text=""):
    return FakeStatus(app_id=app_id, display_name=name, status_text=text)


class FakeCast:
    """One pretend device connection, shaped like pychromecast.Chromecast."""

    def __init__(self, house, info):
        self.house = house
        self.cast_info = info
        self.name = info.friendly_name
        self.cast_type = info.cast_type or "cast"
        self.status = None
        self.alive = False
        self.disconnected = False
        self.handlers = []
        self.log = house.log
        outer = self

        class Receiver:
            def update_status(self, *, callback_function=None):
                outer.log.append(("update_status", outer.name))
                if outer.name in house.silent:
                    return
                if outer.name in house.broken:
                    raise LibError("not connected")
                outer.status = house.status_of[outer.name]
                callback_function(True, {"type": "RECEIVER_STATUS"})

        class Socket:
            receiver_controller = Receiver()

            def is_alive(self):
                return outer.alive

        self.socket_client = Socket()

    def wait(self, timeout=None):
        self.log.append(("wait", self.name, timeout))
        if self.name in self.house.offline:
            raise LibError("Execution of wait timed out")
        self.alive = True
        self.status = self.house.status_of[self.name]

    def register_handler(self, handler):
        self.handlers.append(handler)
        handler.cast = self

    def start_app(self, app_id, force_launch=False, timeout=None):
        self.log.append(("start_app", self.name, app_id, force_launch))
        if self.name in self.house.wont_launch:
            raise LibError("Execution of start app failed")
        self.house.status_of[self.name] = status(app_id, "DashCast", "Application is starting")
        self.status = self.house.status_of[self.name]
        self.house.starting[self.name] = self.house.slow_start

    def quit_app(self, timeout=None):
        self.log.append(("quit_app", self.name))
        self.house.status_of[self.name] = status()
        self.status = self.house.status_of[self.name]

    def disconnect(self, timeout=None):
        self.log.append(("disconnect", self.name))
        self.alive = False
        self.disconnected = True


class FakeDashCast:
    """Shaped like pychromecast.controllers.dashcast.DashCastController."""

    def __init__(self):
        self.cast = None

    def load_url(self, url, *, force=False, reload_seconds=0, callback_function=None):
        house = self.cast.house
        self.cast.log.append(("load_url", self.cast.name, url, force, self.cast.status.status_text))
        answer = house.load_answer
        if answer == "raise":
            raise LibError("Namespace urn:x-cast:com.madmod.dashcast is not supported by running application.")
        if answer is not None:
            callback_function(answer, None)


class FakeHouse:
    """The pretend library: what `cast.load_pychromecast()` would return."""

    def __init__(self):
        self.log: list[tuple] = []
        self.clock = Clock()
        self.infos = {}
        self.status_of = {}
        self.offline: set[str] = set()
        self.silent: set[str] = set()
        self.broken: set[str] = set()
        self.wont_launch: set[str] = set()
        self.starting: dict[str, float] = {}
        self.slow_start = 1.0
        self.load_answer: bool | str | None = True
        self.connections: list[FakeCast] = []
        self.browser = None
        for uuid, name, model, kind in (
            (TV, "Snug TV", "Chromecast Ultra", "cast"),
            (SPEAKER, "Bar speaker", "Nest Audio", "audio"),
            (GROUP, "Downstairs", "Google Cast Group", "group"),
            (OTHER_TV, "Attic telly", "Some Other Maker 55", None),
        ):
            self.infos[UUID(uuid)] = SimpleNamespace(uuid=UUID(uuid), friendly_name=name, model_name=model, cast_type=kind)
            self.status_of[name] = status()
        house = self

        class Browser:
            def __init__(self, listener, zeroconf_instance=None, known_hosts=None):
                self.devices = house.infos
                self.args = (listener, zeroconf_instance, known_hosts)
                house.browser = self

            def start_discovery(self):
                house.log.append(("start_discovery",))

            def stop_discovery(self):
                house.log.append(("stop_discovery",))

        self.lib = SimpleNamespace(
            CastBrowser=Browser,
            SimpleCastListener=lambda: "listener",
            create_zeroconf=lambda: "zeroconf",
            connect=self.connect,
            DashCastController=FakeDashCast,
            Error=LibError,
        )

    def connect(self, info, zconf, tries=None, retry_wait=None, timeout=None):
        self.log.append(("connect", info.friendly_name, zconf, tries))
        made = FakeCast(self, info)
        self.connections.append(made)
        return made

    def sleep(self, seconds):
        """Time passing: a starting DashCast becomes ready after `slow_start`."""
        self.clock.sleep(seconds)
        for name in list(self.starting):
            self.starting[name] -= seconds
            if self.starting[name] <= 0:
                del self.starting[name]
                self.status_of[name].status_text = cast.READY_TEXT

    def did(self, what):
        return [entry for entry in self.log if entry[0] == what]


class PyChromecastBackendTest(unittest.TestCase):
    def setUp(self):
        self.house = FakeHouse()
        self.backend = PyChromecastBackend(
            self.house.lib, known_hosts=["192.0.2.50"], timeout=0.05, ready_timeout=5.0,
            sleep=self.house.sleep, clock=self.house.clock,
        )
        self.backend.start()

    def test_starts_listening_once(self):
        self.backend.start()
        self.assertEqual(self.house.did("start_discovery"), [("start_discovery",)])
        self.assertEqual(self.house.browser.args, ("listener", "zeroconf", ["192.0.2.50"]))

    def test_nothing_is_found_before_it_starts(self):
        self.assertEqual(PyChromecastBackend(self.house.lib).found(), [])
        with self.assertRaisesRegex(CastError, "not set up"):
            PyChromecastBackend(self.house.lib).running(TV)

    def test_names_what_it_finds(self):
        found = {d.id: d for d in self.backend.found()}
        self.assertEqual(found[TV], Display(TV, "Snug TV", "Chromecast Ultra", "screen"))
        self.assertEqual(found[SPEAKER].kind, "speaker")
        self.assertEqual(found[GROUP].kind, "group")
        self.assertEqual(found[OTHER_TV].kind, "unknown")
        self.assertEqual([d.can_show for d in (found[TV], found[SPEAKER], found[GROUP], found[OTHER_TV])], [True, False, False, True])
        # Listing connects to nothing.
        self.assertEqual(self.house.did("connect"), [])

    def test_asks_the_device_what_it_is_doing(self):
        self.house.status_of["Snug TV"] = status("CC1AD845", "Default Media Receiver", "Casting: Porchlight Samba")
        running = self.backend.running(TV)
        self.assertEqual(running, Running("CC1AD845", "Default Media Receiver", "Casting: Porchlight Samba"))
        self.assertFalse(running.idle)
        self.assertEqual(self.house.did("connect"), [("connect", "Snug TV", "zeroconf", 2)])
        # The connection is kept, and each call asks again.
        self.house.status_of["Snug TV"] = status()
        self.assertTrue(self.backend.running(TV).idle)
        self.assertEqual(len(self.house.did("connect")), 1)
        self.assertEqual(len(self.house.did("update_status")), 2)

    def test_a_device_that_is_off_is_reported_and_hung_up_on(self):
        self.house.offline.add("Snug TV")
        with self.assertRaisesRegex(CastError, "Snug TV is not answering"):
            self.backend.running(TV)
        self.assertTrue(self.house.connections[0].disconnected)
        self.house.offline.clear()
        self.assertTrue(self.backend.running(TV).idle)

    def test_a_device_that_stops_answering_is_let_go(self):
        self.backend.running(TV)
        for trouble in (self.house.silent, self.house.broken):
            trouble.add("Snug TV")
            with self.assertRaisesRegex(CastError, "Snug TV is not answering"):
                self.backend.running(TV)
            trouble.clear()
        # Hung up on each time, and connected to afresh for the second try.
        self.assertEqual(len(self.house.did("disconnect")), 2)
        self.assertEqual(len(self.house.did("connect")), 2)

    def test_an_unknown_or_vanished_device(self):
        for display_id in ("not-a-uuid", "00000000-0000-4000-8000-0000000000ff"):
            with self.subTest(display_id), self.assertRaisesRegex(CastError, "not on the network"):
                self.backend.running(display_id)

    def test_a_connection_that_died_is_opened_again(self):
        self.backend.running(TV)
        self.house.connections[0].alive = False
        self.backend.running(TV)
        self.assertEqual(len(self.house.did("connect")), 2)
        self.assertTrue(self.house.connections[0].disconnected)

    def test_load_starts_the_app_afresh_and_waits_until_it_is_ready(self):
        self.backend.load(TV, "http://192.0.2.10:8380/board.html?zone=bar", True)
        self.assertEqual(self.house.did("start_app"), [("start_app", "Snug TV", cast.DASHCAST_APP, True)])
        # The address went only once DashCast said it was ready.
        self.assertEqual(self.house.did("load_url"), [
            ("load_url", "Snug TV", "http://192.0.2.10:8380/board.html?zone=bar", True, "Application ready"),
        ])
        self.assertGreaterEqual(self.house.clock.now - 1000.0, 1.0)

    def test_load_passes_on_whether_the_page_is_framed(self):
        self.backend.load(TV, "https://homie.example.com/board.html", False)
        self.assertFalse(self.house.did("load_url")[0][3])

    def test_loading_twice_uses_one_controller_and_starts_afresh_each_time(self):
        self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)
        self.backend.load(TV, "http://192.0.2.10:8380/board.html?zone=bar", True)
        self.assertEqual(len(self.house.connections[0].handlers), 1)
        self.assertEqual([entry[3] for entry in self.house.did("start_app")], [True, True])

    def test_no_answer_to_the_address_is_fine(self):
        # A page that replaces DashCast leaves nobody to answer.
        self.house.load_answer = None
        self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)
        self.assertEqual(len(self.house.did("load_url")), 1)

    def test_a_refused_address_is_an_error(self):
        for answer in (False, "raise"):
            self.house.load_answer = answer
            with self.subTest(answer), self.assertRaises(CastError):
                self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)

    def test_a_device_that_will_not_start_the_app(self):
        self.house.wont_launch.add("Snug TV")
        with self.assertRaisesRegex(CastError, "Snug TV would not open the board"):
            self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)
        self.assertEqual(self.house.did("load_url"), [])

    def test_an_app_that_never_says_ready_is_sent_the_address_anyway(self):
        self.house.slow_start = 3600
        self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)
        self.assertEqual(self.house.did("load_url")[0][4], "Application is starting")
        self.assertGreaterEqual(self.house.clock.now - 1000.0, 5.0)

    def test_an_app_that_closes_while_starting_is_an_error(self):
        self.house.slow_start = 3600
        real_sleep = self.house.sleep

        def sleep(seconds):
            real_sleep(seconds)
            self.house.connections[0].status = status("E8C28D3C", "Backdrop")

        self.backend._sleep = sleep
        with self.assertRaisesRegex(CastError, "closed the board before it loaded"):
            self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)
        self.assertEqual(self.house.did("load_url"), [])

    def test_will_not_load_a_page_on_a_speaker_or_a_group(self):
        for display_id, name in ((SPEAKER, "Bar speaker"), (GROUP, "Downstairs")):
            with self.subTest(name), self.assertRaisesRegex(CastError, f"{name} has no screen"):
                self.backend.load(display_id, "http://192.0.2.10:8380/board.html", True)
        self.assertEqual(self.house.did("start_app"), [])

    def test_a_television_by_an_unknown_maker_is_tried(self):
        self.backend.load(OTHER_TV, "http://192.0.2.10:8380/board.html", True)
        self.assertEqual(len(self.house.did("load_url")), 1)

    def test_quit_and_release(self):
        self.backend.load(TV, "http://192.0.2.10:8380/board.html", True)
        self.backend.quit(TV)
        self.assertEqual(self.house.did("quit_app"), [("quit_app", "Snug TV")])
        self.backend.release(TV)
        self.backend.release(TV)
        self.assertEqual(self.house.did("disconnect"), [("disconnect", "Snug TV")])

    def test_close_hangs_up_and_stops_listening(self):
        self.backend.running(TV)
        self.backend.running(OTHER_TV)
        self.backend.close()
        self.assertEqual(len(self.house.did("disconnect")), 2)
        self.assertEqual(self.house.did("stop_discovery"), [("stop_discovery",)])
        self.assertEqual(self.backend.found(), [])
        self.backend.close()
        self.assertEqual(len(self.house.did("stop_discovery")), 1)


class BothTogetherTest(unittest.IsolatedAsyncioTestCase):
    """`BoardCaster` over the real backend over the pretend library."""

    async def test_show_tend_and_stop(self):
        house = FakeHouse()
        backend = PyChromecastBackend(house.lib, timeout=0.05, sleep=house.sleep, clock=house.clock)
        caster = BoardCaster(backend, clock=house.clock)
        self.assertTrue(await caster.start())
        self.assertEqual([d["name"] for d in caster.displays()], ["Attic telly", "Snug TV"])

        await caster.show(TV, HTTP_HUB, "bar")
        self.assertEqual(house.status_of["Snug TV"].app_id, cast.DASHCAST_APP)
        self.assertEqual(await caster.tend(), {TV: "kept"})

        house.status_of["Snug TV"] = status("E8C28D3C", "Backdrop")
        self.assertEqual(await caster.tend(), {TV: "shown again"})
        self.assertEqual(len(house.did("load_url")), 2)

        self.assertTrue(await caster.stop_showing(TV))
        self.assertIsNone(house.status_of["Snug TV"].app_id)
        self.assertEqual(len(house.did("disconnect")), 1)
        await caster.close()

    async def test_music_on_the_screen_is_left_alone(self):
        house = FakeHouse()
        house.status_of["Snug TV"] = status("CC1AD845", "Default Media Receiver")
        caster = BoardCaster(PyChromecastBackend(house.lib, timeout=0.05, sleep=house.sleep, clock=house.clock))
        await caster.start()
        with self.assertRaisesRegex(CastError, "busy with Default Media Receiver"):
            await caster.show(TV, HTTP_HUB)
        self.assertEqual(house.did("start_app"), [])
        self.assertEqual(house.did("quit_app"), [])
        self.assertEqual(house.status_of["Snug TV"].app_id, "CC1AD845")


@unittest.skipUnless(importlib.util.find_spec("pychromecast"), "pychromecast is not installed")
class RealLibraryShapeTest(unittest.TestCase):
    """The real pychromecast still offers what the backend calls. No network."""

    def test_everything_the_backend_uses_is_there(self):
        import pychromecast
        from pychromecast.controllers.receiver import ReceiverController

        lib = cast.load_pychromecast()

        def names(function):
            return set(inspect.signature(function).parameters)

        self.assertEqual(pychromecast.APP_DASHCAST, cast.DASHCAST_APP)
        self.assertIn(pychromecast.IDLE_APP_ID, cast.IDLE_APPS)
        self.assertEqual(list(inspect.signature(lib.CastBrowser.__init__).parameters)[1:], ["cast_listener", "zeroconf_instance", "known_hosts"])
        self.assertEqual(names(lib.SimpleCastListener.__init__) - {"self"}, {"add_callback", "remove_callback", "update_callback"})
        self.assertTrue({"start_discovery", "stop_discovery"} <= set(dir(lib.CastBrowser)))
        self.assertEqual(list(inspect.signature(lib.connect).parameters)[:2], ["cast_info", "zconf"])
        self.assertTrue({"tries", "retry_wait", "timeout"} <= names(lib.connect))
        chromecast = pychromecast.Chromecast
        self.assertTrue({"app_id", "force_launch", "timeout"} <= names(chromecast.start_app))
        for method in (chromecast.quit_app, chromecast.wait, chromecast.disconnect):
            self.assertIn("timeout", names(method))
        for attribute in ("name", "cast_type", "status"):
            self.assertTrue(attribute in dir(chromecast) or attribute in chromecast.__init__.__code__.co_names, attribute)
        self.assertTrue({"url", "force", "callback_function"} <= names(lib.DashCastController.load_url))
        self.assertIn("callback_function", names(ReceiverController.update_status))
        self.assertTrue(issubclass(pychromecast.RequestTimeout, lib.Error))
        self.assertTrue(issubclass(pychromecast.NotConnected, lib.Error))
        fields = set(pychromecast.CastInfo.__dataclass_fields__)
        self.assertTrue({"uuid", "friendly_name", "model_name", "cast_type"} <= fields)
        status_fields = set(pychromecast.controllers.receiver.CastStatus.__dataclass_fields__)
        self.assertTrue({"app_id", "display_name", "status_text"} <= status_fields)


if __name__ == "__main__":
    unittest.main()
