"""Putting the board on a Chromecast screen.

The hub finds the Cast devices on the home network, and can tell one that has
a screen (a Chromecast, a TV with Chromecast built in, a smart display) to
open the board page. No phone is involved and nothing has to be registered
with Google: the hub starts DashCast, a small public Cast app whose only job
is to show a web page, and hands it the board's address.

Things worth knowing before using it:

- A Cast device runs one app at a time. Putting the board on a screen stops
  whatever that device was playing, and may stop a speaker group the device
  belongs to. So `show` refuses a device that is busy with another app unless
  told to take it over. The board belongs on a screen that is not one of the
  speakers the music is on.
- The address must be one the Chromecast itself can open. Chromecasts ignore
  the home's own name server and ask Google's, so a name that only resolves
  at home will not load: use the hub's numeric address, or a name that
  resolves publicly.
- DashCast's own page is https and puts the board in a frame. A browser will
  not frame a plain http page inside an https one, so for an http address the
  hub asks DashCast to step aside and open the board directly. That works,
  but DashCast is then gone from the screen and cannot be told anything more;
  showing a different board starts it afresh.
- A device closes an app that plays nothing after a while: reported as about
  ten minutes on some, thirty seconds on Nest Hubs. `tend`, called now and
  then, puts a board back when its screen has dropped to idle, and gives up
  on a screen that keeps dropping it. It leaves a screen alone once somebody
  has cast something else to it.

The talking to devices is done by pychromecast, which works in threads, so it
sits behind a small backend class and is called from a worker thread. The
library is only imported when casting is started; without it the hub runs as
before and says casting is not set up.
"""

from __future__ import annotations

import asyncio
import importlib
import logging
import threading
import time
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any, Callable
from urllib.parse import quote, urlsplit
from uuid import UUID

log = logging.getLogger("homie.cast")

DASHCAST_APP = "84912283"
# What a Cast device runs when it is doing nothing: its clock or photo frame.
IDLE_APPS = (None, "E8C28D3C")
# DashCast's status once its page has loaded and it will take an address.
READY_TEXT = "Application ready"

BOARD_PAGE = "board.html"
# A screen that drops the board this often is not going to keep it.
DROPS_ALLOWED = 3
DROPS_WINDOW = 600.0

NOT_SET_UP = "Casting is not set up on this hub."


class CastError(Exception):
    """Casting did not work. The message is fit to show on a screen."""


@dataclass(frozen=True)
class Display:
    """A Cast device seen on the network."""

    id: str
    name: str
    model: str
    # "screen", "speaker", "group", or "unknown" for a model the library does
    # not know, most often a television by another maker.
    kind: str

    @property
    def can_show(self) -> bool:
        return self.kind in ("screen", "unknown")


@dataclass(frozen=True)
class Running:
    """What a device is doing right now."""

    app_id: str | None
    app_name: str | None
    text: str = ""

    @property
    def idle(self) -> bool:
        return self.app_id in IDLE_APPS

    @property
    def board(self) -> bool:
        return self.app_id == DASHCAST_APP


def board_url(base: str, zone: str | None = None) -> str:
    """The board's address as a Cast device should open it.

    `base` is the hub's address as that device can reach it, for example
    http://192.0.2.10:8380. `zone` is the speaker to follow; without one the
    board follows the first speaker that is playing.
    """
    parts = urlsplit((base or "").strip())
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise CastError("The hub's address must start with http:// or https://.")
    if parts.hostname in ("localhost", "127.0.0.1", "::1"):
        raise CastError("A Chromecast cannot open an address that means this machine only.")
    url = f"{parts.scheme}://{parts.netloc}{parts.path.rstrip('/')}/{BOARD_PAGE}"
    if zone:
        url += "?zone=" + quote(str(zone), safe="")
    return url


def must_replace_page(url: str) -> bool:
    """Whether DashCast has to open this address in place of itself.

    True for plain http: DashCast's own page is https, and a browser will not
    put an http page in a frame inside it.
    """
    return not url.lower().startswith("https://")


# ---- the part that talks to devices ---------------------------------------


def _kind(cast_type: str | None) -> str:
    return {"cast": "screen", "audio": "speaker", "group": "group"}.get(cast_type or "", "unknown")


def load_pychromecast() -> SimpleNamespace:
    """The handful of things used from pychromecast, gathered in one place."""
    lib = importlib.import_module("pychromecast")
    dashcast = importlib.import_module("pychromecast.controllers.dashcast")
    return SimpleNamespace(
        CastBrowser=lib.CastBrowser,
        SimpleCastListener=lib.SimpleCastListener,
        create_zeroconf=lib.create_zeroconf,
        connect=lib.get_chromecast_from_cast_info,
        DashCastController=dashcast.DashCastController,
        Error=lib.PyChromecastError,
    )


class PyChromecastBackend:
    """Finds Cast devices and drives DashCast on them, through pychromecast.

    Every method blocks, some for seconds, so call them from a worker thread.
    A connection to a device is opened when first needed and kept until
    `release`, so the device's own reports keep its status fresh.
    """

    def __init__(
        self,
        lib: SimpleNamespace | None = None,
        *,
        known_hosts: list[str] | None = None,
        timeout: float = 10.0,
        ready_timeout: float = 20.0,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ):
        self._lib = lib
        self._known_hosts = list(known_hosts or [])
        self.timeout = timeout
        self.ready_timeout = ready_timeout
        self._sleep = sleep
        self._clock = clock
        self._zeroconf: Any = None
        self._browser: Any = None
        self._casts: dict[str, Any] = {}
        self._controllers: dict[str, Any] = {}
        self._lock = threading.RLock()

    def start(self) -> None:
        """Begin listening for Cast devices. Raises ImportError without the library."""
        if self._browser is not None:
            return
        if self._lib is None:
            self._lib = load_pychromecast()
        self._zeroconf = self._lib.create_zeroconf()
        self._browser = self._lib.CastBrowser(self._lib.SimpleCastListener(), self._zeroconf, self._known_hosts or None)
        self._browser.start_discovery()

    def close(self) -> None:
        with self._lock:
            for display_id in list(self._casts):
                self.release(display_id)
            browser, self._browser, self._zeroconf = self._browser, None, None
        if browser is not None:
            try:
                browser.stop_discovery()
            except Exception:  # noqa: BLE001 - shutting down; nothing useful to do
                log.debug("stopping discovery failed", exc_info=True)

    def found(self) -> list[Display]:
        if self._browser is None:
            return []
        return [
            Display(str(info.uuid), info.friendly_name or info.model_name or "Cast device", info.model_name or "", _kind(info.cast_type))
            for info in list(self._browser.devices.values())
        ]

    def _info(self, display_id: str) -> Any:
        if self._browser is None:
            raise CastError(NOT_SET_UP)
        try:
            info = self._browser.devices.get(UUID(display_id))
        except ValueError:
            info = None
        if info is None:
            raise CastError("That screen is not on the network just now.")
        return info

    def _cast(self, display_id: str) -> Any:
        """A live connection to the device, opened if there is none."""
        info = self._info(display_id)
        with self._lock:
            cast = self._casts.get(display_id)
            if cast is not None and not cast.socket_client.is_alive():
                self.release(display_id)
                cast = None
            if cast is None:
                cast = self._lib.connect(info, self._zeroconf, tries=2, retry_wait=1.0, timeout=self.timeout)
                try:
                    cast.wait(timeout=self.timeout)
                except self._lib.Error as err:
                    log.info("could not reach %s: %s", info.friendly_name, err)
                    self._hang_up(cast)
                    raise CastError(f"{info.friendly_name or 'That screen'} is not answering.") from err
                self._casts[display_id] = cast
        return cast

    @staticmethod
    def _hang_up(cast: Any) -> None:
        try:
            cast.disconnect(timeout=2.0)
        except Exception:  # noqa: BLE001 - the device may already be gone
            log.debug("disconnect failed", exc_info=True)

    def release(self, display_id: str) -> None:
        """Close the connection to a device. What it is showing stays."""
        with self._lock:
            cast = self._casts.pop(display_id, None)
            self._controllers.pop(display_id, None)
        if cast is not None:
            self._hang_up(cast)

    def _asked(self, name: str, send: Callable[..., None], wait: float) -> bool | None:
        """Send something that answers through a callback. None if no answer came."""
        answered = threading.Event()
        result: list[bool] = []

        def callback(sent: bool, _response: dict | None) -> None:
            result.append(sent)
            answered.set()

        try:
            send(callback_function=callback)
        except self._lib.Error as err:
            log.info("%s: %s", name, err)
            raise CastError(f"{name} did not answer.") from err
        return result[0] if answered.wait(wait) and result else None

    def running(self, display_id: str) -> Running:
        """Ask the device what it is doing, rather than trust the last report."""
        cast = self._cast(display_id)
        name = cast.name or "That screen"
        try:
            answered = self._asked(name, cast.socket_client.receiver_controller.update_status, self.timeout)
        except CastError:
            answered = False
        if not answered:
            self.release(display_id)
            raise CastError(f"{name} is not answering.")
        status = cast.status
        if status is None:
            return Running(None, None)
        return Running(status.app_id, status.display_name, status.status_text or "")

    def load(self, display_id: str, url: str, replace_page: bool) -> None:
        """Start DashCast afresh on the device and give it the address."""
        cast = self._cast(display_id)
        name = cast.name or "That screen"
        if _kind(cast.cast_type) in ("speaker", "group"):
            raise CastError(f"{name} has no screen.")
        with self._lock:
            controller = self._controllers.get(display_id)
            if controller is None:
                controller = self._lib.DashCastController()
                cast.register_handler(controller)
                self._controllers[display_id] = controller
        try:
            # Afresh even when DashCast is already there: once it has opened
            # a page in place of itself it no longer listens.
            cast.start_app(DASHCAST_APP, force_launch=True, timeout=self.timeout)
        except self._lib.Error as err:
            log.info("%s would not start the board app: %s", name, err)
            raise CastError(f"{name} would not open the board.") from err

        # DashCast says "Application is starting" until its page has loaded,
        # and an address sent before then is lost.
        deadline = self._clock() + self.ready_timeout
        while True:
            status = cast.status
            if status is not None and status.app_id == DASHCAST_APP and status.status_text == READY_TEXT:
                break
            if self._clock() >= deadline:
                if status is None or status.app_id != DASHCAST_APP:
                    raise CastError(f"{name} closed the board before it loaded.")
                log.info("%s never said it was ready; sending the address anyway", name)
                break
            self._sleep(0.2)

        def send(callback_function: Callable[[bool, dict | None], None]) -> None:
            controller.load_url(url, force=replace_page, callback_function=callback_function)

        # No answer is normal when the page replaces DashCast; only a refusal counts.
        if self._asked(name, send, min(self.timeout, 5.0)) is False:
            raise CastError(f"{name} would not open the board.")

    def quit(self, display_id: str) -> None:
        """Close whatever app the device is running."""
        cast = self._cast(display_id)
        try:
            cast.quit_app(timeout=self.timeout)
        except self._lib.Error as err:
            raise CastError(f"{cast.name or 'That screen'} did not close the board.") from err


# ---- what the hub uses ------------------------------------------------------


class BoardCaster:
    """Lists the screens the board can go on, and shows or stops it on one.

        caster = BoardCaster()
        await caster.start()                  # False when the library is missing
        caster.displays()                     # [{"id", "name", "model", "kind", "showing"}]
        await caster.show(id, "http://192.0.2.10:8380", zone="kitchen")
        await caster.stop_showing(id)
        await caster.tend()                   # every minute or so
        await caster.close()
    """

    def __init__(self, backend: Any = None, *, clock: Callable[[], float] = time.monotonic):
        self._backend = backend if backend is not None else PyChromecastBackend()
        self._clock = clock
        self._started = False
        # display id -> {"url", "zone", "replace_page", "drops": [times]}
        self._showing: dict[str, dict] = {}
        self._gave_up: dict[str, str] = {}
        self._lock = asyncio.Lock()

    @property
    def available(self) -> bool:
        return self._started

    async def start(self) -> bool:
        """Begin looking for Cast devices. False, and no harm done, without the library."""
        if self._started:
            return True
        try:
            await asyncio.to_thread(self._backend.start)
        except ImportError:
            log.info("pychromecast is not installed: casting the board is off")
            return False
        except OSError as err:
            log.warning("could not start looking for Cast devices: %s", err)
            return False
        self._started = True
        return True

    async def close(self) -> None:
        """Stop looking and let go of the devices. Boards on screens stay there."""
        if self._started:
            self._started = False
            await asyncio.to_thread(self._backend.close)

    def _display(self, display_id: str) -> Display:
        for display in self._backend.found():
            if display.id == display_id:
                return display
        raise CastError("That screen is not on the network just now.")

    def displays(self) -> list[dict]:
        """The devices the board can be shown on, by name."""
        if not self._started:
            return []
        out = []
        for display in sorted(self._backend.found(), key=lambda d: (d.name.lower(), d.id)):
            if not display.can_show:
                continue
            shown = self._showing.get(display.id)
            entry = {
                "id": display.id,
                "name": display.name,
                "model": display.model,
                "kind": display.kind,
                "showing": {"zone": shown["zone"], "url": shown["url"]} if shown else None,
            }
            if display.id in self._gave_up:
                entry["problem"] = self._gave_up[display.id]
            out.append(entry)
        return out

    async def show(self, display_id: str, base_url: str, zone: str | None = None, *, takeover: bool = False) -> dict:
        """Put the board on a screen.

        Refuses a screen that is busy with another app unless `takeover` is
        true, because opening the board there would stop it.
        """
        if not self._started:
            raise CastError(NOT_SET_UP)
        url = board_url(base_url, zone)
        async with self._lock:
            display = self._display(display_id)
            if not display.can_show:
                raise CastError(f"{display.name} has no screen.")
            try:
                running = await asyncio.to_thread(self._backend.running, display_id)
                if not takeover and not running.idle and not running.board:
                    raise CastError(f"{display.name} is busy with {running.app_name or 'something else'}.")
                replace_page = must_replace_page(url)
                await asyncio.to_thread(self._backend.load, display_id, url, replace_page)
            except CastError:
                if display_id not in self._showing:
                    await asyncio.to_thread(self._backend.release, display_id)
                raise
            self._gave_up.pop(display_id, None)
            self._showing[display_id] = {"url": url, "zone": zone or None, "replace_page": replace_page, "drops": []}
            log.info("board on %s: %s", display.name, url)
            return {"id": display_id, "name": display.name, "url": url, "zone": zone or None}

    async def stop_showing(self, display_id: str) -> bool:
        """Take the board off a screen. True if there was one to take off.

        Only ever closes the board: a screen that has since moved on to
        something else is left alone.
        """
        if not self._started:
            raise CastError(NOT_SET_UP)
        async with self._lock:
            self._display(display_id)
            self._showing.pop(display_id, None)
            self._gave_up.pop(display_id, None)
            try:
                running = await asyncio.to_thread(self._backend.running, display_id)
                if not running.board:
                    return False
                await asyncio.to_thread(self._backend.quit, display_id)
                return True
            finally:
                await asyncio.to_thread(self._backend.release, display_id)

    async def tend(self) -> dict[str, str]:
        """Look after the boards that are up. Call every minute or so.

        Returns what was done, by display id: "kept", "shown again", "taken
        over" (somebody cast something else, so the hub lets go), "gave up"
        or "unreachable".
        """
        done: dict[str, str] = {}
        if not self._started:
            return done
        async with self._lock:
            for display_id, shown in list(self._showing.items()):
                try:
                    running = await asyncio.to_thread(self._backend.running, display_id)
                except CastError:
                    done[display_id] = "unreachable"
                    continue
                if running.board:
                    done[display_id] = "kept"
                    continue
                if not running.idle:
                    del self._showing[display_id]
                    await asyncio.to_thread(self._backend.release, display_id)
                    done[display_id] = "taken over"
                    continue
                now = self._clock()
                shown["drops"] = [at for at in shown["drops"] if now - at < DROPS_WINDOW] + [now]
                if len(shown["drops"]) >= DROPS_ALLOWED:
                    del self._showing[display_id]
                    self._gave_up[display_id] = "This screen keeps closing the board."
                    await asyncio.to_thread(self._backend.release, display_id)
                    done[display_id] = "gave up"
                    log.info("giving up on %s: it keeps closing the board", display_id)
                    continue
                try:
                    await asyncio.to_thread(self._backend.load, display_id, shown["url"], shown["replace_page"])
                    done[display_id] = "shown again"
                except CastError:
                    done[display_id] = "unreachable"
        return done
