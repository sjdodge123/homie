#!/usr/bin/env bash
# Keeps a Bluetooth network link up between this panel and a bridge.
#
# A bridge is any paired Bluetooth device that offers network access (the
# "NAP" service): an Android phone with Bluetooth tethering on, or a Linux box
# set up as an access point. The panel has no Wi-Fi, so this link is how it
# reaches the hub when it is not plugged into a computer.
#
# Behaviour:
#   - No bridge paired yet: become discoverable and accept the first pairing
#     ("setup mode"), so a panel can be paired with no keyboard or SSH.
#   - A bridge is paired: stay hidden, and connect to it whenever the link is
#     down. Out of range just means trying again.
#
# The address on the link comes from the bridge by DHCP, handled by dhcpcd.
set -u

NAP_UUID="00001116-0000-1000-8000-00805f9b34fb"
RETRY_SECONDS="${HOMIE_BT_RETRY_SECONDS:-10}"
AGENT_PID=""

log() { echo "homie-bt-link: $*"; }

device_path() { echo "/org/bluez/hci0/dev_${1//:/_}"; }

paired_devices() { bluetoothctl devices Paired 2>/dev/null | awk '{print $2}'; }

offers_network() { bluetoothctl info "$1" 2>/dev/null | grep -qi "$NAP_UUID"; }

link_is_up() {
  local mac
  for mac in $(paired_devices); do
    busctl get-property org.bluez "$(device_path "$mac")" org.bluez.Network1 Connected 2>/dev/null |
      grep -q "true" && return 0
  done
  return 1
}

# bluetoothctl's own agent asks "Confirm passkey (yes/no)". Nobody is at a
# keyboard on a panel, so answer yes. This only runs in setup mode.
start_pairing_agent() {
  [ -n "$AGENT_PID" ] && kill -0 "$AGENT_PID" 2>/dev/null && return
  (
    printf 'pairable on\ndiscoverable-timeout 0\ndiscoverable on\n'
    while true; do echo yes; sleep 2; done
  ) | bluetoothctl --agent=DisplayYesNo >/dev/null 2>&1 &
  AGENT_PID=$!
  log "setup mode: discoverable and accepting a pairing"
}

stop_pairing_agent() {
  [ -z "$AGENT_PID" ] && return
  kill "$AGENT_PID" 2>/dev/null
  pkill -P "$AGENT_PID" 2>/dev/null
  AGENT_PID=""
  bluetoothctl discoverable off >/dev/null 2>&1
  log "setup mode ended"
}

trap 'stop_pairing_agent; exit 0' TERM INT

until bluetoothctl show >/dev/null 2>&1; do sleep 2; done
until bluetoothctl power on >/dev/null 2>&1; do sleep 2; done
log "bluetooth is on"

# A panel that already has a bridge should not advertise itself.
[ -n "$(paired_devices)" ] && bluetoothctl discoverable off >/dev/null 2>&1

was_up=""
while true; do
  if link_is_up; then
    [ "$was_up" != "yes" ] && log "link is up"
    was_up="yes"
    stop_pairing_agent
    sleep "$RETRY_SECONDS"
    continue
  fi
  [ "$was_up" = "yes" ] && log "link went down"
  was_up="no"

  paired="$(paired_devices)"
  if [ -z "$paired" ]; then
    start_pairing_agent
    sleep 5
    continue
  fi
  stop_pairing_agent

  for mac in $paired; do
    bluetoothctl trust "$mac" >/dev/null 2>&1
    offers_network "$mac" || continue
    if busctl call org.bluez "$(device_path "$mac")" org.bluez.Network1 Connect s nap >/dev/null 2>&1; then
      log "connected to bridge $mac"
      break
    fi
  done
  sleep "$RETRY_SECONDS"
done
