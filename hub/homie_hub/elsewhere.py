"""Notice music on a speaker that Homie did not start.

Somebody casts from the Spotify or Pandora app, or asks a Google speaker for a
song: the speaker is busy, and Homie's queue for it knows nothing about it.
This module reads that out of what Music Assistant already says about each
player. Pure functions, no network; nothing here controls a speaker.

How it is known. A Cast speaker tells every listener on the home network
which app it is running and what that app has loaded (title, artist, picture,
position). Music Assistant keeps a connection to each Cast speaker and passes
that on in the player it reports:

  active_source   its own id, or a queue's id, while Music Assistant plays.
                  The app's name in lower case ("spotify", "pandora",
                  "youtube_music") while another app has the speaker. An
                  address ("provider://audio_source/...") while something
                  comes in through Music Assistant itself.
  source_list     holds an entry for that app, with its name as the app spells
                  it and which of pause and skip it takes.
  current_media   what the app says it is playing.
  active_group    on a speaker that is only following a group, the group's id.

What can not be known this way: who is listening (no account is visible),
anything about a phone or computer playing to its own speakers, and anything
an app chooses not to report.

The result for one speaker, or None when nothing but Homie is there:

  {
    "app": "Spotify",        # name to show
    "appId": "spotify",      # Music Assistant's id for the source
    "kind": "app",           # "app": another app cast to the speaker
                             # "input": a socket on the device (line-in, TV)
                             # "source": another way in through Music
                             #           Assistant (a Spotify Connect or
                             #           AirPlay receiver it runs)
    "playback": "playing",   # or "paused"
    "track": {...} | None,   # shaped like Homie's other tracks; None when the
                             # app does not say what it is playing
    "position": 12.0,        # seconds, as of positionAt
    "positionAt": 1700000000000,
    "can": {"pause": True, "skip": True},
    "via": None,             # the group's id when the speaker is busy only
                             # because a group it belongs to is
  }

To watch a real house:  MA_URL=... MA_TOKEN=... python -m homie_hub.elsewhere
"""

from __future__ import annotations

import hashlib
from typing import Any, Iterable, Mapping

# Lower-case words that should not be shown with a plain capital letter.
_SPELLINGS = {"tv": "TV", "hdmi": "HDMI", "aux": "AUX", "usb": "USB", "cd": "CD", "fm": "FM", "am": "AM"}


def _state(player: Mapping[str, Any]) -> str:
    return str(player.get("playback_state") or player.get("state") or "idle")


def _source_entry(player: Mapping[str, Any], source_id: str) -> dict:
    for entry in player.get("source_list") or []:
        if isinstance(entry, Mapping) and entry.get("id") == source_id:
            return dict(entry)
    return {}


def app_name(source_id: str, entry: Mapping[str, Any] | None = None) -> str:
    """The name to show for a source: the app's own spelling when it gave one."""
    name = str((entry or {}).get("name") or "").strip()
    if name and name.lower() != "unknown app":
        return name
    if not source_id or source_id == "unknown_app":
        return "Another app"
    if "://" in source_id:
        # A source inside Music Assistant is named by an address.
        return "Another source"
    words = source_id.replace("_", " ").replace("-", " ").split()
    return " ".join(_SPELLINGS.get(w.lower(), w.capitalize()) for w in words) or "Another app"


def _track(media: Mapping[str, Any] | None, app: str) -> dict | None:
    """What the app says it is playing, in the shape of Homie's other tracks."""
    if not media:
        return None
    title = str(media.get("title") or "").strip()
    if not title:
        return None
    artist = str(media.get("artist") or "").strip()
    album = str(media.get("album") or "").strip()
    track: dict[str, Any] = {
        # The app's address for the song is not ours to play, so the id only
        # has to change when the song does.
        "id": "elsewhere:" + hashlib.sha1("|".join((app, title, artist, album)).encode()).hexdigest()[:10],
        "title": title,
        "artist": artist,
        "album": album,
        "source": app,
        "duration": media.get("duration") or 0,
        "bpm": None,
        "genres": [],
    }
    image = media.get("image_url")
    if isinstance(image, str) and image.startswith(("http://", "https://")):
        track["image"] = image
    if media.get("palette"):
        track["palette"] = media["palette"]
    return track


def _position(player: Mapping[str, Any], media: Mapping[str, Any] | None) -> tuple[float, int]:
    for holder in (media or {}, player):
        elapsed, stamp = holder.get("elapsed_time"), holder.get("elapsed_time_last_updated")
        if elapsed is not None and stamp:
            return float(elapsed), int(float(stamp) * 1000)
    return 0.0, 0


def elsewhere(player: Mapping[str, Any] | None, ours: Iterable[str] = ()) -> dict | None:
    """What is on one speaker that Homie did not put there, or None.

    `ours` is every id that means "Music Assistant's own queue": the ids of
    all players and all queues. The player's own id always counts.
    """
    if not player:
        return None
    state = _state(player)
    if state not in ("playing", "paused"):
        return None
    source = player.get("active_source")
    if not source or not isinstance(source, str):
        return None
    own = {player.get("player_id"), *ours}
    if source in own:
        return None

    entry = _source_entry(player, source)
    name = app_name(source, entry)
    if entry.get("is_input"):
        kind = "input"
    elif "://" in source:
        # Music Assistant names what comes in through itself by an address,
        # and an app on the speaker by the app's name.
        kind = "source"
    else:
        kind = "app"

    media = player.get("current_media") or None
    position, position_at = _position(player, media)
    return {
        "app": name,
        "appId": source,
        "kind": kind,
        "playback": state,
        "track": _track(media, name),
        "position": position,
        "positionAt": position_at,
        "can": {
            "pause": bool(entry.get("can_play_pause")),
            "skip": bool(entry.get("can_next_previous")),
        },
        "via": player.get("active_group") or player.get("synced_to") or None,
    }


def report(players: Mapping[str, Mapping[str, Any]], queues: Mapping[str, Any] | None = None) -> dict[str, dict]:
    """Every speaker that is busy with something else, by player id.

    Takes the hub's own `players` and `queues` as they are.
    """
    ours = {*players, *(queues or {})}
    found: dict[str, dict] = {}
    for player_id, player in players.items():
        if not player.get("available", True):
            continue
        busy = elsewhere(player, ours)
        if busy:
            found[player_id] = busy
    return found


def line(busy: Mapping[str, Any] | None) -> str:
    """One short line for a list of speakers: "Spotify: Song, Artist"."""
    if not busy:
        return ""
    track = busy.get("track") or {}
    what = ", ".join(part for part in (track.get("title"), track.get("artist")) if part)
    text = f"{busy['app']}: {what}" if what else str(busy["app"])
    return f"{text} (paused)" if busy.get("playback") == "paused" else text


# ---- looking at a real house ------------------------------------------------


async def watch(url: str, token: str, *, once: bool = False, out=print) -> None:
    """Print what is playing elsewhere, and again whenever it changes.

    Only listens: the two questions it asks Music Assistant are "which
    players" and "which queues".
    """
    import asyncio

    from .ma import MusicAssistant

    players: dict[str, dict] = {}
    queues: dict[str, dict] = {}
    last: list[Any] = [None]
    loaded = asyncio.Event()

    def name(player_id: str) -> str:
        player = players.get(player_id) or {}
        return player.get("display_name") or player.get("name") or player_id

    def show() -> None:
        found = report(players, queues)
        if found == last[0]:
            return
        last[0] = found
        if not found:
            out(f"{len(players)} speakers, none busy with anything else.")
            return
        for player_id, busy in sorted(found.items(), key=lambda kv: name(kv[0]).lower()):
            via = f" (with {name(busy['via'])})" if busy.get("via") else ""
            out(f"{name(player_id)}{via}: {line(busy)}")

    async def on_connected() -> None:
        players.clear()
        queues.clear()
        players.update({p["player_id"]: p for p in await client.command("players/all") or []})
        queues.update({q["queue_id"]: q for q in await client.command("player_queues/all") or []})
        show()
        loaded.set()

    async def on_event(event: str, object_id: str | None, data: Any) -> None:
        if event in ("player_added", "player_updated") and isinstance(data, dict):
            players[data["player_id"]] = data
        elif event == "player_removed" and object_id:
            players.pop(object_id, None)
        elif event in ("queue_added", "queue_updated") and isinstance(data, dict):
            queues[data["queue_id"]] = data
        else:
            return
        show()

    client = MusicAssistant(url, token, on_event, on_connected)
    running = asyncio.create_task(client.run())
    try:
        if once:
            await asyncio.wait_for(loaded.wait(), 30)
        else:
            await running
    finally:
        running.cancel()
        await asyncio.gather(running, return_exceptions=True)


def main() -> None:
    import asyncio
    import os
    import sys

    token = os.environ.get("MA_TOKEN", "").strip()
    if not token:
        sys.exit("MA_TOKEN is not set. Create a long-lived access token in Music Assistant and pass it in.")
    url = os.environ.get("MA_URL", "http://127.0.0.1:8095")
    try:
        asyncio.run(watch(url, token, once="--once" in sys.argv[1:]))
    except KeyboardInterrupt:
        pass
    except TimeoutError:
        sys.exit(f"Could not reach Music Assistant at {url}.")


if __name__ == "__main__":
    main()
