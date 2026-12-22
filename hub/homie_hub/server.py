"""The Homie hub.

Sits between Music Assistant and Homie's screens. It keeps a live picture of
every speaker and queue, gives each screen the state object it draws from
(ui/js/state.js), and turns button presses into Music Assistant commands.
The protocol the screens speak is in hub/PROTOCOL.md.
"""

from __future__ import annotations

import asyncio
import hashlib
import itertools
import json
import logging
import re
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from aiohttp import ClientError, ClientSession, ClientTimeout, FormData, WSMsgType, web

from . import __version__, elsewhere, model
from .cast import BoardCaster, CastError
from .firmware import FirmwareShelf
from .ma import MusicAssistant, MusicAssistantError
from .panels import PanelBook, PanelError, valid_id as valid_panel_id

log = logging.getLogger("homie.hub")

UPCOMING_LIMIT = 20
PICKS_LIMIT = 6
ART_SIZE = 256            # pixels asked of Music Assistant's own image resizer
ART_ADDRESSES = 400       # how many artwork addresses to remember
ART_CACHE = 48            # how many pictures to keep in memory
ART_MAX_BYTES = 1_500_000
VOICE_NOT_READY = "Voice search isn't set up yet."
VOICE_NOT_HEARD = "I didn't catch that. Hold the button and try again."
VOICE_FAILED = "I couldn't work out what was said. Try again in a moment."
VOICE_MAX_BYTES = 3_000_000   # about a minute of compressed speech
VOICE_LISTEN_SECONDS = 20     # give up if no recording arrives
VOICE_RESULTS_SECONDS = 60    # how long results wait for a choice
UNPLAYABLE_SECONDS = 30       # a song dropped sooner than this, unheard, could not be played
START_SECONDS = 25            # how long a speaker may take to begin playing
ADDED_WAIT_SECONDS = 4        # how long to look for a song just added before saying so anyway
# Commands that wait on Music Assistant finding a stream, which can take many
# seconds. They are answered in the background so the screen that sent one
# still gets its pings answered and can do other things meanwhile.
SLOW_COMMANDS = {"enqueue", "voicePick", "playPick", "showBoard", "stopBoard"}
TEND_SECONDS = 60             # how often to look after boards that are up on screens
# How a phone's browser names itself.
PHONE_BROWSER = re.compile(r"Mobi|Android|iPhone|iPod")
DUCK_TO = 0.3                 # music drops to this share of its level
DUCK_FLOOR = 4

# Words people say to a voice search that are not part of what they want.
_LEAD_INS = (
    "can you play", "could you play", "please play", "i want to hear", "i want to listen to",
    "search for", "look up", "look for", "find me", "find", "play me", "play", "put on", "queue up", "add",
)


def now_ms() -> int:
    return int(time.time() * 1000)


class CommandError(Exception):
    """Something a screen asked for that cannot be done; the text is shown."""


@dataclass
class SpeechToText:
    """A server offering the common /v1/audio/transcriptions interface."""

    url: str
    model: str = "Systran/faster-whisper-small"
    language: str = ""
    api_key: str = ""


def search_phrase(heard: str) -> str:
    """What to search for, from what was heard: no lead-in, no full stop."""
    text = heard.strip().strip("\"'“”").rstrip(".!?,").strip()
    lowered = text.lower()
    for lead in _LEAD_INS:
        if lowered.startswith(lead + " "):
            text = text[len(lead):].strip()
            break
    return text


@dataclass(eq=False)
class Screen:
    id: str
    ws: web.WebSocketResponse
    kind: str = "panel"
    label: str = ""
    name: str | None = None
    zone: str | None = None
    # Which panel this is, when it is one the hub keeps a name for.
    panel: str | None = None
    last_sent: str = field(default="", repr=False)


class Hub:
    def __init__(
        self, ma_url: str, ma_token: str, ui_dir: Path, hidden: set[str], stt: SpeechToText | None = None,
        firmware: FirmwareShelf | None = None,
        caster: BoardCaster | None = None,
        cast_url: str = "",
        panels: PanelBook | None = None,
    ):
        self.ma = MusicAssistant(ma_url, ma_token, self._on_ma_event, self._on_ma_connected)
        self.firmware = firmware or FirmwareShelf(None)
        # The panels the hub has met and their names. Given no folder to
        # keep them in, it remembers them until it stops.
        self.panels = panels if panels is not None else PanelBook(None)
        # Shows the board on Chromecast screens. None: this hub does not cast.
        self.caster = caster
        # The hub's address as a Chromecast can open it: a number, not a name
        # that only the home's own name server knows.
        self.cast_url = cast_url.rstrip("/")
        self.ui_dir = ui_dir
        self.hidden = hidden
        self.stt = stt
        # Speakers lowered for voice search: the level to go back to.
        self.ducked: dict[str, int] = {}
        # Speakers asked to play something that has not begun yet.
        self.starting: dict[str, dict] = {}
        # What each of those was asked for, to tell whether it is what began.
        self._asked: dict[str, dict] = {}
        # The song each speaker is on, and how much of it has been heard.
        self._on_now: dict[str, dict] = {}
        # When a screen last changed the song on a speaker.
        self._moved: dict[str, float] = {}
        self._unplayable_said: OrderedDict[str, None] = OrderedDict()
        self.players: dict[str, dict] = {}
        self.queues: dict[str, dict] = {}
        self.upcoming: dict[str, list[dict]] = {}
        self.picks: list[dict] = []
        self.screens: set[Screen] = set()
        self.events: dict[str, dict] = {}
        self.voice: dict[str, dict] = {}
        self.added_by: dict[str, str] = {}
        self.votes: dict[str, int] = {}
        self._pending_adds: list[dict] = []
        self._adding: set[tuple] = set()   # adds asked for and not yet answered
        self._pointed_out: list[str] = []  # queue rows already matched to an add
        self._live_since: dict[str, tuple[str, int]] = {}
        self._art_urls: OrderedDict[str, str] = OrderedDict()
        self._art_cache: OrderedDict[str, tuple[bytes, str]] = OrderedDict()
        self._http: ClientSession | None = None
        self._screen_ids = itertools.count(1)
        self._seq = itertools.count(1)
        self._broadcast_due = False
        self._refreshing: set[str] = set()
        self._tasks: set[asyncio.Task] = set()

    # ---- plumbing ---------------------------------------------------------

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def listeners(self, zone_id: str) -> int:
        return sum(1 for s in self.screens if s.zone == zone_id)

    def panels_here(self) -> dict[str, str | None]:
        """The named panels connected now, each with the speaker it is on."""
        return {s.panel: s.zone for s in self.screens if s.panel}

    # ---- Music Assistant side --------------------------------------------

    async def _on_ma_connected(self) -> None:
        players = await self.ma.command("players/all")
        queues = await self.ma.command("player_queues/all")
        self.players = {p["player_id"]: p for p in players or []}
        self.queues = {q["queue_id"]: q for q in queues or []}
        log.info("loaded %d players and %d queues", len(self.players), len(self.queues))
        for zone_id in {s.zone for s in self.screens if s.zone}:
            self._spawn(self._refresh_upcoming(zone_id))
        self._spawn(self._refresh_picks())
        self.schedule_broadcast()

    async def _on_ma_event(self, event: str, object_id: str | None, data: Any) -> None:
        if event in ("player_added", "player_updated") and isinstance(data, dict):
            self.players[data["player_id"]] = data
        elif event == "player_removed" and object_id:
            self.players.pop(object_id, None)
        elif event in ("queue_added", "queue_updated", "queue_items_updated") and isinstance(data, dict):
            qid = data["queue_id"]
            before = self.queues.get(qid) or {}
            self.queues[qid] = data
            self._watch_song(qid, before, data)
            self._settle_start(qid, data)
            moved = (
                event == "queue_items_updated"
                or before.get("current_index") != data.get("current_index")
                or before.get("items") != data.get("items")
            )
            if moved and self.listeners(qid):
                self._spawn(self._refresh_upcoming(qid))
        elif event == "queue_time_updated" and object_id in self.queues and isinstance(data, (int, float)):
            queue = self.queues[object_id]
            stamp = queue.get("elapsed_time_last_updated") or 0
            expected = (queue.get("elapsed_time") or 0) + (time.time() - stamp)
            queue["elapsed_time"] = float(data)
            queue["elapsed_time_last_updated"] = time.time()
            self._heard(object_id, float(data))
            if queue.get("state") == "playing" and abs(expected - data) < 1.5:
                # Screens count forward themselves; only a jump is news.
                return
        else:
            return
        self.schedule_broadcast()

    # ---- songs that would not play -----------------------------------------
    #
    # The music system passes over a song it cannot play (a service refused
    # it, a sign-in ran out) without telling anybody. On a screen that looks
    # like the song appearing and vanishing, so the hub works out when it has
    # happened and says so with an "unplayable" event.

    def _unplayable(self, zone: str, title: str, key: Any, quiet: bool = False) -> None:
        key = str(key or title)
        if not title or key in self._unplayable_said:
            return
        self._unplayable_said[key] = None
        while len(self._unplayable_said) > 200:
            self._unplayable_said.popitem(last=False)
        if quiet:
            return
        log.info("could not play %r on %s", title, zone)
        self.emit(zone, "unplayable", title=title)

    def _heard(self, zone: str, elapsed: float) -> None:
        song = self._on_now.get(zone)
        # A position from the song before can arrive late: one that is further
        # in than this song has been on is not this song's.
        if song and elapsed <= time.time() - song["since"] + 3:
            song["heard"] = max(song["heard"], elapsed)

    def _watch_song(self, zone: str, before: dict, data: dict) -> None:
        """Notice a song that came up and was dropped without being heard."""
        item = data.get("current_item") or {}
        qid = item.get("queue_item_id")
        song = self._on_now.get(zone)
        if song and song["qid"] == qid:
            self._heard(zone, float(data.get("elapsed_time") or 0))
            return
        now = time.time()
        if song and qid:
            was, new = before.get("current_index"), data.get("current_index")
            if (
                song["plays"]
                and song["heard"] < 1.5
                and now - song["since"] <= UNPLAYABLE_SECONDS
                and isinstance(was, int) and new == was + 1   # passed over, not replaced
                and self._moved.get(zone, 0) < song["since"]  # and nobody here skipped it
            ):
                self._unplayable(zone, song["title"], song["qid"])
        if not qid:
            self._on_now.pop(zone, None)
            return
        track = model.track_from_queue_item(item)
        media = item.get("media_item") or {}
        self._on_now[zone] = {
            "qid": qid, "title": track["title"], "since": now, "heard": 0.0,
            # A station has no length and no position to judge by.
            "plays": media.get("media_type") != "radio" and (track.get("duration") or 0) > 30,
        }

    def _settle_start(self, zone: str, data: dict) -> None:
        """Clear "starting" once the music is on, and check it is what was asked for."""
        mark = self.starting.get(zone)
        if mark is None or data.get("state") != "playing":
            return
        asked = self._asked.get(zone) or {}
        if asked.get("mark") is not mark:
            asked = {}
        item = data.get("current_item") or {}
        if asked.get("from") is not None and item.get("queue_item_id") == asked["from"]:
            return  # still on the song that was playing when it was asked for
        del self.starting[zone]
        self._asked.pop(zone, None)
        wanted = asked.get("is_it")
        if wanted and item and not wanted(item):
            # Something else came on: the one asked for was passed over.
            self._unplayable(zone, mark["title"], asked.get("key"))

    async def _refresh_upcoming(self, zone_id: str) -> None:
        if zone_id in self._refreshing:
            return
        self._refreshing.add(zone_id)
        try:
            await asyncio.sleep(0.15)  # let a burst of queue events settle
            queue = self.queues.get(zone_id) or {}
            index = queue.get("current_index")
            offset = 0 if index is None else index + 1
            items = await self.ma.command(
                "player_queues/items", queue_id=zone_id, limit=UPCOMING_LIMIT, offset=offset
            )
            items = items or []
            first = zone_id not in self.upcoming
            for item in items:
                # The music system marks a song it could not fetch and passes over it.
                if item.get("available") is False:
                    title = model.track_from_queue_item(item)["title"]
                    self._unplayable(zone_id, title, item.get("queue_item_id"), quiet=first)
            self.upcoming[zone_id] = [item for item in items if item.get("available") is not False]
            self._attribute(zone_id)
        except MusicAssistantError as err:
            log.warning("could not read the queue of %s: %s", zone_id, err)
        finally:
            self._refreshing.discard(zone_id)
        self.schedule_broadcast()

    def _attribute(self, zone_id: str) -> None:
        """Match songs just added to the queue items they became.

        That is how a queue row gets the name of the guest who added it, and
        how the "added" event can point screens at the new row.
        """
        cutoff = time.time() - 30
        self._pending_adds = [p for p in self._pending_adds if p["at"] > cutoff]
        # Newest first: the same song may already be further up the queue.
        for item in reversed(self.upcoming.get(zone_id, [])):
            qid = item.get("queue_item_id")
            if qid in self.added_by or qid in self._pointed_out:
                continue
            media = item.get("media_item") or {}
            for pending in self._pending_adds:
                if pending["zone"] != zone_id:
                    continue
                # The same address, or failing that the same name: a song can
                # come back under the address it has in the library.
                same_name = bool(pending["title"]) and (media.get("name") or "").casefold() == pending["title"].casefold()
                if media.get("uri") != pending["uri"] and not same_name:
                    continue
                if pending["by"]:
                    self.added_by[qid] = pending["by"]
                self._pointed_out.append(qid)
                del self._pointed_out[:-200]
                self._pending_adds.remove(pending)
                if not pending["said"]:
                    pending["said"] = True
                    self.emit(zone_id, "added", title=pending["title"] or "A song", by=pending["by"], qid=qid)
                break

    async def _added_anyway(self, pending: dict) -> None:
        """Say a song was added even though its row in the queue was not found."""
        await asyncio.sleep(ADDED_WAIT_SECONDS)
        if not pending["said"]:
            pending["said"] = True
            self.emit(pending["zone"], "added", title=pending["title"] or "A song", by=pending["by"], qid=None)

    async def _refresh_picks(self) -> None:
        picks: list[dict] = []
        for command, label in (("music/radios/library_items", "station"), ("music/playlists/library_items", "playlist")):
            try:
                items = await self.ma.command(command, limit=PICKS_LIMIT)
            except MusicAssistantError as err:
                log.warning("could not read %s: %s", command, err)
                continue
            for item in items or []:
                if item.get("uri") and item.get("name"):
                    source = model.source_name(item.get("provider"))
                    if source == "Library":
                        mappings = item.get("provider_mappings") or []
                        source = model.source_name(mappings[0].get("provider_domain")) if mappings else source
                    picks.append({"id": item["uri"], "title": item["name"], "note": f"{source} {label}".strip()})
        # Alternate stations and playlists so both kinds make the short list.
        stations = [p for p in picks if p["note"].endswith("station")]
        playlists = [p for p in picks if p["note"].endswith("playlist")]
        mixed = [p for pair in itertools.zip_longest(stations, playlists) for p in pair if p]
        self.picks = mixed[:PICKS_LIMIT]
        self.schedule_broadcast()

    # ---- artwork ----------------------------------------------------------

    def art(self, url: str | None) -> str | None:
        """The hub's own address for a picture.

        Screens load artwork from the hub, not from wherever it lives. A panel
        on a Bluetooth bridge may reach the home network but not the internet,
        and artwork for radio comes straight from the service. The hub only
        fetches addresses it handed out itself, so it is not an open relay.
        """
        if not url:
            return None
        if "/imageproxy/" in url:
            # Music Assistant can shrink its own pictures; ask for a small one.
            parts = urlsplit(url)
            query = dict(parse_qsl(parts.query), size=str(ART_SIZE), fmt="jpg")
            url = urlunsplit(parts._replace(query=urlencode(query)))
        key = hashlib.sha1(url.encode()).hexdigest()[:20]
        self._art_urls[key] = url
        self._art_urls.move_to_end(key)
        while len(self._art_urls) > ART_ADDRESSES:
            self._art_urls.popitem(last=False)
        return f"/homie/art/{key}"

    def _with_art(self, track: dict | None) -> dict | None:
        if track and track.get("image"):
            track["image"] = self.art(track["image"])
        return track

    async def handle_art(self, request: web.Request) -> web.Response:
        key = request.match_info["key"]
        headers = {"Cache-Control": "public, max-age=86400"}
        if key in self._art_cache:
            self._art_cache.move_to_end(key)
            body, kind = self._art_cache[key]
            return web.Response(body=body, content_type=kind, headers=headers)
        url = self._art_urls.get(key)
        if not url or self._http is None:
            raise web.HTTPNotFound()
        try:
            async with self._http.get(url) as response:
                kind = response.content_type or ""
                if response.status != 200 or not kind.startswith("image/"):
                    raise web.HTTPNotFound()
                # read() hands back whatever has arrived so far, so keep
                # reading until the picture is whole or clearly too big.
                chunks, size = [], 0
                async for chunk in response.content.iter_chunked(65536):
                    chunks.append(chunk)
                    size += len(chunk)
                    if size > ART_MAX_BYTES:
                        break
                body = b"".join(chunks)
        except (ClientError, asyncio.TimeoutError) as err:
            log.info("could not fetch artwork: %s", err)
            raise web.HTTPNotFound() from err
        if len(body) > ART_MAX_BYTES:
            raise web.HTTPNotFound()
        self._art_cache[key] = (body, kind)
        while len(self._art_cache) > ART_CACHE:
            self._art_cache.popitem(last=False)
        return web.Response(body=body, content_type=kind, headers=headers)

    # ---- screen side ------------------------------------------------------

    def emit(self, zone_id: str, kind: str, **data: Any) -> None:
        self.events[zone_id] = {"seq": next(self._seq), "type": kind, "at": now_ms(), "data": data}
        self.schedule_broadcast()

    def _starting(self, zone: str, title: str, by: str | None, is_it=None, key: Any = None) -> None:
        """Tell screens at once that something is on its way.

        A speaker can take several seconds to wake and begin a stream. Without
        this a press looks as if it did nothing.

        is_it, when one song was asked for, says whether a queue item is that
        song: if a different one comes on, the song could not be played.
        """
        mark = {"title": title, "by": by, "at": now_ms()}
        self.starting[zone] = mark
        queue = self.queues.get(zone) or {}
        playing = queue.get("state") == "playing"
        self._asked[zone] = {
            "mark": mark, "is_it": is_it, "key": key,
            # Music already on carries on for a moment: that is not the start.
            "from": (queue.get("current_item") or {}).get("queue_item_id") if playing else None,
        }
        self._moved[zone] = time.time()
        self.schedule_broadcast()

        async def give_up() -> None:
            await asyncio.sleep(START_SECONDS)
            if self.starting.get(zone) is mark:
                del self.starting[zone]
                self._asked.pop(zone, None)
                self.emit(zone, "stalled", title=title, by=by)

        self._spawn(give_up())

    def state_for(self, screen: Screen) -> dict:
        zones = model.sort_zones(
            [
                model.zone_summary(p, self.queues.get(pid), self.listeners(pid))
                for pid, p in self.players.items()
                if model.is_offered(p, self.hidden)
            ]
        )
        # Speakers that something other than Homie is playing on: an app
        # somebody cast from, or a source on the device itself.
        busy = elsewhere.report(self.players, self.queues)
        for zone in zones:
            other = busy.get(zone["id"])
            if other:
                zone["elsewhere"] = {
                    "app": other["app"],
                    "playback": other["playback"],
                    "title": (other["track"] or {}).get("title") or "",
                }
        state: dict[str, Any] = {
            "connected": self.ma.connected,
            "me": {
                "id": screen.id,
                "name": screen.name,
                # A panel the hub keeps a name for goes by that name, not by
                # what its firmware calls it.
                "label": self.panels.name(screen.panel) or screen.label,
                "panel": screen.panel,
            },
            "zone": None,
            "zones": zones,
            "elsewhere": None,
            # Screens the board can be shown on; empty when the hub does not cast.
            "displays": self.caster.displays() if self.caster else [],
            # Every panel the hub has met, connected now or not.
            "panels": self.panels.listing(self.panels_here()),
            "picks": self.picks,
            "voice": {"phase": "off", "text": "", "results": [], "owner": None, "by": None},
            "starting": self.starting.get(screen.zone) if screen.zone else None,
            "event": None,
        }
        player = self.players.get(screen.zone) if screen.zone else None
        if player:
            state["zone"] = {
                "id": screen.zone,
                "name": player.get("display_name") or player.get("name"),
                "kind": model.zone_kind(player),
            }
            state.update(
                model.zone_state(
                    player,
                    self.queues.get(screen.zone),
                    self.upcoming.get(screen.zone, []),
                    added_by=self.added_by,
                    votes=self.votes,
                )
            )
            track = state["track"]
            if track and track.get("live"):
                # Music Assistant does not say when a station moved to a new
                # song, so the hub notes the moment it first saw each one.
                seen = self._live_since.get(screen.zone)
                if not seen or seen[0] != track["id"]:
                    seen = self._live_since[screen.zone] = (track["id"], now_ms())
                state["position"], state["positionAt"] = 0, seen[1]
            self._with_art(track)
            for queued in state["queue"]:
                self._with_art(queued)
            if screen.zone in self.ducked:
                # volume is what people set; outputVolume is what is heard.
                state["ducked"] = True
                state["outputVolume"] = state["volume"]
                state["volume"] = self.ducked[screen.zone]
            state["voice"] = self.voice.get(screen.zone, state["voice"])
            state["event"] = self.events.get(screen.zone)
            other = busy.get(screen.zone)
            if other:
                self._with_art(other["track"])
                state["elsewhere"] = other
        else:
            state.update(model.zone_state(None, None, []))
        if not state["positionAt"]:
            state["positionAt"] = now_ms()
        return state

    def schedule_broadcast(self) -> None:
        if self._broadcast_due:
            return
        self._broadcast_due = True
        self._spawn(self._broadcast())

    async def _broadcast(self) -> None:
        await asyncio.sleep(0.08)
        self._broadcast_due = False
        for screen in list(self.screens):
            state = self.state_for(screen)
            # positionAt for a stopped speaker is "now" and changes every time;
            # leave it out of the comparison so idle screens stay quiet.
            compare = dict(state, positionAt=0) if state["playback"] == "stopped" else state
            encoded = json.dumps(compare, separators=(",", ":"), sort_keys=True)
            if encoded == screen.last_sent:
                continue
            screen.last_sent = encoded
            try:
                await screen.ws.send_json({"t": "state", "state": state})
            except (ConnectionError, RuntimeError):
                pass

    # ---- commands ---------------------------------------------------------

    async def _ask(self, zone: str, command: str, **args: Any) -> Any:
        """Send a command that should start playback; forget "starting" if refused."""
        try:
            return await self.ma.command(command, **args)
        except MusicAssistantError:
            self.starting.pop(zone, None)
            self._asked.pop(zone, None)
            self.schedule_broadcast()
            raise

    def _zone(self, screen: Screen) -> str:
        if not screen.zone or screen.zone not in self.players:
            raise CommandError("Tune in to a speaker first.")
        return screen.zone

    async def command(self, screen: Screen, name: str, args: dict) -> Any:
        handler = getattr(self, f"cmd_{name}", None)
        if handler is None:
            raise CommandError(f"Unknown command: {name}")
        return await handler(screen, **args)

    async def cmd_tuneIn(self, screen: Screen, zone: str = "", **_: Any) -> None:
        player = self.players.get(zone)
        if not player or not model.is_offered(player, self.hidden):
            raise CommandError("That speaker is not available.")
        screen.zone = zone
        self._spawn(self._refresh_upcoming(zone))
        self.emit(zone, "tuned", by=screen.name, zone=player.get("display_name") or player.get("name"))

    async def cmd_tuneOut(self, screen: Screen, **_: Any) -> None:
        screen.zone = None
        self.schedule_broadcast()

    # ---- the board on a Chromecast screen ---------------------------------

    def _caster(self) -> BoardCaster:
        if self.caster is None or not self.caster.available:
            raise CommandError("Casting is not set up on this hub.")
        return self.caster

    async def cmd_showBoard(self, screen: Screen, display: str = "", zone: str = "", **_: Any) -> dict:
        """Put the board on a screen, following the asker's speaker unless told another."""
        caster = self._caster()
        follow = zone or screen.zone or None
        if follow and follow not in self.players:
            raise CommandError("That speaker is not available.")
        if not self.cast_url:
            raise CommandError("The hub does not know its own address for a Chromecast. Set HOMIE_CAST_URL.")
        try:
            # Never taken over from here: a screen that is busy with something
            # else is refused, so nobody's film is stopped by a press.
            shown = await caster.show(str(display), self.cast_url, follow)
        except CastError as err:
            raise CommandError(str(err)) from err
        self.schedule_broadcast()
        return {"name": shown["name"], "zone": shown["zone"]}

    async def cmd_stopBoard(self, screen: Screen, display: str = "", **_: Any) -> dict:
        caster = self._caster()
        try:
            stopped = await caster.stop_showing(str(display))
        except CastError as err:
            raise CommandError(str(err)) from err
        self.schedule_broadcast()
        return {"stopped": stopped}

    async def _tend_boards(self) -> None:
        """Put back a board its screen has dropped; let go of one that was replaced."""
        while True:
            await asyncio.sleep(TEND_SECONDS)
            try:
                done = await self.caster.tend() if self.caster else {}
            except Exception:  # noqa: BLE001 - a screen misbehaving must not stop the hub
                log.exception("looking after the boards failed")
                continue
            if any(what != "kept" for what in done.values()):
                self.schedule_broadcast()

    async def cmd_setName(self, screen: Screen, name: str | None = None, **_: Any) -> None:
        screen.name = (name or "").strip()[:40] or None
        self.schedule_broadcast()

    # ---- panels and their names --------------------------------------------

    async def cmd_renamePanel(self, screen: Screen, panel: Any = None, name: Any = None, **_: Any) -> dict:
        """Give a panel a name; an empty one puts back a name of the hub's own."""
        try:
            entry = self.panels.rename(str(panel or ""), name)
        except PanelError as err:
            raise CommandError(str(err)) from err
        self.schedule_broadcast()
        return {"id": str(panel), "name": entry["name"], "named": entry["named"]}

    async def cmd_forgetPanel(self, screen: Screen, panel: Any = None, **_: Any) -> dict:
        """Drop a panel that has gone for good, and its name with it."""
        panel = str(panel or "")
        if panel in self.panels_here():
            # It would only be met again at once, under a new made-up name.
            raise CommandError("That panel is connected now. It can be forgotten once it is unplugged.")
        try:
            self.panels.forget(panel)
        except PanelError as err:
            raise CommandError(str(err)) from err
        self.schedule_broadcast()
        return {"forgotten": True}

    async def cmd_play(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        queue = self.queues.get(zone) or {}
        before = model.playback(queue, self.players.get(zone))
        if before == "playing":
            return
        if not queue.get("items"):
            raise CommandError("Nothing to play yet. Pick something first.")
        command = "player_queues/play" if queue.get("state") == "paused" else "player_queues/resume"
        current = queue.get("current_item") or {}
        self._starting(zone, model.track_from_queue_item(current)["title"] if current else "", screen.name)
        await self._ask(zone, command, queue_id=zone)
        self.emit(zone, "wake" if before == "stopped" else "play", by=screen.name)

    async def cmd_pause(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        await self.ma.command("player_queues/pause", queue_id=zone)
        self.emit(zone, "pause", by=screen.name)

    async def cmd_toggle(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        if model.playback(self.queues.get(zone), self.players.get(zone)) == "playing":
            await self.cmd_pause(screen)
        else:
            await self.cmd_play(screen)

    async def cmd_stop(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        await self.ma.command("player_queues/stop", queue_id=zone)
        self.schedule_broadcast()

    async def cmd_next(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        self._moved[zone] = time.time()
        await self.ma.command("player_queues/next", queue_id=zone)
        self.emit(zone, "skip", dir=1, by=screen.name)

    async def cmd_previous(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        self._moved[zone] = time.time()
        await self.ma.command("player_queues/previous", queue_id=zone)
        self.emit(zone, "skip", dir=-1, by=screen.name)

    async def cmd_setVolume(self, screen: Screen, volume: float = 0, **_: Any) -> None:
        zone = self._zone(screen)
        player = self.players[zone]
        level = max(0, min(100, int(round(volume))))
        if zone in self.ducked:
            # Lowered for voice search: remember the wish, apply it afterwards.
            self.ducked[zone] = level
            self.schedule_broadcast()
            return
        before = model.volume(player)
        if level == before:
            return
        group = player.get("type") == "group"
        # Remember the new level at once, so a fast knob turn builds on it
        # rather than on a value Music Assistant has not confirmed yet.
        player["group_volume" if group else "volume_level"] = level
        await self.ma.command(
            "players/cmd/group_volume" if group else "players/cmd/volume_set", player_id=zone, volume_level=level
        )
        crossed = level >= model.LOUD_AT > before
        if crossed:
            self.emit(zone, "loud", volume=level, by=screen.name)
        else:
            self.emit(zone, "volume", dir=1 if level > before else -1, volume=level, by=screen.name)

    async def cmd_nudgeVolume(self, screen: Screen, delta: float = 0, **_: Any) -> None:
        zone = self._zone(screen)
        current = self.ducked.get(zone, model.volume(self.players[zone]))
        await self.cmd_setVolume(screen, volume=current + delta)

    def _upcoming_item(self, zone: str, index: Any) -> dict:
        items = self.upcoming.get(zone, [])
        if not isinstance(index, int) or not 0 <= index < len(items):
            raise CommandError("That song is no longer in the queue.")
        return items[index]

    async def cmd_playQueueItem(self, screen: Screen, index: Any = None, **_: Any) -> None:
        zone = self._zone(screen)
        item = self._upcoming_item(zone, index)
        qid = item["queue_item_id"]
        self._starting(
            zone, model.track_from_queue_item(item)["title"], screen.name,
            is_it=lambda now: now.get("queue_item_id") == qid, key=qid,
        )
        await self._ask(zone, "player_queues/play_index", queue_id=zone, index=qid)
        self.emit(zone, "skip", dir=1, by=screen.name)

    async def cmd_boost(self, screen: Screen, index: Any = None, **_: Any) -> None:
        zone = self._zone(screen)
        item = self._upcoming_item(zone, index)
        qid = item["queue_item_id"]
        if index > 0:
            await self.ma.command("player_queues/move_item", queue_id=zone, queue_item_id=qid, pos_shift=-1)
        self.votes[qid] = self.votes.get(qid, 0) + 1
        title = model.track_from_queue_item(item)["title"]
        self.emit(zone, "boost", title=title, by=screen.name, qid=qid)

    async def cmd_enqueue(self, screen: Screen, track: dict | None = None, **_: Any) -> None:
        zone = self._zone(screen)
        uri = (track or {}).get("id")
        if not uri or "://" not in str(uri):
            raise CommandError("That song cannot be added.")
        title = (track or {}).get("title") or ""
        # A second press before the first is answered would add the song twice.
        key = (screen.id, zone, uri)
        if key in self._adding:
            raise CommandError("That one is already on its way.")
        stopped = model.playback(self.queues.get(zone), self.players.get(zone)) == "stopped"
        # On a quiet speaker the song is played, not queued, and is said at
        # once. Otherwise "added" waits until the song has a row to point at.
        pending = {"zone": zone, "uri": uri, "title": title, "by": screen.name, "at": time.time(), "said": stopped}
        self._pending_adds.append(pending)
        if stopped:

            def is_it(now: dict) -> bool:
                # The same address, or failing that the same name: a song can
                # come back under the address it has in the library.
                media = now.get("media_item") or {}
                return media.get("uri") == uri or (media.get("name") or "").casefold() == title.casefold()

            self._starting(zone, title, screen.name, is_it=is_it if title else None, key=uri)
        self._adding.add(key)
        try:
            await self._ask(zone, "player_queues/play_media", queue_id=zone, media=uri, option="play" if stopped else "add")
        except Exception:
            self._pending_adds[:] = [p for p in self._pending_adds if p is not pending]
            raise
        finally:
            self._adding.discard(key)
        if stopped:
            self.emit(zone, "added", title=title or "A song", by=screen.name, qid=None)
        elif not pending["said"]:
            self._spawn(self._added_anyway(pending))

    async def cmd_search(self, screen: Screen, text: str = "", **_: Any) -> list[dict]:
        text = text.strip()
        if not text:
            return []
        found = await self.ma.command("music/search", search_query=text, media_types=["track", "radio"], limit=8)
        found = found or {}
        results = [model.track_from_media_item(m) for m in (found.get("tracks") or [])]
        results += [model.track_from_media_item(m) for m in (found.get("radio") or [])[:4]]
        return [self._with_art(r) for r in results if r.get("id")][:10]

    async def cmd_playPick(self, screen: Screen, id: str = "", **_: Any) -> None:  # noqa: A002 - protocol name
        zone = self._zone(screen)
        pick = next((p for p in self.picks if p["id"] == id), None)
        if pick is None:
            raise CommandError("That pick is no longer on offer.")
        self._starting(zone, pick["title"], screen.name)
        await self._ask(zone, "player_queues/play_media", queue_id=zone, media=id, option="replace")
        self.emit(zone, "wake", by=screen.name)

    # ---- voice search -----------------------------------------------------

    async def _set_level(self, zone: str, level: int) -> None:
        player = self.players.get(zone)
        if not player:
            return
        group = player.get("type") == "group"
        player["group_volume" if group else "volume_level"] = level
        try:
            await self.ma.command(
                "players/cmd/group_volume" if group else "players/cmd/volume_set", player_id=zone, volume_level=level
            )
        except MusicAssistantError as err:
            log.warning("could not set the volume of %s: %s", zone, err)

    async def _duck(self, zone: str) -> None:
        """Lower the music so the microphone can hear the person."""
        if zone in self.ducked:
            return
        level = model.volume(self.players.get(zone))
        lowered = max(DUCK_FLOOR, int(round(level * DUCK_TO)))
        if lowered >= level:
            return
        self.ducked[zone] = level
        await self._set_level(zone, lowered)

    async def _unduck(self, zone: str) -> None:
        level = self.ducked.pop(zone, None)
        if level is not None:
            await self._set_level(zone, level)
        self.schedule_broadcast()

    def _voice_later(self, zone: str, owner: str, phases: tuple[str, ...], seconds: float) -> None:
        """Close the voice search if it is still stuck in one of these phases."""

        async def expire() -> None:
            await asyncio.sleep(seconds)
            voice = self.voice.get(zone) or {}
            if voice.get("owner") == owner and voice.get("phase") in phases:
                await self._voice_end(zone)

        self._spawn(expire())

    async def _voice_end(self, zone: str) -> None:
        self.voice.pop(zone, None)
        await self._unduck(zone)

    def _voice_fail(self, zone: str, screen: Screen, message: str) -> None:
        self.voice[zone] = {"phase": "error", "text": message, "results": [], "owner": screen.id, "by": screen.name}
        self.schedule_broadcast()
        self._voice_later(zone, screen.id, ("error",), 3.0)

    async def cmd_voiceStart(self, screen: Screen, **_: Any) -> None:
        zone = self._zone(screen)
        current = self.voice.get(zone) or {}
        if current.get("phase") in ("listening", "thinking") and current.get("owner") != screen.id:
            raise CommandError("Homie is already listening to someone else.")
        if self.stt is None:
            self._voice_fail(zone, screen, VOICE_NOT_READY)
            return
        self.voice[zone] = {"phase": "listening", "text": "", "results": [], "owner": screen.id, "by": screen.name}
        await self._duck(zone)
        self.emit(zone, "voice", by=screen.name)
        self._voice_later(zone, screen.id, ("listening",), VOICE_LISTEN_SECONDS)

    async def cmd_voiceStop(self, screen: Screen, **_: Any) -> None:
        """The person has finished talking; the recording is on its way."""
        zone = screen.zone
        voice = self.voice.get(zone or "") or {}
        if not zone or voice.get("owner") != screen.id or voice.get("phase") != "listening":
            return
        voice["phase"] = "thinking"
        await self._unduck(zone)
        self._voice_later(zone, screen.id, ("thinking",), VOICE_LISTEN_SECONDS)

    async def cmd_voiceCancel(self, screen: Screen, **_: Any) -> None:
        zone = screen.zone
        if zone and (self.voice.get(zone) or {}).get("owner") == screen.id:
            await self._voice_end(zone)

    async def cmd_voicePick(self, screen: Screen, index: Any = None, **_: Any) -> None:
        zone = self._zone(screen)
        voice = self.voice.get(zone) or {}
        results = voice.get("results") or []
        if voice.get("owner") != screen.id or not isinstance(index, int) or not 0 <= index < len(results):
            raise CommandError("That result is no longer on offer.")
        await self.cmd_enqueue(screen, track=results[index])
        await self._voice_end(zone)

    async def transcribe(self, audio: bytes, content_type: str) -> str:
        """Send a recording to the speech-to-text server and return the words."""
        assert self.stt is not None and self._http is not None
        extension = {"audio/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav",
                     "audio/mp4": "m4a", "audio/mpeg": "mp3"}.get(content_type.split(";")[0].strip(), "webm")
        form = FormData()
        form.add_field("file", audio, filename=f"clip.{extension}", content_type=content_type or "audio/webm")
        form.add_field("model", self.stt.model)
        form.add_field("response_format", "json")
        if self.stt.language:
            form.add_field("language", self.stt.language)
        headers = {"Authorization": f"Bearer {self.stt.api_key}"} if self.stt.api_key else {}
        url = self.stt.url.rstrip("/") + "/v1/audio/transcriptions"
        async with self._http.post(url, data=form, headers=headers, timeout=ClientTimeout(total=45)) as response:
            if response.status != 200:
                raise ClientError(f"speech-to-text answered {response.status}")
            body = await response.json(content_type=None)
        return str((body or {}).get("text") or "").strip()

    async def handle_voice(self, request: web.Request) -> web.Response:
        """A screen uploads what it recorded while the button was held."""
        screen = next((s for s in self.screens if s.id == request.match_info["screen"]), None)
        zone = screen.zone if screen else None
        voice = self.voice.get(zone or "") or {}
        if not screen or not zone or voice.get("owner") != screen.id or voice.get("phase") not in ("listening", "thinking"):
            return web.json_response({"ok": False, "error": "Not listening."}, status=409)
        if self.stt is None:
            return web.json_response({"ok": False, "error": VOICE_NOT_READY}, status=503)
        audio = await request.content.read(VOICE_MAX_BYTES + 1)
        while len(audio) <= VOICE_MAX_BYTES:
            more = await request.content.read(VOICE_MAX_BYTES + 1 - len(audio))
            if not more:
                break
            audio += more
        if len(audio) > VOICE_MAX_BYTES:
            self._voice_fail(zone, screen, VOICE_FAILED)
            await self._unduck(zone)
            return web.json_response({"ok": False, "error": "Recording too long."}, status=413)

        voice["phase"] = "thinking"
        await self._unduck(zone)
        try:
            heard = await self.transcribe(audio, request.content_type or "audio/webm")
        except (ClientError, asyncio.TimeoutError, ValueError) as err:
            log.warning("speech-to-text failed: %s", err)
            self._voice_fail(zone, screen, VOICE_FAILED)
            return web.json_response({"ok": False, "error": VOICE_FAILED}, status=502)
        phrase = search_phrase(heard)
        log.info("voice search on %s: %r (%d bytes of audio)", zone, phrase, len(audio))
        if not phrase:
            self._voice_fail(zone, screen, VOICE_NOT_HEARD)
            return web.json_response({"ok": True, "text": "", "results": 0})
        try:
            results = await self.cmd_search(screen, text=phrase)
        except MusicAssistantError as err:
            log.warning("search failed: %s", err)
            self._voice_fail(zone, screen, VOICE_FAILED)
            return web.json_response({"ok": False, "error": VOICE_FAILED}, status=502)
        if (self.voice.get(zone) or {}).get("owner") != screen.id:
            return web.json_response({"ok": True, "text": phrase, "results": 0})  # cancelled meanwhile
        self.voice[zone] = {
            "phase": "results", "text": phrase, "results": results, "owner": screen.id, "by": screen.name,
        }
        self.schedule_broadcast()
        self._voice_later(zone, screen.id, ("results",), VOICE_RESULTS_SECONDS)
        return web.json_response({"ok": True, "text": phrase, "results": len(results)})

    # ---- web --------------------------------------------------------------

    async def handle_health(self, _request: web.Request) -> web.Response:
        return web.json_response(
            {
                "ok": True,
                "name": "homie-hub",
                "version": __version__,
                "musicAssistant": self.ma.connected,
                "voice": self.stt is not None,
                "screens": len(self.screens),
                # The newest panel firmware on offer, if any has been published.
                "firmware": (self.firmware.latest() or {}).get("version"),
                "serverTime": now_ms(),
            }
        )

    async def handle_ws(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=25, max_msg_size=64 * 1024)
        await ws.prepare(request)
        screen = Screen(id=f"c{next(self._screen_ids)}", ws=ws)
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    data = json.loads(msg.data)
                except ValueError:
                    continue
                if not isinstance(data, dict):
                    continue
                kind = data.get("t")
                if kind == "ping":
                    await ws.send_json({"t": "pong", "at": data.get("at"), "serverTime": now_ms()})
                elif kind == "hello":
                    await self._hello(screen, data)
                elif kind == "cmd" and screen in self.screens:
                    if data.get("name") in SLOW_COMMANDS:
                        self._spawn(self._run(screen, data))
                    else:
                        await self._run(screen, data)
        finally:
            self.screens.discard(screen)
            if screen.panel and screen.panel not in self.panels_here():
                self.panels.left(screen.panel)
            if screen.zone and (self.voice.get(screen.zone) or {}).get("owner") == screen.id:
                # Never leave the music lowered because a screen went away.
                await self._voice_end(screen.zone)
            self.schedule_broadcast()
            log.info("screen %s (%s) left", screen.id, screen.label)
        return ws

    async def _hello(self, screen: Screen, data: dict) -> None:
        screen.kind = data.get("kind") if data.get("kind") in ("panel", "phone", "board") else "panel"
        screen.label = str(data.get("label") or "")[:60]
        screen.name = (str(data.get("name") or "").strip()[:40]) or None
        # A panel that says which panel it is gets a name the hub keeps.
        # One that does not (older firmware, or a page in a browser) is a
        # screen like any other and goes by its own label.
        given = valid_panel_id(data.get("panel")) if screen.kind == "panel" else None
        screen.panel = given if given and self.panels.meet(given) else None
        self.screens.add(screen)
        await screen.ws.send_json({"t": "welcome", "id": screen.id, "serverTime": now_ms()})
        log.info(
            "screen %s joined: %s %r%s", screen.id, screen.kind, self.panels.name(screen.panel) or screen.label,
            f" (panel {screen.panel})" if screen.panel else "",
        )
        zone = data.get("zone")
        if zone and zone in self.players and model.is_offered(self.players[zone], self.hidden):
            screen.zone = zone
            self._spawn(self._refresh_upcoming(zone))
        self.schedule_broadcast()

    async def _run(self, screen: Screen, data: dict) -> None:
        reply_id = data.get("id")
        args = data.get("args") if isinstance(data.get("args"), dict) else {}
        try:
            result = await self.command(screen, str(data.get("name") or ""), args)
            reply = {"t": "reply", "id": reply_id, "ok": True, "result": result}
        except CommandError as err:
            reply = {"t": "reply", "id": reply_id, "ok": False, "error": str(err)}
        except MusicAssistantError as err:
            log.warning("command %s failed: %s", data.get("name"), err)
            reply = {"t": "reply", "id": reply_id, "ok": False, "error": "The music system did not accept that."}
        except TypeError:
            reply = {"t": "reply", "id": reply_id, "ok": False, "error": "That command was not understood."}
        if reply_id is not None:
            try:
                await screen.ws.send_json(reply)
            except (ConnectionError, RuntimeError):
                pass

    def app(self) -> web.Application:
        @web.middleware
        async def no_cache(request: web.Request, handler):
            response = await handler(request)
            # Panels should pick up a new page as soon as the hub has one.
            response.headers.setdefault("Cache-Control", "no-cache")
            return response

        app = web.Application(middlewares=[no_cache])
        app.router.add_get("/homie/health", self.handle_health)
        app.router.add_get("/homie/ws", self.handle_ws)
        app.router.add_get("/homie/art/{key}", self.handle_art)
        app.router.add_post("/homie/voice/{screen}", self.handle_voice)
        self.firmware.add_routes(app)
        if self.ui_dir.is_dir():
            async def index(request: web.Request) -> web.StreamResponse:
                # The plain address gives each kind of device the page made
                # for it: a phone the remote, anything bigger the desktop
                # page. A Car Thing asks for its page by name and never comes
                # here. The panel as a Car Thing shows it is still there for
                # a desktop, at panel.html?pointer=1&fit=1.
                if PHONE_BROWSER.search(request.headers.get("User-Agent", "")):
                    raise web.HTTPFound("/phone.html")
                raise web.HTTPFound("/desktop.html")

            app.router.add_get("/", index)
            app.router.add_static("/", self.ui_dir)
        else:
            log.warning("no pages to serve: %s is not a folder", self.ui_dir)

        async def start(_app: web.Application) -> None:
            self._http = ClientSession(timeout=ClientTimeout(total=10))
            self._ma_task = asyncio.create_task(self.ma.run())
            # Only listens for Cast devices; nothing is shown until asked.
            if self.caster is not None and await self.caster.start():
                self._spawn(self._tend_boards())

        async def stop(_app: web.Application) -> None:
            self._ma_task.cancel()
            self.panels.close()
            if self.caster is not None:
                await self.caster.close()
            if self._http is not None:
                await self._http.close()

        app.on_startup.append(start)
        app.on_cleanup.append(stop)
        return app
