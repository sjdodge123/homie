"""A shelf for panel firmware: the hub keeps the latest build for panels to fetch.

The build machine publishes a build here (scripts/publish-firmware.sh), and a
panel that is plugged into a computer asks whether there is a newer one than
it runs. What is kept is an ordinary Nix binary cache, plus one small file,
latest.json, naming the newest build.

Beside the cache sits the installer: the whole-system image a browser writes
onto a stock Car Thing over USB when a new panel is set up from the hub's
pages. It is served in pieces (range requests), since it runs to gigabytes.

The hub does not decide what a panel will install. Every store path in the
cache is signed by the build machine, and a panel only accepts paths signed
with the key built into its own firmware. So a wrong or tampered upload can
waste the hub's disk, but it cannot get onto a panel. Uploads still need a
token, to keep the shelf from being filled by anyone on the network.
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
from pathlib import Path

from aiohttp import web

log = logging.getLogger("homie.firmware")

# The only names a Nix binary cache uses. Nothing else is stored or served.
CACHE_NAMES = re.compile(r"^(nix-cache-info|[0-9a-z]{32}\.narinfo|nar/[0-9a-z]{32,64}\.nar(\.(zst|xz|bz2))?)$")
# The installer's files: its list of steps, the images those name, and the
# two small programs that get a Car Thing ready to be written to.
INSTALLER_NAMES = re.compile(
    r"^(meta\.json|env\.txt|sha256sums\.txt|bootfs\.bin|rootfs\.img|boot/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(bin|img))$"
)
INSTALLER_MAX_BYTES = 6 * 1024**3
STORE_PATH = re.compile(r"^/nix/store/[0-9a-z]{32}-[A-Za-z0-9._+?=-]+$")
LATEST_MAX_BYTES = 4096
FILE_MAX_BYTES = 2 * 1024**3
TOKEN_FILE = "upload-token"


class FirmwareShelf:
    def __init__(self, folder: Path | None, token: str = ""):
        self.folder = folder
        self._token = token.strip()

    # ---- what is there ----------------------------------------------------

    def latest(self) -> dict | None:
        """The newest published build, or None when there is none to offer."""
        if self.folder is None:
            return None
        try:
            found = json.loads((self.folder / "latest.json").read_text())
        except (OSError, ValueError):
            return None
        return found if _is_latest(found) else None

    def _upload_token(self) -> str:
        """From the environment, or from a file beside the builds."""
        if self._token:
            return self._token
        if self.folder is None:
            return ""
        try:
            return (self.folder / TOKEN_FILE).read_text().strip()
        except OSError:
            return ""

    # ---- routes -----------------------------------------------------------

    def add_routes(self, app: web.Application) -> None:
        app.router.add_get("/homie/firmware/latest.json", self.handle_latest)
        app.router.add_put("/homie/firmware/latest.json", self.handle_put_latest)
        app.router.add_get("/homie/firmware/cache/{name:.+}", self.handle_get)
        app.router.add_put("/homie/firmware/cache/{name:.+}", self.handle_put)
        app.router.add_get("/homie/firmware/installer/{name:.+}", self.handle_get_installer)
        app.router.add_put("/homie/firmware/installer/{name:.+}", self.handle_put_installer)

    async def handle_latest(self, _request: web.Request) -> web.Response:
        found = self.latest()
        if found is None:
            raise web.HTTPNotFound(text="No firmware has been published.")
        return web.json_response(found)

    async def handle_get(self, request: web.Request) -> web.StreamResponse:
        path = self._cache_path(request.match_info["name"])
        if path is None or not path.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(path)

    def _cache_path(self, name: str) -> Path | None:
        if self.folder is None or not CACHE_NAMES.match(name):
            return None
        return self.folder / "cache" / name

    def _installer_path(self, name: str) -> Path | None:
        if self.folder is None or not INSTALLER_NAMES.match(name):
            return None
        return self.folder / "installer" / name

    async def handle_get_installer(self, request: web.Request) -> web.StreamResponse:
        path = self._installer_path(request.match_info["name"])
        if path is None or not path.is_file():
            raise web.HTTPNotFound()
        # Served as the raw bytes, in whatever pieces are asked for: the
        # browser writing them to a Car Thing counts on sizes and offsets.
        return web.FileResponse(path)

    async def handle_put_installer(self, request: web.Request) -> web.Response:
        self._may_upload(request)
        path = self._installer_path(request.match_info["name"])
        if path is None:
            raise web.HTTPBadRequest(text="That is not a file an installer holds.")
        size = await _save(request, path, INSTALLER_MAX_BYTES)
        if path.name == "meta.json":
            log.info("installer published (%d bytes of steps)", size)
        return web.json_response({"ok": True, "bytes": size})

    def _may_upload(self, request: web.Request) -> None:
        token = self._upload_token()
        if self.folder is None or not token:
            raise web.HTTPForbidden(text="This hub is not set up to take firmware.")
        given = request.headers.get("Authorization", "")
        if not hmac.compare_digest(given.encode(), f"Bearer {token}".encode()):
            raise web.HTTPUnauthorized(text="That upload token is not the hub's.")

    async def handle_put(self, request: web.Request) -> web.Response:
        self._may_upload(request)
        path = self._cache_path(request.match_info["name"])
        if path is None:
            raise web.HTTPBadRequest(text="That is not a file a firmware cache holds.")
        size = await _save(request, path, FILE_MAX_BYTES)
        return web.json_response({"ok": True, "bytes": size})

    async def handle_put_latest(self, request: web.Request) -> web.Response:
        self._may_upload(request)
        body = await request.content.read(LATEST_MAX_BYTES + 1)
        try:
            found = json.loads(body) if len(body) <= LATEST_MAX_BYTES else None
        except ValueError:
            found = None
        if not _is_latest(found):
            raise web.HTTPBadRequest(text="latest.json needs a version and a system store path.")
        assert self.folder is not None
        # Only name a build whose own entry has arrived, so a panel is never
        # pointed at something the shelf cannot hand over.
        entry = self.folder / "cache" / (found["system"].split("/")[3][:32] + ".narinfo")
        if not entry.is_file():
            raise web.HTTPConflict(text="That build has not been uploaded yet.")
        self.folder.mkdir(parents=True, exist_ok=True)
        part = self.folder / "latest.json.part"
        part.write_text(json.dumps(found))
        os.replace(part, self.folder / "latest.json")
        log.info("firmware %s published", found["version"])
        return web.json_response({"ok": True})


def _is_latest(found: object) -> bool:
    return (
        isinstance(found, dict)
        and isinstance(found.get("version"), str)
        and 0 < len(found["version"]) <= 40
        and isinstance(found.get("system"), str)
        and bool(STORE_PATH.match(found["system"]))
    )


async def _save(request: web.Request, path: Path, limit: int) -> int:
    """Write an upload beside its final name, then move it into place."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    size = 0
    try:
        with part.open("wb") as out:
            async for piece in request.content.iter_chunked(256 * 1024):
                size += len(piece)
                if size > limit:
                    raise web.HTTPRequestEntityTooLarge(max_size=limit, actual_size=size)
                out.write(piece)
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)
    return size
