#!/usr/bin/env bash
# Builds the Homie panel firmware installer with Docker.
#
# Output: firmware/out/ (bootfs.bin, rootfs.img, env.txt, meta.json, nixos.zip)
#
# Two stages:
#   1. The nixos-superbird builder image builds the system with Nix.
#   2. A plain Alpine container assembles the boot image with mtools.
#
# Stage 2 replaces the builder's own make-bootfs.sh, which loop-mounts the
# boot image. That mount fails under Docker Desktop on macOS, and mtools does
# the same job without needing a privileged container.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIRMWARE_DIR="$REPO_ROOT/firmware"
BUILDER_IMAGE="ghcr.io/joeyeamigh/nixos-superbird/builder:latest"
# Offset of the FAT boot partition inside bootfs.bin, from nixos-superbird.
BOOT_PART_OFFSET=4194304

# Docker volumes that cache downloaded packages between builds.
NIX_STORE_VOLUME="${HOMIE_NIX_STORE_VOLUME:-homie-nix-store}"
NIX_ROOT_VOLUME="${HOMIE_NIX_ROOT_VOLUME:-homie-nix-root}"

cd "$FIRMWARE_DIR"

# The firmware can only see files inside firmware/, so the panel's web pages
# are copied in before each build. Without ui/, the panel shows a test page.
rm -rf panel-ui
if [[ -d "$REPO_ROOT/ui" ]]; then
  echo "==> Staging ui/ as the panel's pages"
  cp -R "$REPO_ROOT/ui" panel-ui
fi

echo "==> Building the system with Nix (this downloads a lot the first time)"
# --privileged is required by the Nix sandbox inside the builder. The
# container only sees this firmware folder and two named cache volumes.
docker run --privileged --rm \
  -v "$FIRMWARE_DIR":/workdir \
  -v "$NIX_STORE_VOLUME":/nix \
  -v "$NIX_ROOT_VOLUME":/root \
  "$BUILDER_IMAGE" \
  nix build '.#nixosConfigurations.superbird.config.system.build.installer' --show-trace

echo "==> Assembling the boot image and packaging the installer"
docker run --rm \
  -v "$NIX_STORE_VOLUME":/nix:ro \
  -v "$FIRMWARE_DIR":/workdir \
  -e BOOT_PART_OFFSET="$BOOT_PART_OFFSET" \
  -e OWNER="$(id -u):$(id -g)" \
  alpine:3 sh -euc '
    apk add --no-cache mtools zip >/dev/null
    src="$(readlink /workdir/result)"
    rm -rf /workdir/out && mkdir /workdir/out
    cp -rL "$src"/. /workdir/out/
    cd /workdir/out
    chmod -R u+w .
    mv builder/bootfs-blank.bin bootfs.bin
    part="bootfs.bin@@$BOOT_PART_OFFSET"
    mcopy -i "$part" builder/kernel ::Image
    mcopy -i "$part" builder/superbird.dtb ::superbird.dtb
    mcopy -i "$part" builder/initrd ::initrd
    mcopy -i "$part" builder/bootargs.txt ::bootargs.txt
    mdir -i "$part" ::
    rm -rf builder
    zip -q nixos.zip rootfs.img bootfs.bin meta.json env.txt readme.md
    chown -R "$OWNER" /workdir/out
  '

echo "==> Done. Installer is in $FIRMWARE_DIR/out"
