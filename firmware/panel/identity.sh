#!/usr/bin/env bash
# Works out who this panel is, so the hub can tell panels apart.
#
# Every panel is flashed from the same image, so nothing in the firmware can
# say which panel this is. The hardware can: each Car Thing has a serial
# number set at the factory, which no flash or update changes. This script
# turns it into a short id and leaves that where the panel's waiting page
# can read it. The waiting page hands the id to the hub's panel page, which
# gives it to the hub when it says hello, and the hub keeps a name for it.
#
# The id is a one-way digest, not the serial itself: the hub shows the list
# of panels to every screen, phones included, and a serial number or a
# Bluetooth address has no business there. Nothing else is sent.
#
# Where the id comes from, first that works:
#   1. the serial number
#   2. the Bluetooth address set at the factory
#   3. a random id made once and kept on the panel. This one survives
#      restarts and updates, but not a fresh flash: the hub would then see a
#      new panel.
#
# Runs once at start-up and ends. "print" as the only argument writes the
# id to the terminal instead of the file, for a look over SSH.
set -u

SERIAL_FILE="${HOMIE_SERIAL_FILE:-/sys/class/efuse/usid}"
BT_MAC_FILE="${HOMIE_BT_MAC_FILE:-/sys/class/efuse/mac_bt}"
KEPT_FILE="${HOMIE_PANEL_ID_FILE:-/var/lib/homie/panel-id}"
RANDOM_FILE="${HOMIE_RANDOM_FILE:-/proc/sys/kernel/random/uuid}"
STATUS_FILE="${HOMIE_PANEL_STATUS_FILE:-/run/homie/panel.json}"
TRY_SECONDS="${HOMIE_PANEL_TRY_SECONDS:-1}"

log() { echo "homie-identity: $*" >&2; }

# The digest of what is given: 16 characters, 0-9 and a-f. The words in
# front keep it from being the same as a plain digest of the serial.
digest() {
  printf 'homie-panel-1:%s' "$1" | sha256sum | cut -c1-16
}

# Fit to tell panels apart: long enough, and not all one character, which is
# what an unset value reads as (zeros, or ff throughout).
usable() {
  local value="$1"
  [ "${#value}" -ge 6 ] || return 1
  [ -n "$(printf '%s' "$value" | tr -d "${value:0:1}")" ]
}

serial() {
  [ -r "$SERIAL_FILE" ] && tr -cd 'A-Za-z0-9' <"$SERIAL_FILE" 2>/dev/null
}

# The address as twelve characters. The file reads "0x00: aa bb cc dd ee ff".
bt_mac() {
  [ -r "$BT_MAC_FILE" ] &&
    awk -F: '/0x00/ { gsub(/[^0-9A-Fa-f]/, "", $2); print tolower($2); exit }' "$BT_MAC_FILE" 2>/dev/null
}

kept() {
  local id=""
  [ -r "$KEPT_FILE" ] && id="$(tr -cd 'a-f0-9' <"$KEPT_FILE" 2>/dev/null)"
  if [ "${#id}" -ne 16 ]; then
    [ -r "$RANDOM_FILE" ] || return 1
    id="$(tr -cd 'a-f0-9' <"$RANDOM_FILE" 2>/dev/null | cut -c1-16)"
    [ "${#id}" -eq 16 ] || return 1
    mkdir -p "$(dirname "$KEPT_FILE")" 2>/dev/null
    printf '%s\n' "$id" >"$KEPT_FILE.tmp" 2>/dev/null && mv "$KEPT_FILE.tmp" "$KEPT_FILE" 2>/dev/null || return 1
  fi
  printf '%s' "$id"
}

id=""
from=""
# A panel must not be somebody else for one start-up because the hardware
# was slow to answer, so the factory values get a few tries.
for _ in 1 2 3; do
  value="$(serial)"
  if usable "$value"; then
    id="$(digest "serial:$value")"
    from="serial"
    break
  fi
  value="$(bt_mac)"
  if [ "${#value}" -eq 12 ] && usable "$value"; then
    id="$(digest "bluetooth:$value")"
    from="bluetooth"
    break
  fi
  sleep "$TRY_SECONDS"
done
if [ -z "$id" ]; then
  id="$(kept)"
  from="kept"
fi
if [ "${#id}" -ne 16 ]; then
  # Nothing to go on. The panel still works: the hub treats it as it treats
  # a panel on older firmware, one screen among others with no name kept.
  log "could not work out an id; this panel will have no name of its own"
  id=""
  from="none"
fi

if [ "${1:-}" = "print" ]; then
  printf '%s (from: %s)\n' "$id" "$from"
  exit 0
fi

[ -n "$id" ] && log "this panel is $id (from: $from)"
mkdir -p "$(dirname "$STATUS_FILE")" 2>/dev/null
printf '{"id":"%s","from":"%s"}\n' "$id" "$from" >"$STATUS_FILE.tmp" && mv "$STATUS_FILE.tmp" "$STATUS_FILE"
