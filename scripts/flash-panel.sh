#!/usr/bin/env bash
# Backs up a Car Thing's stock firmware, then flashes the Homie firmware.
#
#   scripts/flash-panel.sh carthing-02
#
# The name is only used for the backup folder: backups/<name>-stock. Plug the
# Car Thing into this computer while holding preset buttons 1 and 4 (use a
# direct USB-C to USB-C data cable); the script waits for it to appear.
#
# Nothing is flashed until a complete backup exists. The backup is the only
# way back to the original software, so keep it, and never commit or share it.
#
# Needs scripts/setup-flash-tools.sh and scripts/build-firmware.sh to have
# been run. Options:
#   --backup-only   stop after the backup
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOL_DIR="$REPO_ROOT/tools/superbird-tool"
PYTHON="$REPO_ROOT/tools/.venv/bin/python"
OUT_DIR="$REPO_ROOT/firmware/out"
WAIT_SECONDS="${HOMIE_WAIT_SECONDS:-1200}"

backup_only=false
name=""
for arg in "$@"; do
  case "$arg" in
    --backup-only) backup_only=true ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) name="$arg" ;;
  esac
done
if [[ -z "$name" || ! "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "Usage: scripts/flash-panel.sh <name> [--backup-only]   e.g. carthing-02" >&2
  exit 2
fi
if [[ ! -x "$PYTHON" || ! -f "$TOOL_DIR/superbird_tool.py" ]]; then
  echo "Flashing tools are missing. Run scripts/setup-flash-tools.sh first." >&2
  exit 1
fi

BACKUP_DIR="$REPO_ROOT/backups/$name-stock"
mkdir -p "$REPO_ROOT/backups"

# The files a complete dump contains.
EXPECTED=(boot_a.dump boot_b.dump bootloader.dump data.ext4 dtbo_a.dump dtbo_b.dump env.dump env.txt
  fip_a.dump fip_b.dump logo.dump misc.dump settings.ext4 system_a.ext2 system_b.ext2 vbmeta_a.dump vbmeta_b.dump)

backup_is_complete() {
  local file
  for file in "${EXPECTED[@]}"; do
    [[ -s "$BACKUP_DIR/$file" ]] || return 1
  done
  [[ -f "$BACKUP_DIR.sha256" ]]
}

# A dump that stopped partway is useless as a backup. Move it out of the way
# so the same name can be used again; only the latest failed attempt is kept.
set_aside() {
  [[ -d "$BACKUP_DIR" ]] || return 0
  rm -rf "$BACKUP_DIR.incomplete"
  mv "$BACKUP_DIR" "$BACKUP_DIR.incomplete"
  rm -f "$BACKUP_DIR.sha256"
}

backup_failed() {
  echo "Backup failed. Nothing was flashed." >&2
  echo "Unplug the Car Thing, plug it back in while holding buttons 1 and 4, and run" >&2
  echo "this again. A USB error partway through is usually the cable or port: use a" >&2
  echo "direct USB-C to USB-C data cable, with no hub or adapter." >&2
  exit 1
}

device_mode() {
  (cd "$TOOL_DIR" && "$PYTHON" superbird_tool.py --find_device 2>/dev/null) | tail -n 2
}

wait_for_device() {
  echo "==> Waiting for a Car Thing in flashing mode (hold buttons 1 and 4 while plugging in)"
  local waited=0
  until device_mode | grep -qE 'USB Mode \(buttons|USB Burn Mode'; do
    sleep 2
    waited=$((waited + 2))
    if (( waited >= WAIT_SECONDS )); then
      echo "No Car Thing appeared after $WAIT_SECONDS seconds." >&2
      exit 1
    fi
  done
  echo "    found after about ${waited}s"
}

if backup_is_complete; then
  echo "==> A complete backup already exists at $BACKUP_DIR"
  echo "    Use a new name for a different Car Thing: the backup must match the device."
  if $backup_only; then exit 0; fi
  wait_for_device
elif [[ -e "$BACKUP_DIR" ]]; then
  # The dump tool deletes its target folder before writing, so never point it
  # at something that already holds files.
  echo "$BACKUP_DIR exists but is not a complete backup. Move it away or pick another name." >&2
  exit 1
else
  wait_for_device
  echo "==> Backing up the stock firmware to $BACKUP_DIR (a few minutes)"
  (cd "$TOOL_DIR" && caffeinate -i "$PYTHON" -u superbird_tool.py --dump_device "$BACKUP_DIR") \
    > "$BACKUP_DIR.log" 2>&1 || { tr '\r' '\n' < "$BACKUP_DIR.log" | tail -n 5 >&2; set_aside; backup_failed; }
  (cd "$BACKUP_DIR" && shasum -a 256 -- * > "$BACKUP_DIR.sha256")
  if ! backup_is_complete; then
    echo "The backup is missing files. See $BACKUP_DIR.log" >&2
    set_aside
    backup_failed
  fi
  echo "    backup complete: $(du -sh "$BACKUP_DIR" | cut -f1), checksums in $BACKUP_DIR.sha256"
fi

if $backup_only; then
  echo "==> Backup only: done"
  exit 0
fi

echo "==> Checking the installer"
wanted="$(grep -o 'superbird.version = "[^"]*"' "$REPO_ROOT/firmware/panel.nix" | cut -d'"' -f2)"
installer_version() { grep -o '"version": "[^"]*"' "$OUT_DIR/meta.json" 2>/dev/null | cut -d'"' -f4; }
installer_ready() {
  # nixos.zip is written last, so its presence means the images are final.
  [[ -s "$OUT_DIR/bootfs.bin" && -s "$OUT_DIR/rootfs.img" && -s "$OUT_DIR/env.txt" && -s "$OUT_DIR/nixos.zip" ]] || return 1
  [[ -n "${HOMIE_ALLOW_STALE:-}" || "$(installer_version)" == "$wanted" ]]
}
waited=0
until installer_ready; do
  if (( waited == 0 )); then
    echo "    need installer $wanted, found $(installer_version || true): waiting for scripts/build-firmware.sh"
  fi
  sleep 5
  waited=$((waited + 5))
  if (( waited >= WAIT_SECONDS )); then
    echo "No $wanted installer in $OUT_DIR. Run scripts/build-firmware.sh, then run this again (the backup is kept)." >&2
    exit 1
  fi
done
sleep 5  # let the build script finish tidying up
echo "    installer $(installer_version)"

echo "==> Flashing (about ten minutes; keep it plugged in and the computer awake)"
LOG="$REPO_ROOT/backups/$name-flash.log"
(cd "$OUT_DIR" && printf '\n\n' | caffeinate -i "$PYTHON" -u manual/manual.py) > "$LOG" 2>&1 \
  || { tr '\r' '\n' < "$LOG" | tail -n 8 >&2; echo "Flashing failed. Put it back in flashing mode and run this again." >&2; exit 1; }
if ! tr '\r' '\n' < "$LOG" | grep -q '^done!'; then
  tr '\r' '\n' < "$LOG" | tail -n 8 >&2
  echo "Flashing did not finish cleanly. Put it back in flashing mode and run this again." >&2
  exit 1
fi

cat <<EOF
==> Done: $name is flashed.

Unplug it, then plug it into any USB power with no buttons held. The first
start takes several minutes. With no bridge paired yet it waits to be paired:
on an Android phone with Bluetooth tethering on, pair with "Homie Panel".
EOF
