#!/usr/bin/env bash
# Watches one of the panel's buttons. Held down for a few seconds, it asks
# the Bluetooth link service to let a new bridge pair with this panel. Held
# again while pairing is open, it closes pairing.
#
# The button is read from the kernel, not from the page on screen, so it
# works whatever the screen is showing, including when the hub is out of
# reach. The page still sees the same button as an ordinary short press.
#
# The asking is done by leaving a file for the link service and nudging it.
set -u

DEVICE="${HOMIE_PAIR_DEVICE:-/dev/input/by-path/platform-gpio-keys-event}"
# The small fifth button beside the presets.
KEY="${HOMIE_PAIR_KEY:-KEY_M}"
HOLD_SECONDS="${HOMIE_PAIR_HOLD_SECONDS:-5}"
REQUEST_FILE="${HOMIE_PAIR_REQUEST_FILE:-/run/homie/pair-request}"
LINK_UNIT="${HOMIE_BT_LINK_UNIT:-homie-bt-link.service}"

log() { echo "homie-pair-button: $*"; }

ask() {
  log "held for ${HOLD_SECONDS}s: asking for pairing"
  if ! touch "$REQUEST_FILE" 2>/dev/null; then
    log "could not leave the request; is the link service running?"
    return
  fi
  # Wake the link service now, so the panel answers without a wait.
  systemctl kill --kill-whom=main --signal=USR1 "$LINK_UNIT" >/dev/null 2>&1
}

until [ -e "$DEVICE" ]; do sleep 2; done

# evtest prints one line for every press and release, such as:
#   Event: time 12.345, type 1 (EV_KEY), code 50 (KEY_M), value 1
# where value 1 is down, 0 is up and 2 is the key repeating while held.
exec 3< <(exec evtest "$DEVICE" 2>/dev/null)
log "watching $KEY on $DEVICE"

went_down=""   # when the button went down, by this script's clock
asked=""       # "yes" once this hold has been acted on
while true; do
  if [ -n "$went_down" ] && [ -z "$asked" ]; then
    left=$((went_down + HOLD_SECONDS - SECONDS))
    if [ "$left" -le 0 ]; then
      asked="yes"
      ask
      continue
    fi
    IFS= read -r -t "$left" -u 3 line
  else
    IFS= read -r -u 3 line
  fi
  status=$?
  # Over 128 means the wait ran out with the button still down. Anything
  # else that is not success means evtest has gone, so start over.
  [ "$status" -gt 128 ] && continue
  [ "$status" -ne 0 ] && { log "lost the button device"; exit 1; }

  case "$line" in
    *"(EV_KEY), code "*"($KEY), value 1")
      went_down=$SECONDS
      asked=""
      ;;
    *"(EV_KEY), code "*"($KEY), value 0")
      went_down=""
      asked=""
      ;;
  esac
done
