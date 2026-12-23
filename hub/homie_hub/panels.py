"""The panels this hub has met, and the name each one goes by.

Every panel runs the same firmware, so nothing built into a panel can say
which one it is. Instead a panel works out an id from its own hardware
(firmware/panel/identity.sh) and gives it when it says hello. The hub keeps a
name for each id: one it makes up to begin with ("Panel 1", "Panel 2"), which
a person can change from the hub's pages. The panel shows that name, so the
one on the wall and the one in the shed can be told apart.

The names are kept in one small file, panels.json, in the folder the hub is
given for what it remembers (HOMIE_STATE_DIR). With no folder they last until
the hub stops.

The id is whatever the panel sends, within reason. It is not a secret and
proves nothing: it only says which name to use.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Callable

log = logging.getLogger("homie.panels")

FILE = "panels.json"
PANEL_ID = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
NAME_MAX = 30            # what fits beside a heading on a panel's screen
PANELS_MAX = 100         # more than any home has; a limit on what one bad page can fill
DEFAULT_NAME = re.compile(r"^Panel (\d+)$")
# A panel coming and going changes only when it was last seen. That is not
# worth a write each time, so it is saved at most this often and at shutdown.
SEEN_SAVE_MS = 10 * 60 * 1000


class PanelError(Exception):
    """A change to a panel that cannot be made; the text is shown."""


def now_ms() -> int:
    return int(time.time() * 1000)


def valid_id(value: Any) -> str | None:
    """The id a panel gave, or None if it is not one the hub will keep."""
    return value if isinstance(value, str) and PANEL_ID.match(value) else None


def tidy_name(value: Any) -> str:
    """A name as it will be kept: one line, no stray spaces, not too long."""
    text = "".join(ch if ch.isprintable() else " " for ch in str(value or ""))
    return " ".join(text.split())[:NAME_MAX].strip()


class PanelBook:
    def __init__(self, folder: Path | None, clock: Callable[[], int] = now_ms):
        self.folder = folder
        self._clock = clock
        self._panels: dict[str, dict] = {}
        self._unsaved = False
        self._saved_at = 0
        self._load()

    # ---- what is known ----------------------------------------------------

    def __len__(self) -> int:
        return len(self._panels)

    def __contains__(self, panel_id: object) -> bool:
        return panel_id in self._panels

    def name(self, panel_id: str | None) -> str | None:
        panel = self._panels.get(panel_id or "")
        return panel["name"] if panel else None

    def listing(self, connected: dict[str, str | None]) -> list[dict]:
        """Every panel, by name. connected: the ids here now, each with its speaker."""
        rows = [
            {
                "id": panel_id,
                "name": panel["name"],
                "named": panel["named"],
                "connected": panel_id in connected,
                "zone": connected.get(panel_id),
                "firstSeen": panel["firstSeen"],
                "lastSeen": panel["lastSeen"],
            }
            for panel_id, panel in self._panels.items()
        ]
        return sorted(rows, key=lambda row: (row["name"].casefold(), row["id"]))

    # ---- panels coming and going ------------------------------------------

    def meet(self, panel_id: str) -> dict | None:
        """A panel has connected: note it, and learn it if it is new.

        None when it is new and the book is full; the panel is then treated
        as one with no id.
        """
        now = self._clock()
        panel = self._panels.get(panel_id)
        if panel is None:
            if len(self._panels) >= PANELS_MAX:
                log.warning("not keeping a name for panel %s: %d are known already", panel_id, PANELS_MAX)
                return None
            panel = self._panels[panel_id] = {
                "name": self._default_name(), "named": False, "firstSeen": now, "lastSeen": now,
            }
            log.info("met a new panel, %s: calling it %r", panel_id, panel["name"])
            self.save()
            return panel
        panel["lastSeen"] = now
        self._save_later()
        return panel

    def left(self, panel_id: str) -> None:
        """A panel's last connection has closed."""
        panel = self._panels.get(panel_id)
        if panel is not None:
            panel["lastSeen"] = self._clock()
            self._save_later()

    # ---- changes a person makes -------------------------------------------

    def rename(self, panel_id: str, name: Any) -> dict:
        """Give a panel a name. An empty one puts back a name of the hub's own."""
        panel = self._panels.get(panel_id)
        if panel is None:
            raise PanelError("That panel is not one this hub knows.")
        name = tidy_name(name)
        if not name:
            if panel["named"]:
                panel["named"] = False
                panel["name"] = self._default_name(but_not=panel_id)
                self.save()
            return panel
        others = (other for other_id, other in self._panels.items() if other_id != panel_id)
        taken = any(other["name"].casefold() == name.casefold() for other in others)
        if taken:
            raise PanelError(f"Another panel is already called {name}.")
        if panel["name"] != name or not panel["named"]:
            panel["name"], panel["named"] = name, True
            self.save()
        return panel

    def forget(self, panel_id: str) -> None:
        if self._panels.pop(panel_id, None) is None:
            raise PanelError("That panel is not one this hub knows.")
        self.save()

    def _default_name(self, but_not: str | None = None) -> str:
        """"Panel" and the lowest number no other panel is using."""
        used = {panel["name"].casefold() for panel_id, panel in self._panels.items() if panel_id != but_not}
        number = 1
        while f"panel {number}" in used:
            number += 1
        return f"Panel {number}"

    # ---- keeping it -------------------------------------------------------

    def _load(self) -> None:
        if self.folder is None:
            return
        path = self.folder / FILE
        try:
            text = path.read_text()
        except FileNotFoundError:
            return
        except OSError as err:
            log.warning("could not read %s: %s", path, err)
            return
        try:
            found = json.loads(text)
            rows = found["panels"]
            if not isinstance(rows, list):
                raise ValueError("panels is not a list")
        except (ValueError, KeyError, TypeError) as err:
            # Keep what was there for a person to look at; never write over it.
            aside = path.with_name(FILE + ".unreadable")
            log.warning("%s makes no sense (%s); moved to %s and starting with no panels", path, err, aside.name)
            try:
                os.replace(path, aside)
            except OSError:
                pass
            return
        for row in rows:
            panel_id = valid_id(row.get("id")) if isinstance(row, dict) else None
            name = tidy_name(row.get("name")) if panel_id else ""
            if not panel_id or not name or panel_id in self._panels or len(self._panels) >= PANELS_MAX:
                continue
            first, last = row.get("firstSeen"), row.get("lastSeen")
            self._panels[panel_id] = {
                "name": name,
                "named": row.get("named") is True,
                "firstSeen": first if isinstance(first, int) else 0,
                "lastSeen": last if isinstance(last, int) else 0,
            }
        log.info("%d panels known", len(self._panels))

    def _save_later(self) -> None:
        self._unsaved = True
        if self._clock() - self._saved_at >= SEEN_SAVE_MS:
            self.save()

    def save(self) -> None:
        """Write the book down now. Without a folder there is nowhere to."""
        self._unsaved = False
        self._saved_at = self._clock()
        if self.folder is None:
            return
        rows = [{"id": panel_id, **panel} for panel_id, panel in self._panels.items()]
        path = self.folder / FILE
        part = path.with_name(FILE + ".part")
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            # Beside its final name, then moved into place, so a hub stopped
            # half-way through never leaves half a file.
            part.write_text(json.dumps({"version": 1, "panels": rows}, indent=1) + "\n")
            os.replace(part, path)
        except OSError as err:
            log.warning("could not save %s: %s (names are kept until the hub stops)", path, err)

    def close(self) -> None:
        if self._unsaved:
            self.save()
