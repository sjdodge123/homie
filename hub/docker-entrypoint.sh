#!/bin/sh
# Starts the hub inside its container as an ordinary user, not as root.
#
# The hub writes to one place, the firmware folder, and that folder usually
# comes from the server it runs on. Whoever owns it there differs from one
# server to the next (a NAS gives its users numbers of its own), so the hub
# takes its lead from the folder:
#
#   - The folder belongs to somebody: the hub runs as that user and group, so
#     it can write there and so can they.
#   - The folder belongs to root, as one Docker made by itself does: it is
#     handed to the image's own user, "homie" (1000), and the hub runs as that.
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

exec setpriv --reuid "$uid" --regid "$gid" --clear-groups "$@"
