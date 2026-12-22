#!/usr/bin/env bash
# Offers this panel a newer firmware when it is plugged into a computer.
#
# The hub keeps the newest published build (scripts/publish-firmware.sh puts
# it there). While the panel is on a computer's USB port this service asks
# the hub what is newest. If that is not what the panel runs, the panel's
# waiting page says so: the knob installs it, back leaves it for later.
#
# The cable is the cue and the power, not the route. A computer does not
# pass a panel's traffic on unless it has been set up to, so the build comes
# from the hub the same way everything else does, over the Bluetooth link.
#
# What keeps this safe:
#   - Nix only accepts store paths signed with a key built into this
#     firmware, so the hub cannot hand the panel anything else.
#   - A download that stops part-way changes nothing.
#   - After switching, the panel checks its screen and its link came back.
#     If they did not, it goes back to the version it had.
#
# Called with no arguments it watches. "install <system> <version>" does one
# install; it is run as a unit of its own so that restarting services, this
# one included, does not cut it off. "say <state> [version] [note]" puts a
# state on the screen from outside: the cable push uses it, so that a panel
# being updated that way shows the same do-not-unplug screen.
set -u

HUB="${HOMIE_HUB_URL:-}"
VERSION="${HOMIE_VERSION:-this version}"
STATUS_FILE="${HOMIE_UPDATE_STATUS_FILE:-/run/homie/update.json}"
LINK_FILE="${HOMIE_BT_STATUS_FILE:-/run/homie/bt.json}"
# The build that last had to be undone, so it is not offered again.
FAILED_FILE="${HOMIE_UPDATE_FAILED_FILE:-/var/lib/homie/update-failed}"
PROFILE="${HOMIE_SYSTEM_PROFILE:-/nix/var/nix/profiles/system}"
STORE="${HOMIE_STORE_DIR:-/nix/store}"   # a build must be named as a path in here
CURRENT="${HOMIE_CURRENT_SYSTEM:-/run/current-system}"
DEVICE="${HOMIE_BUTTON_DEVICE:-/dev/input/by-path/platform-gpio-keys-event}"
UDC_STATES="${HOMIE_UDC_STATES:-/sys/class/udc/*/state}"
SHOW_WAITING_PAGE="${HOMIE_SHOW_WAITING_PAGE:-}"
LOOK_SECONDS="${HOMIE_UPDATE_LOOK_SECONDS:-60}"      # how often to ask the hub while plugged in
OFFER_SECONDS="${HOMIE_UPDATE_OFFER_SECONDS:-120}"   # how long the offer stays on screen
SETTLE_SECONDS="${HOMIE_UPDATE_SETTLE_SECONDS:-180}" # how long a new version has to come back
ROOM_MB="${HOMIE_UPDATE_ROOM_MB:-400}"               # clear old versions when less than this is free
RESULT_SECONDS="${HOMIE_UPDATE_RESULT_SECONDS:-25}"  # how long "updated" or "it did not work" stays up
SCREEN_UNIT="${HOMIE_SCREEN_UNIT:-weston-tty1.service}"
LINK_UNIT="${HOMIE_BT_LINK_UNIT:-homie-bt-link.service}"
INSTALL_UNIT="homie-install"
# Holds the process number of an install while one is going.
INSTALL_MARK="${HOMIE_UPDATE_INSTALL_MARK:-$(dirname "$STATUS_FILE")/installing}"
LAST_REPORT=""

log() { echo "homie-update: $*"; }

# Made safe to sit inside a JSON string.
plain() { printf '%s' "$1" | tr -d '"\\\000-\037'; }

# Tells the waiting page where an update stands:
#   none         nothing to say
#   available    a newer version is on the hub; the knob installs it
#   downloading  fetching it
#   installing   switching to it; the screen may restart
#   done         now on the new version
#   failed       it did not work; "note" says what happened
report() {
  local state="$1" version="${2:-}" note="${3:-}"
  local key="$state|$version|$note"
  [ "$key" = "$LAST_REPORT" ] && return
  mkdir -p "$(dirname "$STATUS_FILE")" 2>/dev/null
  if printf '{"state":"%s","version":"%s","from":"%s","note":"%s"}\n' \
    "$state" "$(plain "$version")" "$(plain "$VERSION")" "$(plain "$note")" >"$STATUS_FILE.tmp" 2>/dev/null &&
    mv "$STATUS_FILE.tmp" "$STATUS_FILE" 2>/dev/null; then
    LAST_REPORT="$key"
  fi
}

# A computer has taken notice of the panel on its USB port. A plain charger
# never does.
on_computer() {
  local state
  for state in $UDC_STATES; do
    [ "$(cat "$state" 2>/dev/null)" = "configured" ] && return 0
  done
  return 1
}

running_system() { readlink -f "$CURRENT"; }

# One value out of the hub's latest.json, which is a single flat object.
field() { printf '%s' "$1" | grep -o "\"$2\": *\"[^\"]*\"" | head -n 1 | cut -d'"' -f4; }

# Whether the first version number is later than the second.
newer() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]
}

# Asks the hub what is newest. Sets new_system and new_version, and succeeds
# when that is a later version than the one running. A panel that was given
# something newer over its cable is not offered the older published build.
new_system=""
new_version=""
look() {
  local latest
  latest="$(curl -sf -m 8 "$HUB/homie/firmware/latest.json" 2>/dev/null)" || return 1
  new_system="$(field "$latest" system)"
  new_version="$(field "$latest" version)"
  case "$new_system" in "$STORE"/*) ;; *) return 1 ;; esac
  # A build this panel tried and had to back out of is left alone until a
  # different one is published.
  [ "$new_system" = "$(cat "$FAILED_FILE" 2>/dev/null)" ] && return 1
  [ "$new_system" != "$(running_system)" ] && newer "$new_version" "$VERSION"
}

pairing_open() { grep -q '"state":"\(setup\|pairing\)"' "$LINK_FILE" 2>/dev/null; }

# Read from a file the install leaves, not asked of systemd: asking after a
# unit that has finished and been cleared away makes systemd log a complaint
# every time, and this is asked every few seconds.
installing() {
  local pid
  pid="$(cat "$INSTALL_MARK" 2>/dev/null)" || return 1
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

# Puts the offer on screen and waits for the knob (install), back (later),
# the cable being pulled, or nobody answering. Says which in "choice".
choice=""
offer() {
  local line deadline keys_pid status
  choice="later"
  report available "$new_version"
  log "offering $new_version"
  [ -n "$SHOW_WAITING_PAGE" ] && $SHOW_WAITING_PAGE >/dev/null 2>&1
  exec 3< <(exec evtest "$DEVICE" 2>/dev/null)
  keys_pid=$!
  deadline=$((SECONDS + OFFER_SECONDS))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if ! on_computer; then
      choice="unplugged"
      break
    fi
    # A short wait at a time, so a pulled cable is noticed.
    IFS= read -r -t 3 -u 3 line
    status=$?
    [ "$status" -gt 128 ] && continue            # nothing pressed yet
    [ "$status" -ne 0 ] && { sleep 3; continue; } # the buttons cannot be read
    case "$line" in
      *"(EV_KEY), code "*"(KEY_ENTER), value 1") choice="install"; break ;;
      *"(EV_KEY), code "*"(KEY_ESC), value 1") choice="later"; break ;;
    esac
  done
  exec 3<&-
  kill "$keys_pid" 2>/dev/null
}

watch() {
  local plugged="" skipped="" next_look=0
  [ -n "$HUB" ] || { log "no hub to ask; nothing to do"; exec sleep infinity; }
  # An update restarts this service part-way through. The install is still
  # going then, and what it has told the screen must be left alone.
  installing || report none
  log "running $VERSION; asking $HUB for updates while on a computer"
  while true; do
    if ! on_computer; then
      # Unplugged: an update put off is offered again next time.
      plugged=""
      skipped=""
    elif installing || pairing_open; then
      :
    elif [ -z "$plugged" ] || [ "$SECONDS" -ge "$next_look" ]; then
      plugged="yes"
      next_look=$((SECONDS + LOOK_SECONDS))
      if look && [ "$new_system" != "$skipped" ]; then
        offer
        case "$choice" in
          install)
            log "installing $new_version"
            # Whatever happens, not offered again until the cable is replugged.
            skipped="$new_system"
            report downloading "$new_version"
            # A unit of its own: the switch restarts services, this one too.
            systemctl reset-failed "$INSTALL_UNIT" >/dev/null 2>&1
            systemd-run --unit="$INSTALL_UNIT" --collect --quiet \
              -E PATH="$PATH" -E HOMIE_HUB_URL="$HUB" -E HOMIE_VERSION="$VERSION" \
              "$0" install "$new_system" "$new_version" ||
              report failed "$new_version" "The update could not be started."
            sleep 5
            ;;
          *)
            log "not now ($choice)"
            skipped="$new_system"
            report none
            ;;
        esac
      fi
    fi
    sleep 5
  done
}

# ---- One install ----------------------------------------------------------

fail() { # fail <version> <what to tell the person>
  log "failed: $2"
  report failed "$1" "$2"
  sleep "$RESULT_SECONDS"
  report none
  exit 1
}

came_back() {
  local waited=0
  while [ "$waited" -lt "$SETTLE_SECONDS" ]; do
    if systemctl is-active --quiet "$SCREEN_UNIT" "$LINK_UNIT" 2>/dev/null &&
      grep -q '"state":"up"' "$LINK_FILE" 2>/dev/null; then
      return 0
    fi
    sleep 5
    waited=$((waited + 5))
  done
  return 1
}

install() {
  local system="$1" version="$2" previous free
  echo "$$" >"$INSTALL_MARK" 2>/dev/null
  trap 'rm -f "$INSTALL_MARK"' EXIT
  previous="$(running_system)"
  report downloading "$version"

  # Versions share nearly everything, so there is usually room. When there
  # is not, drop the versions before the one running and what only they used.
  free="$(df -Pm /nix/store 2>/dev/null | awk 'NR==2 { print $4 }')"
  if [ -n "$free" ] && [ "$free" -lt "$ROOM_MB" ]; then
    log "only ${free} MB free: clearing older versions"
    nix-env -p "$PROFILE" --delete-generations old >/dev/null 2>&1
    nix-store --gc >/dev/null 2>&1
  fi

  log "fetching $system from $HUB"
  if ! nix copy --from "$HUB/homie/firmware/cache" "$system"; then
    fail "$version" "The download did not finish. Nothing was changed."
  fi

  report installing "$version"
  log "switching from $previous"
  if ! nix-env -p "$PROFILE" --set "$system"; then
    fail "$version" "The new version could not be set. Nothing was changed."
  fi
  "$system/bin/switch-to-configuration" switch || log "the switch reported a problem; checking what came back"

  if came_back; then
    log "now on $version"
    report done "$version"
    sleep "$RESULT_SECONDS"
    report none
    return 0
  fi

  log "the screen or the link did not come back: returning to $previous"
  mkdir -p "$(dirname "$FAILED_FILE")" 2>/dev/null
  echo "$system" >"$FAILED_FILE" 2>/dev/null
  nix-env -p "$PROFILE" --rollback >/dev/null 2>&1 || nix-env -p "$PROFILE" --set "$previous"
  "$previous/bin/switch-to-configuration" switch || log "going back reported a problem"
  fail "$version" "It did not come back properly, so this panel returned to $VERSION."
}

case "${1:-watch}" in
  install) install "${2:?which system}" "${3:-the new version}" ;;
  say)
    report "${2:?which state}" "${3:-}" "${4:-}"
    case "$2" in
      available | downloading | installing) [ -n "$SHOW_WAITING_PAGE" ] && $SHOW_WAITING_PAGE >/dev/null 2>&1 ;;
    esac
    ;;
  *) watch ;;
esac
