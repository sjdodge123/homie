"""Run the hub: `python -m homie_hub`.

Settings come from the environment:

  MA_URL        Music Assistant's address. Default http://127.0.0.1:8095
  MA_TOKEN      A long-lived access token from Music Assistant. Required.
  HOMIE_PORT    Port the hub listens on. Default 8380
  HOMIE_UI_DIR  Folder holding the pages to serve. Default ./ui, then ../ui
  HOMIE_HIDE    Speakers not to offer, by name or id, separated by commas
  STT_URL       Speech-to-text server for voice search, e.g. http://host:8000.
                Any server with the /v1/audio/transcriptions interface works.
                Leave unset and voice search politely says it is not set up.
  STT_MODEL     Model to ask for. Default Systran/faster-whisper-small
  STT_LANGUAGE  Language people will speak, e.g. en. Default: detect it
  STT_API_KEY   Key for the speech-to-text server, if it wants one
  LOG_LEVEL     Default info
"""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from aiohttp import web

from .server import Hub, SpeechToText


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
    stt = None
    if os.environ.get("STT_URL", "").strip():
        stt = SpeechToText(
            url=os.environ["STT_URL"].strip(),
            model=os.environ.get("STT_MODEL", "").strip() or "Systran/faster-whisper-small",
            language=os.environ.get("STT_LANGUAGE", "").strip(),
            api_key=os.environ.get("STT_API_KEY", "").strip(),
        )
    hub = Hub(os.environ.get("MA_URL", "http://127.0.0.1:8095"), token, ui_path, hidden, stt)
    web.run_app(hub.app(), port=int(os.environ.get("HOMIE_PORT", "8380")), print=None)


if __name__ == "__main__":
    main()
