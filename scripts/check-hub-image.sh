#!/usr/bin/env bash
# Checks a built hub image: starts it, then asks it things from inside its
# own container. Needs Docker and nothing else: no Music Assistant, no
# speakers, no published port.
#
#   docker build -f hub/Dockerfile -t homie-hub:check .
#   ./scripts/check-hub-image.sh homie-hub:check
#
# It checks that the hub is not running as root, answers its health check,
# sends a phone and a desktop to their own pages, serves every script those
# pages ask for, leaves out the development tools, can save a firmware file,
# and that Docker's own health check comes to "healthy".
#
# The workflow that publishes the image runs this first and publishes nothing
# if it fails.
set -euo pipefail

image="${1:-homie-hub:check}"
name="homie-hub-check-$$"
token="check-$$-$RANDOM"

cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() {
  echo "FAILED: $*" >&2
  echo "--- the hub's log ---" >&2
  docker logs "$name" >&2 2>&1 || true
  exit 1
}

# A Music Assistant address nothing answers on: the hub must run without it.
docker run -d --name "$name" \
  -e MA_TOKEN=not-a-real-token \
  -e MA_URL=http://127.0.0.1:9 \
  -e HOMIE_CAST=off \
  -e HOMIE_FIRMWARE_TOKEN="$token" \
  "$image" >/dev/null

echo "Started $image as $name"

answered=""
for _ in $(seq 1 30); do
  if docker exec "$name" python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8380/homie/health', timeout=2)" 2>/dev/null; then
    answered=yes
    break
  fi
  [ "$(docker inspect -f '{{.State.Running}}' "$name")" = "true" ] || fail "the container stopped"
  sleep 1
done
[ -n "$answered" ] || fail "the hub did not answer within 30 seconds"

docker exec -i "$name" python - "$token" <<'PY' || fail "a check inside the container did not pass"
import json
import re
import sys
import urllib.error
import urllib.request

HUB = "http://127.0.0.1:8380"
token = sys.argv[1]
failed = []


def check(what, passed, detail=""):
    print(("  ok      " if passed else "  FAILED  ") + what + (f" ({detail})" if detail else ""))
    if not passed:
        failed.append(what)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(path, *, agent="check", method="GET", body=None, headers=None, follow=True):
    request = urllib.request.Request(HUB + path, data=body, method=method)
    request.add_header("User-Agent", agent)
    for key, value in (headers or {}).items():
        request.add_header(key, value)
    opener = urllib.request.build_opener() if follow else urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(request, timeout=5) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers), err.read()


# Who the hub runs as. Process 1 is the hub itself.
with open("/proc/1/status") as status:
    uid = next(line.split()[1] for line in status if line.startswith("Uid:"))
check("the hub does not run as root", uid != "0", f"user {uid}")

status, _, body = fetch("/homie/health")
health = json.loads(body) if status == 200 else {}
check("the health check answers", health.get("ok") is True and health.get("name") == "homie-hub",
      f"version {health.get('version')}, musicAssistant {health.get('musicAssistant')}")

desktop = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"
status, headers, _ = fetch("/", agent=desktop, follow=False)
check("a desktop is sent to the desktop page", status == 302 and headers.get("Location") == "/desktop.html")
status, headers, _ = fetch("/", agent=phone, follow=False)
check("a phone is sent to the phone page", status == 302 and headers.get("Location") == "/phone.html")

for page in ("desktop.html", "phone.html", "panel.html", "board.html", "index.html"):
    status, _, body = fetch("/" + page)
    text = body.decode("utf-8", "replace")
    check(f"{page} loads", status == 200 and "<html" in text.lower(), f"{len(body)} bytes")
    # Everything the page pulls in from the hub has to be in the image too.
    wanted = set(re.findall(r'<script[^>]+src="([^":]+)"', text)) | set(re.findall(r'<link[^>]+href="([^":#]+\.css)"', text))
    missing = [item for item in sorted(wanted) if fetch("/" + item.lstrip("/"))[0] != 200]
    check(f"{page} gets its {len(wanted)} scripts and styles", not missing, ", ".join(missing))

status, _, _ = fetch("/dev/fake-hub.js")
check("the development tools are left out", status == 404, f"answer {status}")

# The firmware folder: an upload needs the token, and the hub can save one.
status, _, _ = fetch("/homie/firmware/cache/nix-cache-info", method="PUT", body=b"StoreDir: /nix/store\n")
check("an upload without the token is refused", status == 401, f"answer {status}")
status, _, _ = fetch("/homie/firmware/cache/nix-cache-info", method="PUT", body=b"StoreDir: /nix/store\n",
                     headers={"Authorization": f"Bearer {token}"})
saved = fetch("/homie/firmware/cache/nix-cache-info")
check("the hub can save into its firmware folder", status == 200 and saved[2] == b"StoreDir: /nix/store\n",
      f"answer {status}")

sys.exit(1 if failed else 0)
PY

echo "Waiting for Docker's own health check (it first runs after 30 seconds)"
state=""
for _ in $(seq 1 75); do
  state="$(docker inspect -f '{{.State.Health.Status}}' "$name")"
  [ "$state" = "starting" ] || break
  sleep 1
done
[ "$state" = "healthy" ] || fail "Docker's health check says \"$state\""
echo "  ok      Docker's health check says healthy"

echo "The image passed."
