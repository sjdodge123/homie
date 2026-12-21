"""Translate Music Assistant's players and queues into Homie's state.

Pure functions, no network. The shape produced here is the state object
documented at the top of ui/js/state.js, plus the two extra track fields
described in hub/PROTOCOL.md.
"""

from __future__ import annotations

import hashlib
from typing import Any

LOUD_AT = 85

# Friendly names for where a song comes from. Provider ids can carry an
# instance suffix ("pandora--jVC6kzZY"), so only the part before "--" counts.
SOURCE_NAMES = {
    "apple_music": "Apple Music",
    "builtin": "Music Assistant",
    "deezer": "Deezer",
    "filesystem_local": "Library",
    "filesystem_smb": "Library",
    "iheartradio": "iHeartRadio",
    "library": "Library",
    "pandora": "Pandora",
    "plex": "Plex",
    "qobuz": "Qobuz",
    "radiobrowser": "Radio",
    "siriusxm": "SiriusXM",
    "soundcloud": "SoundCloud",
    "spotify": "Spotify",
    "tidal": "Tidal",
    "tunein": "TuneIn",
    "ytmusic": "YouTube Music",
}


def source_name(provider: str | None) -> str:
    if not provider:
        return ""
    key = provider.split("--", 1)[0]
    return SOURCE_NAMES.get(key, key.replace("_", " ").title())


def _genres(*holders: dict | None) -> list[str]:
    """Collect genre text, most specific holder first, without repeats."""
    out: list[str] = []
    for holder in holders:
        meta = (holder or {}).get("metadata") or {}
        for genre in meta.get("genres") or []:
            if isinstance(genre, str) and genre and genre not in out:
                out.append(genre)
    return out


def _image_url(image: dict | None) -> str | None:
    if not image:
        return None
    path = image.get("path")
    if path and image.get("remotely_accessible") and str(path).startswith("http"):
        return path
    return None


def _short_hash(*parts: str) -> str:
    return hashlib.sha1("|".join(parts).encode()).hexdigest()[:10]


def _split_name(name: str) -> tuple[str | None, str]:
    """Queue items are named "Artist - Title" when there is an artist."""
    if " - " in name:
        artist, title = name.split(" - ", 1)
        return artist.strip() or None, title.strip()
    return None, name


def track_from_queue_item(item: dict, player: dict | None = None) -> dict:
    """A queue item (the playing song or one further down) as a Homie track."""
    media = item.get("media_item") or {}
    artists = media.get("artists") or []
    fallback_artist, fallback_title = _split_name(item.get("name") or "")
    album = media.get("album") or {}
    details = item.get("streamdetails") or {}

    track: dict[str, Any] = {
        "id": item.get("queue_item_id"),
        "title": media.get("name") or fallback_title,
        # Only split the item's name when there is nothing better: a station
        # called "8 - 80s on 8" is not a song by an artist called "8".
        "artist": ", ".join(a.get("name", "") for a in artists if a.get("name"))
        or ("" if media else fallback_artist or ""),
        "album": album.get("name") or "",
        "source": source_name(details.get("provider") or media.get("provider")),
        "duration": item.get("duration") or media.get("duration") or 0,
        "bpm": None,
        "genres": _genres(media, album, *artists),
    }

    image = _image_url(item.get("image"))
    current = (player or {}).get("current_media") or {}
    if current.get("queue_item_id") == item.get("queue_item_id"):
        # The player's view of the playing song has a resized picture and the
        # colours taken from it.
        image = current.get("image_url") or image
        if current.get("palette"):
            track["palette"] = current["palette"]
        if media.get("media_type") == "radio" and current.get("title"):
            # A station: the queue item is the station itself, and the player
            # knows which song the station is on right now.
            station = track["title"]
            if current.get("artist"):
                track["title"], track["artist"] = current["title"], current["artist"]
                track["album"] = current.get("album") or station
            elif current["title"] != station:
                track["artist"], track["album"] = current["title"], station
            track["duration"] = current.get("duration") or track["duration"]
            # The queue item stays the same while the station moves from song
            # to song, so the id has to change with the song for screens to
            # notice a new one.
            track["id"] = f"{track['id']}#{_short_hash(track['title'], track['artist'])}"
        if media.get("media_type") == "radio" and not track["duration"]:
            # A live stream has no length to measure a position against.
            track["live"] = True
    if image:
        track["image"] = image
    return track


def track_from_media_item(media: dict) -> dict:
    """A search result or library item as a Homie track. id is its address."""
    artists = media.get("artists") or []
    album = media.get("album") or {}
    kind = media.get("media_type")
    track: dict[str, Any] = {
        "id": media.get("uri"),
        "title": media.get("name") or "",
        "artist": ", ".join(a.get("name", "") for a in artists if a.get("name"))
        or ("Station" if kind == "radio" else "Playlist" if kind == "playlist" else ""),
        "album": album.get("name") or "",
        "source": source_name(media.get("provider")),
        "duration": media.get("duration") or 0,
        "bpm": None,
        "genres": _genres(media, album, *artists),
    }
    image = _image_url(media.get("image")) or next(
        (u for u in map(_image_url, (media.get("metadata") or {}).get("images") or []) if u), None
    )
    if image:
        track["image"] = image
    return track


def playback(queue: dict | None, player: dict | None) -> str:
    """'playing', 'paused' or 'stopped'.

    Music Assistant reports "idle" both for an empty queue and for a loaded
    one that is not running. Homie only naps when there is nothing to resume.
    """
    state = (queue or {}).get("state") or (player or {}).get("state") or "idle"
    if state == "playing":
        return "playing"
    item = (queue or {}).get("current_item")
    if state == "paused" and item:
        return "paused"
    if item:
        duration = item.get("duration") or 0
        elapsed = (queue or {}).get("elapsed_time") or 0
        if not duration or elapsed < duration - 2:
            return "paused"
    return "stopped"


def volume(player: dict | None) -> int:
    if not player:
        return 0
    level = player.get("group_volume") if player.get("type") == "group" else player.get("volume_level")
    if level is None:
        level = player.get("volume_level") or 0
    return max(0, min(100, int(round(level))))


def zone_kind(player: dict) -> str:
    if player.get("type") == "group":
        return "Speaker group"
    model = ((player.get("device_info") or {}).get("model") or "").lower()
    if "hub" in model or "display" in model or "tv" in model or "chromecast" in model:
        return "Screen"
    return "Speaker"


def is_offered(player: dict, hidden: set[str]) -> bool:
    """Whether a player should be offered as a speaker to tune in to."""
    if not player.get("available") or not player.get("enabled", True):
        return False
    if player.get("hide_in_ui"):
        return False
    name = (player.get("display_name") or player.get("name") or "").strip().lower()
    return name not in hidden and player.get("player_id") not in hidden


def zone_summary(player: dict, queue: dict | None, listeners: int) -> dict:
    state = playback(queue, player)
    item = (queue or {}).get("current_item") if state != "stopped" else None
    title = ""
    if item:
        title = (item.get("media_item") or {}).get("name") or _split_name(item.get("name") or "")[1]
    return {
        "id": player["player_id"],
        "name": player.get("display_name") or player.get("name") or "Speaker",
        "kind": zone_kind(player),
        "playback": state,
        "title": title,
        "listeners": listeners,
    }


def sort_zones(zones: list[dict]) -> list[dict]:
    """Groups first, then speakers, then screens; alphabetical within each."""
    order = {"Speaker group": 0, "Speaker": 1, "Screen": 2}
    return sorted(zones, key=lambda z: (order.get(z["kind"], 3), z["name"].lower()))


def zone_state(
    player: dict | None,
    queue: dict | None,
    upcoming: list[dict],
    *,
    added_by: dict[str, str] | None = None,
    votes: dict[str, int] | None = None,
) -> dict:
    """Everything in the state object that describes one speaker's music."""
    state = playback(queue, player)
    item = (queue or {}).get("current_item") if state != "stopped" else None
    level = volume(player)
    added_by = added_by or {}
    votes = votes or {}

    items = []
    for entry in upcoming:
        track = track_from_queue_item(entry)
        qid = entry.get("queue_item_id")
        track["qid"] = qid
        track["addedBy"] = added_by.get(qid)
        track["votes"] = votes.get(qid, 0)
        items.append(track)

    stamp = (queue or {}).get("elapsed_time_last_updated")
    position = float((queue or {}).get("elapsed_time") or 0) if item else 0
    track = track_from_queue_item(item, player) if item else None
    if track and track.get("live"):
        # The queue's clock counts from when the station was tuned, which says
        # nothing about the song. Count from when this song came on instead.
        position = 0
        stamp = ((player or {}).get("current_media") or {}).get("elapsed_time_last_updated") or stamp
    return {
        "playback": state,
        "track": track,
        "position": position,
        "positionAt": int(stamp * 1000) if stamp and item else 0,
        "bpm": None,
        "volume": level,
        "outputVolume": level,
        "ducked": False,
        "queue": items,
    }
