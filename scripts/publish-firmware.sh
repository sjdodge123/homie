#!/usr/bin/env bash
# Build the panel firmware, sign it, and put it on the hub for panels to
# pick up. A panel that is plugged into a computer then offers the update on
# its own screen.
#
#   scripts/publish-firmware.sh
#
# What makes this safe to do over a home network: every part of the build is
# signed with a key that is made here, the first time, and never leaves this
# machine (firmware/keys/, which git ignores). The matching public key is
# built into the firmware, and a panel refuses anything not signed with it.
# So the hub only stores builds; it cannot change what a panel installs.
#
# The first time:
#   1. Run this script. It makes the signing key and an upload token.
#   2. Put the upload token on the hub: copy firmware/keys/upload-token into
#      the hub's firmware folder (HOMIE_FIRMWARE_DIR) as upload-token.
#   3. Install the firmware on each panel once by cable
#      (scripts/push-firmware.sh), so it has the public key and the updater.
# After that, publishing is just running this script.
#
# Settings:
#   HOMIE_HUB_URL   where the hub is; default: homie.hubUrl in firmware/local.nix
#   HOMIE_NIX_STORE_VOLUME, HOMIE_NIX_ROOT_VOLUME   as for build-firmware.sh
#
# Requires Docker and curl. The first run uploads the whole system, about a
# gigabyte. Later runs upload only what changed.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIRMWARE_DIR="$REPO_ROOT/firmware"
BUILDER_IMAGE="ghcr.io/joeyeamigh/nixos-superbird/builder:latest"
NIX_STORE_VOLUME="${HOMIE_NIX_STORE_VOLUME:-homie-nix-store}"
NIX_ROOT_VOLUME="${HOMIE_NIX_ROOT_VOLUME:-homie-nix-root}"
KEYS="$FIRMWARE_DIR/keys"
CACHE="$FIRMWARE_DIR/out/update-cache"

cd "$FIRMWARE_DIR"

HUB="${HOMIE_HUB_URL:-}"
if [[ -z "$HUB" && -f local.nix ]]; then
  HUB="$(sed -n 's/^[^#]*homie\.hubUrl *= *"\([^"]*\)".*/\1/p' local.nix | head -n 1)"
fi
HUB="${HUB%/}"
if [[ -z "$HUB" ]]; then
  echo "No hub to publish to. Set homie.hubUrl in firmware/local.nix, or HOMIE_HUB_URL." >&2
  exit 1
fi

mkdir -p "$KEYS"
chmod 700 "$KEYS"
if [[ ! -s "$KEYS/upload-token" ]]; then
  (umask 077 && head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' >"$KEYS/upload-token")
  echo "==> Made an upload token: firmware/keys/upload-token"
  echo "    Copy that file into the hub's firmware folder, named upload-token."
fi

rm -rf panel-ui
if [[ -d "$REPO_ROOT/ui" ]]; then
  echo "==> Staging ui/ as the panel's pages"
  cp -R "$REPO_ROOT/ui" panel-ui
fi

echo "==> Building and signing"
docker run --privileged --rm \
  -v "$FIRMWARE_DIR":/workdir \
  -v "$NIX_STORE_VOLUME":/nix \
  -v "$NIX_ROOT_VOLUME":/root \
  "$BUILDER_IMAGE" \
  bash -euo pipefail -c '
    cd /workdir
    if [ ! -s keys/update-key.secret ]; then
      echo "making the signing key (firmware/keys/update-key.secret; keep it, and keep it private)"
      nix-store --generate-binary-cache-key "homie-update-$(date +%Y%m%d)" keys/update-key.secret keys/update-key.pub
      chmod 600 keys/update-key.secret
      # Anything signed with an earlier key is of no use to panels now.
      rm -rf out/update-cache
      touch keys/.new-key
    fi
    nix build ".#nixosConfigurations.superbird.config.system.build.toplevel" --out-link /tmp/system --show-trace
    system="$(readlink -f /tmp/system)"
    version="$(nix eval --raw ".#nixosConfigurations.superbird.config.superbird.version")"
    echo "built $version: $system"
    mkdir -p out/update-cache
    echo "signing and packing (the first time this is the whole system and takes a while)"
    nix copy --to "file:///workdir/out/update-cache?compression=zstd&secret-key=/workdir/keys/update-key.secret" "$system"
    printf "{\"version\": \"%s\", \"system\": \"%s\", \"published\": \"%s\"}\n" \
      "$version" "$system" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > out/update-latest.json
  '

if [[ -e "$KEYS/.new-key" ]]; then
  rm -f "$KEYS/.new-key"
  echo
  echo "A new signing key was made. Panels only trust a key that is built into"
  echo "their firmware, so install this build on each panel once by cable:"
  echo "    scripts/push-firmware.sh"
  echo
fi

echo "==> Uploading to $HUB"
# The token goes to curl in a file, so it never shows in a process list.
HEADER="$KEYS/.upload-header"
(umask 077 && printf 'Authorization: Bearer %s\n' "$(tr -d '\r\n' <"$KEYS/upload-token")" >"$HEADER")
trap 'rm -f "$HEADER"' EXIT

put() { # put <file> <address>
  local code
  # -T sends the file as it is read, so a multi-gigabyte image is never held in memory.
  code="$(curl -s -o /dev/null -w '%{http_code}' -H @"$HEADER" -T "$1" "$2" || true)"
  case "$code" in
    200) return 0 ;;
    401) echo "The hub refused the upload token. Is firmware/keys/upload-token the same as the hub's upload-token file?" >&2 ;;
    403) echo "The hub is not set up to take firmware: give it HOMIE_FIRMWARE_DIR and an upload-token file there." >&2 ;;
    000) echo "Could not reach the hub at $HUB." >&2 ;;
    *) echo "The hub answered $code for $2." >&2 ;;
  esac
  return 1
}

sent=0
kept=0
cd "$CACHE"
while IFS= read -r file; do
  file="${file#./}"
  address="$HUB/homie/firmware/cache/$file"
  # A packed store path never changes once it has a name, so one the hub
  # already holds is left alone. The small index files are always sent.
  if [[ "$file" == nar/* ]] && [[ "$(curl -s -o /dev/null -w '%{http_code}' -I "$address" || true)" == "200" ]]; then
    kept=$((kept + 1))
    continue
  fi
  put "$file" "$address"
  sent=$((sent + 1))
done < <(find . -type f ! -name '*.part' | sort)
echo "    sent $sent files, $kept already there"

# Last of all, so panels are only told of a build that has fully arrived.
put "$FIRMWARE_DIR/out/update-latest.json" "$HUB/homie/firmware/latest.json"

# The installer: the whole image a browser writes onto a stock Car Thing when
# a new panel is set up from the hub's pages. scripts/build-firmware.sh makes
# it, which takes a while, so it is only sent when it is of this version.
version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$FIRMWARE_DIR/out/update-latest.json")"
built="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$FIRMWARE_DIR/out/meta.json" 2>/dev/null | head -n 1)"
if [[ -n "$built" && "$built" == "$version" ]]; then
  echo "==> Uploading the $version installer for new panels (about 3 GB the first time)"
  cd "$FIRMWARE_DIR/out"
  shasum -a 256 bootfs.bin rootfs.img >sha256sums.txt
  for file in boot/* bootfs.bin rootfs.img env.txt sha256sums.txt meta.json; do
    [[ -f "$file" ]] || continue
    address="$HUB/homie/firmware/installer/$file"
    # The two images are skipped when the hub already holds ones of this
    # size and the list of sums has not changed; everything else is small.
    here="$(wc -c <"$file" | tr -d ' ')"
    there="$(curl -s -I "$address" | tr -d '\r' | sed -n 's/^[Cc]ontent-[Ll]ength: *//p' | head -n 1)"
    if [[ "$file" == *.img || "$file" == *.bin ]] && [[ "$here" == "$there" ]] &&
      curl -s "$HUB/homie/firmware/installer/sha256sums.txt" | cmp -s - sha256sums.txt; then
      continue
    fi
    put "$file" "$address"
  done
  echo "    New panels set up from the hub's pages will get $version."
else
  echo "==> The installer for new panels was not sent: firmware/out holds ${built:-none}, this build is $version."
  echo "    Run scripts/build-firmware.sh and publish again to change what new panels are set up with."
fi
echo "==> Published $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$FIRMWARE_DIR/out/update-latest.json")"
echo "    A panel on this firmware line offers it when it is next plugged into a computer."
