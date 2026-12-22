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
#     ("setup mode"), so a panel can be paired with no keyboard or SSH. The
#     panel's waiting page shows a pairing screen while this lasts.
#   - A bridge is paired: stay hidden, and connect to it whenever the link is
#     down. Out of range just means trying again.
#   - Several are paired: try fixed bridges before phones, so a phone is only
#     the fallback. While on a phone, look for a fixed bridge again every few
#     minutes and move back to it when it answers.
#   - Asked to pair again (homie-pair-button leaves a request when its button
#     is held): open pairing for a few minutes so another bridge can be added.
#     The bridges already paired are kept and the link stays up meanwhile. A
#     bridge that pairs is tried first. If none does, nothing has changed.
#
# The address on the link comes from the bridge by DHCP, handled by dhcpcd.
#
# What this service is doing is written to a small file that the panel's own
# web server hands to the waiting page, which is how that page knows when to
# show the pairing screen.
set -u

NAP_UUID="00001116-0000-1000-8000-00805f9b34fb"
RETRY_SECONDS="${HOMIE_BT_RETRY_SECONDS:-10}"
# On a phone: how often to look for a fixed bridge. A fixed link that keeps
# dropping soon after it comes up is at the edge of its range, and every move
# interrupts the screen, so the wait doubles each time, up to the longest.
FIXED_RETRY_SECONDS="${HOMIE_BT_FIXED_RETRY_SECONDS:-180}"
FIXED_RETRY_LONGEST="${HOMIE_BT_FIXED_RETRY_LONGEST:-1800}"
STEADY_SECONDS="${HOMIE_BT_STEADY_SECONDS:-600}"
# How long pairing stays open when it is asked for on a panel that already
# has a bridge.
PAIR_WINDOW_SECONDS="${HOMIE_BT_PAIR_WINDOW_SECONDS:-180}"
STATUS_FILE="${HOMIE_BT_STATUS_FILE:-/run/homie/bt.json}"
PAIR_REQUEST_FILE="${HOMIE_PAIR_REQUEST_FILE:-/run/homie/pair-request}"
# Run when pairing is asked for, to bring the panel's waiting page (and its
# pairing screen) back on screen whatever was showing.
SHOW_WAITING_PAGE="${HOMIE_SHOW_WAITING_PAGE:-}"
AGENT_PID=""
LAST_REPORT=""

log() { echo "homie-bt-link: $*"; }

device_path() { echo "/org/bluez/hci0/dev_${1//:/_}"; }

paired_devices() { bluetoothctl devices Paired 2>/dev/null | awk '{print $2}'; }

offers_network() { bluetoothctl info "$1" 2>/dev/null | grep -qi "$NAP_UUID"; }

is_phone() { bluetoothctl info "$1" 2>/dev/null | grep -q "Icon: phone"; }

# The name a person gave a paired device, as their own phone shows it.
device_name() {
  bluetoothctl info "$1" 2>/dev/null |
    awk '/^[ \t]*Alias: /{ sub(/^[ \t]*Alias: /, ""); print; exit }'
}

# The name and address this panel shows to a device that is looking for it.
own_name() {
  bluetoothctl show 2>/dev/null |
    awk '/^[ \t]*Alias: /{ sub(/^[ \t]*Alias: /, ""); print; exit }'
}

own_address() { bluetoothctl show 2>/dev/null | awk '/^Controller /{ print $2; exit }'; }

# A name made safe to sit inside a JSON string.
plain() { printf '%s' "$1" | tr -d '"\\\000-\037'; }

# Tells the waiting page where things stand:
#   setup      nothing is paired; the panel can be found and paired
#   pairing    pairing was asked for; the panel can be found and paired, and
#              keeps the bridges it has
#   searching  a bridge is paired but the link is down
#   up         the link is up
# "sharing" is false when no paired device offers its network, which on a
# phone means Bluetooth tethering is switched off. "with" names a device that
# is part-way through pairing with the panel right now.
report() {
  local state="$1" bridge="${2:-}" sharing="${3:-true}" with="${4:-}"
  local key="$state|$bridge|$sharing|$with"
  [ "$key" = "$LAST_REPORT" ] && return
  [ -d "$(dirname "$STATUS_FILE")" ] || return
  local bridge_name="" with_name=""
  [ -n "$bridge" ] && bridge_name="$(device_name "$bridge")"
  # A device that has not finished pairing may not have given its name yet.
  [ -n "$with" ] && with_name="$(device_name "$with")" && with_name="${with_name:-a device}"
  if printf '{"state":"%s","name":"%s","address":"%s","bridge":"%s","sharing":%s,"window":%s,"with":"%s"}\n' \
    "$state" "$(plain "$(own_name)")" "$(plain "$(own_address)")" \
    "$(plain "$bridge_name")" "$sharing" "$PAIR_WINDOW_SECONDS" "$(plain "$with_name")" \
    >"$STATUS_FILE.tmp" 2>/dev/null &&
    mv "$STATUS_FILE.tmp" "$STATUS_FILE" 2>/dev/null; then
    LAST_REPORT="$key"
  fi
}

# Paired bridges in the order to try them. A phone leaves the house and a
# fixed bridge does not, so a panel paired with both tries the phone last.
bridges_in_order() {
  local mac phones=""
  for mac in $(paired_devices); do
    if is_phone "$mac"; then phones="$phones $mac"; else echo "$mac"; fi
  done
  for mac in $phones; do echo "$mac"; done
}

# The bridge the panel is on now, if any.
connected_bridge() {
  local mac
  for mac in $(paired_devices); do
    if busctl get-property org.bluez "$(device_path "$mac")" org.bluez.Network1 Connected 2>/dev/null |
      grep -q "true"; then
      echo "$mac"
      return 0
    fi
  done
  return 1
}

link_is_up() { connected_bridge >/dev/null; }

connect_to() {
  busctl call org.bluez "$(device_path "$1")" org.bluez.Network1 Connect s nap >/dev/null 2>&1
}

disconnect_from() {
  busctl call org.bluez "$(device_path "$1")" org.bluez.Network1 Disconnect >/dev/null 2>&1
}

# bluetoothctl's own agent asks "Confirm passkey (yes/no)". Nobody is at a
# keyboard on a panel, so answer yes. This only runs in setup mode.
start_pairing_agent() {
  [ -n "$AGENT_PID" ] && kill -0 "$AGENT_PID" 2>/dev/null && return
  (
    printf 'pairable on\ndiscoverable-timeout 0\ndiscoverable on\n'
    # Ends by itself once bluetoothctl has gone and there is nobody to tell.
    while echo yes 2>/dev/null; do sleep 2; done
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
  bluetoothctl pairable off >/dev/null 2>&1
  log "setup mode ended"
}

# A sleep that a pairing request can cut short.
nap() {
  sleep "$1" &
  wait $! 2>/dev/null
}

# A device that is connected to the panel but not paired with it: one that
# is in the middle of pairing.
pairing_with() {
  local mac paired
  paired=" $(paired_devices | tr '\n' ' ') "
  for mac in $(bluetoothctl devices Connected 2>/dev/null | awk '{print $2}'); do
    case "$paired" in *" $mac "*) ;; *) echo "$mac"; return 0 ;; esac
  done
  return 1
}

# The first paired device that is not in the list given.
newly_paired() {
  local mac
  for mac in $(paired_devices); do
    case " $1 " in *" $mac "*) ;; *) echo "$mac"; return 0 ;; esac
  done
  return 1
}

# On a phone: move to a fixed bridge if one answers. The new link is made
# before the phone's is dropped, so a bridge that is still out of reach costs
# nothing.
move_to_fixed_bridge() {
  local on="$1" mac
  for mac in $(paired_devices); do
    [ "$mac" = "$on" ] && continue
    is_phone "$mac" && continue
    offers_network "$mac" || continue
    if connect_to "$mac"; then
      disconnect_from "$on"
      log "moved from phone $on to bridge $mac"
      return 0
    fi
  done
  return 1
}

trap 'stop_pairing_agent; exit 0' TERM INT
# homie-pair-button sends this after leaving its request, to end a nap early.
trap ':' USR1

until bluetoothctl show >/dev/null 2>&1; do sleep 2; done
until bluetoothctl power on >/dev/null 2>&1; do sleep 2; done
log "bluetooth is on"

# A panel that already has a bridge should not advertise itself.
[ -n "$(paired_devices)" ] && bluetoothctl discoverable off >/dev/null 2>&1

was_up=""
up_since=0        # when the present link came up, by this script's clock
up_fixed=""       # "yes" while that link is to a fixed bridge
fixed_wait="$FIXED_RETRY_SECONDS"
next_look=0
pairing_until=0   # when asked-for pairing closes; 0 while it is not open
known=""          # the bridges paired when it opened
kept=""           # the bridge the panel was on, or would use, when it opened
first_choice=""   # a bridge that has just paired, to be tried before the rest
rm -f "$PAIR_REQUEST_FILE"
while true; do
  # ---- Pairing that was asked for ----------------------------------------
  if [ -e "$PAIR_REQUEST_FILE" ]; then
    rm -f "$PAIR_REQUEST_FILE"
    if [ "$pairing_until" -gt 0 ]; then
      # Asked again while open: that is how a person closes it.
      pairing_until=0
      stop_pairing_agent
      log "pairing closed by request; nothing changed"
    elif [ -n "$(paired_devices)" ]; then
      known="$(paired_devices | tr '\n' ' ')"
      pairing_until=$((SECONDS + PAIR_WINDOW_SECONDS))
      log "pairing asked for: open for ${PAIR_WINDOW_SECONDS}s, keeping $known"
      start_pairing_agent
      kept="$(connected_bridge || echo "${known%% *}")"
      report pairing "$kept"
      [ -n "$SHOW_WAITING_PAGE" ] && $SHOW_WAITING_PAGE >/dev/null 2>&1
    fi
    # With nothing paired the panel is in setup mode already.
  fi
  if [ "$pairing_until" -gt 0 ]; then
    new="$(newly_paired "$known")"
    if [ -n "$new" ]; then
      pairing_until=0
      stop_pairing_agent
      log "paired with $new"
      bluetoothctl trust "$new" >/dev/null 2>&1
      first_choice="$new"
      # A device that has only just paired takes a moment to say what it
      # offers. Without this wait it would be passed over for the old bridge.
      for _ in 1 2 3 4 5 6 7 8; do
        offers_network "$new" && break
        sleep 2
      done
      # Leave the present bridge so the new one is tried first. If the new
      # one does not answer, the usual order brings the old one back.
      on="$(connected_bridge)"
      if [ -n "$on" ] && [ "$on" != "$new" ]; then
        disconnect_from "$on"
        was_up="no"
      fi
    elif [ "$SECONDS" -ge "$pairing_until" ]; then
      pairing_until=0
      stop_pairing_agent
      log "nobody paired; nothing changed"
    else
      report pairing "$kept" true "$(pairing_with)"
      nap 2
      continue
    fi
  fi

  # ---- Keeping the link up -----------------------------------------------
  on="$(connected_bridge)"
  if [ -n "$on" ]; then
    if [ "$was_up" != "yes" ]; then
      log "link is up"
      up_since=$SECONDS
      up_fixed="yes"
      is_phone "$on" && up_fixed=""
      next_look=$((SECONDS + fixed_wait))
    fi
    was_up="yes"
    first_choice=""
    stop_pairing_agent
    report up "$on"
    if [ -z "$up_fixed" ]; then
      if [ "$SECONDS" -ge "$next_look" ]; then
        if move_to_fixed_bridge "$on"; then
          up_since=$SECONDS
          up_fixed="yes"
        fi
        next_look=$((SECONDS + fixed_wait))
      fi
    elif [ $((SECONDS - up_since)) -ge "$STEADY_SECONDS" ]; then
      fixed_wait="$FIXED_RETRY_SECONDS"
    fi
    nap "$RETRY_SECONDS"
    continue
  fi
  if [ "$was_up" = "yes" ]; then
    log "link went down"
    if [ -n "$up_fixed" ] && [ $((SECONDS - up_since)) -lt "$STEADY_SECONDS" ]; then
      fixed_wait=$((fixed_wait * 2))
      [ "$fixed_wait" -gt "$FIXED_RETRY_LONGEST" ] && fixed_wait="$FIXED_RETRY_LONGEST"
      log "the fixed bridge did not hold; looking for it again every ${fixed_wait}s"
    fi
  fi
  was_up="no"

  paired="$(paired_devices)"
  if [ -z "$paired" ]; then
    start_pairing_agent
    report setup "" true "$(pairing_with)"
    nap 2
    continue
  fi
  stop_pairing_agent

  first=""
  sharing="false"
  for mac in $first_choice $(bridges_in_order); do
    [ -z "$first" ] && first="$mac"
    bluetoothctl trust "$mac" >/dev/null 2>&1
    offers_network "$mac" || continue
    sharing="true"
    if connect_to "$mac"; then
      log "connected to bridge $mac"
      break
    fi
  done
  # A link that has just come up is reported on the next pass.
  link_is_up || report searching "$first" "$sharing"
  nap "$RETRY_SECONDS"
done
