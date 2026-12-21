"""Run the hub: `python -m homie_hub`.

Settings come from the environment:

  MA_URL        Music Assistant's address. Default http://127.0.0.1:8095
  MA_TOKEN      A long-lived access token from Music Assistant. Required.
  HOMIE_PORT    Port the hub listens on. Default 8380
  HOMIE_UI_DIR  Folder holding the pages to serve. Default ./ui, then ../ui
  HOMIE_HIDE    Speakers not to offer, by name or id, separated by commas
  LOG_LEVEL     Default info
"""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from aiohttp import web

from .server import Hub


def main() -> None:
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "info").upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    token = os.environ.get("MA_TOKEN", "").strip()
    if not token:
        sys.exit("MA_TOKEN is not set. Create a long-lived access token in Music Assistant and pass it in.")

    ui_dir = os.environ.get("HOMIE_UI_DIR")
    if ui_dir:
        ui_path = Path(ui_dir)
    else:
        here = Path(__file__).resolve().parent.parent
        ui_path = next((p for p in (here / "ui", here.parent / "ui") if p.is_dir()), here / "ui")

    hidden = {name.strip().lower() for name in os.environ.get("HOMIE_HIDE", "").split(",") if name.strip()}
    hub = Hub(os.environ.get("MA_URL", "http://127.0.0.1:8095"), token, ui_path, hidden)
    web.run_app(hub.app(), port=int(os.environ.get("HOMIE_PORT", "8380")), print=None)


if __name__ == "__main__":
    main()
