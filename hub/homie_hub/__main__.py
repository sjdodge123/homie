"""Run the hub: `python -m homie_hub`.

Settings come from the environment:

  MA_URL        Music Assistant's address. Default http://127.0.0.1:8095
  MA_TOKEN      A long-lived access token from Music Assistant. Required.
  HOMIE_PORT    Port the hub listens on. Default 8380
  HOMIE_UI_DIR  Folder holding the pages to serve. Default ./ui, then ../ui
  HOMIE_HIDE    Speakers not to offer, by name or id, separated by commas
  HOMIE_STATE_DIR       Folder to keep what the hub remembers in: the names
                        given to panels. Left unset, they last only until
                        the hub stops.
  HOMIE_FIRMWARE_DIR    Folder to keep published panel firmware in. Left
                        unset, the hub offers panels no updates.
  HOMIE_FIRMWARE_TOKEN  What a publisher must present to upload firmware.
                        Without it the hub reads the token from a file named
                        upload-token in that folder; with neither, uploads
                        are refused.
  HOMIE_CAST            "off" keeps the hub from looking for Chromecast
                        screens to show the board on. Default: on, when the
                        PyChromecast library is installed.
  HOMIE_CAST_URL        The hub's address as a Chromecast can open it, such as
                        http://192.168.1.10:8380. Chromecasts ignore a home's
                        own name server, so this has to be a number or a name
                        that resolves publicly. Default: this machine's
                        address on the home network and HOMIE_PORT.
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

from .cast import BoardCaster
from .firmware import FirmwareShelf
from .panels import PanelBook
from .server import Hub, SpeechToText


def own_address() -> str:
    """This machine's address on the home network, or "" if it has none."""
    import socket

    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # Nothing is sent: connecting a UDP socket only picks the way out.
        probe.connect(("192.0.2.1", 9))
        return probe.getsockname()[0]
    except OSError:
        return ""
    finally:
        probe.close()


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
    firmware_dir = os.environ.get("HOMIE_FIRMWARE_DIR", "").strip()
    firmware = FirmwareShelf(Path(firmware_dir) if firmware_dir else None, os.environ.get("HOMIE_FIRMWARE_TOKEN", ""))
    state_dir = os.environ.get("HOMIE_STATE_DIR", "").strip()
    if not state_dir:
        logging.getLogger("homie.hub").warning(
            "HOMIE_STATE_DIR is not set: the names given to panels will be forgotten when the hub stops"
        )
    panels = PanelBook(Path(state_dir) if state_dir else None)
    port = int(os.environ.get("HOMIE_PORT", "8380"))
    caster = None if os.environ.get("HOMIE_CAST", "").strip().lower() == "off" else BoardCaster()
    cast_url = os.environ.get("HOMIE_CAST_URL", "").strip()
    if not cast_url and own_address():
        cast_url = f"http://{own_address()}:{port}"
    hub = Hub(os.environ.get("MA_URL", "http://127.0.0.1:8095"), token, ui_path, hidden, stt, firmware, caster, cast_url, panels)
    web.run_app(hub.app(), port=port, print=None)


if __name__ == "__main__":
    main()
