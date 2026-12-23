#!/bin/sh
# Starts the hub inside its container as an ordinary user, not as root.
#
# The hub writes to two places. The firmware folder usually comes from the
# server it runs on, and whoever owns it there differs from one server to the
# next (a NAS gives its users numbers of its own), so the hub takes its lead
# from that folder:
#
#   - The folder belongs to somebody: the hub runs as that user and group, so
#     it can write there and so can they.
#   - The folder belongs to root, as one Docker made by itself does: it is
#     handed to the image's own user, "homie" (1000), and the hub runs as that.
#
# The other place is the folder for what the hub remembers (the names given to
# panels). That one is the hub's own, normally a volume Docker made, so it is
# simply handed to whichever user was chosen above. Otherwise a hub running as
# a NAS user could not write there and would forget the names at every restart.
#
# A container started as some other user already (`user:` in a compose file,
# `--user` on the command line) is left exactly as it is.
set -eu

if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

uid="$(id -u homie)"
gid="$(id -g homie)"
folder="${HOMIE_FIRMWARE_DIR:-}"

if [ -n "$folder" ] && [ -d "$folder" ]; then
  owner="$(stat -c '%u:%g' "$folder")"
  if [ "${owner%%:*}" != "0" ]; then
    uid="${owner%%:*}"
    gid="${owner##*:}"
  elif ! chown -R "$uid:$gid" "$folder" 2>/dev/null; then
    echo "homie: could not take over $folder, so firmware published to this hub may not be saved" >&2
  fi
fi

state="${HOMIE_STATE_DIR:-}"
if [ -n "$state" ] && [ -d "$state" ] && [ "$(stat -c '%u:%g' "$state")" != "$uid:$gid" ]; then
  if ! chown -R "$uid:$gid" "$state" 2>/dev/null; then
    echo "homie: could not take over $state, so the names given to panels may be forgotten when the hub restarts" >&2
  fi
fi

exec setpriv --reuid "$uid" --regid "$gid" --clear-groups "$@"
