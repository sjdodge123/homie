#!/usr/bin/env bash
# Updates a panel that already runs Homie firmware, over USB, without
# reflashing. Builds the system, copies only what changed to the panel, and
# switches to it. Much quicker than build-firmware.sh plus a flash, and it
# keeps the panel's Bluetooth pairing and settings.
#
# The panel must be plugged into this computer and reachable at 172.16.42.2.
# Use build-firmware.sh and a flash for a panel still on stock firmware, or
# when a push leaves one in a state it cannot recover from.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIRMWARE_DIR="$REPO_ROOT/firmware"
BUILDER_IMAGE="ghcr.io/joeyeamigh/nixos-superbird/builder:latest"
PANEL="${HOMIE_PANEL_ADDRESS:-172.16.42.2}"
NIX_STORE_VOLUME="${HOMIE_NIX_STORE_VOLUME:-homie-nix-store}"
NIX_ROOT_VOLUME="${HOMIE_NIX_ROOT_VOLUME:-homie-nix-root}"

cd "$FIRMWARE_DIR"

# nixos-superbird ships a fixed SSH key for the USB link; a built installer
# has a copy.
KEY="$FIRMWARE_DIR/out/ssh/ssh_ed25519_key"
if [[ ! -f "$KEY" ]]; then
  echo "No panel key at $KEY. Run scripts/build-firmware.sh once first." >&2
  exit 1
fi

rm -rf panel-ui
if [[ -d "$REPO_ROOT/ui" ]]; then
  echo "==> Staging ui/ as the panel's pages"
  cp -R "$REPO_ROOT/ui" panel-ui
fi

echo "==> Building, copying to the panel at $PANEL, and switching"
# --privileged is required by the Nix sandbox inside the builder.
docker run --privileged --rm \
  -v "$FIRMWARE_DIR":/workdir \
  -v "$NIX_STORE_VOLUME":/nix \
  -v "$NIX_ROOT_VOLUME":/root \
  -e PANEL="$PANEL" \
  "$BUILDER_IMAGE" \
  bash -euo pipefail -c '
    command -v ssh >/dev/null || nix-env -iA nixpkgs.openssh >/dev/null
    install -m 600 /workdir/out/ssh/ssh_ed25519_key /tmp/panel_key
    export NIX_SSHOPTS="-i /tmp/panel_key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=10"
    panel() { ssh $NIX_SSHOPTS "root@$PANEL" "$@"; }

    panel true || { echo "Cannot reach the panel at $PANEL over USB." >&2; exit 1; }

    nix build ".#nixosConfigurations.superbird.config.system.build.toplevel" --out-link /tmp/system --show-trace
    system="$(readlink -f /tmp/system)"
    echo "built $system"

    if [ "$(panel readlink -f /run/current-system)" = "$system" ]; then
      echo "The panel already runs this system. Nothing to do."
      exit 0
    fi

    echo "copying to the panel (only what it does not have yet)"
    nix copy --no-check-sigs --to "ssh://root@$PANEL" "$system"

    # A panel new enough to have the command shows its do-not-unplug screen
    # while it switches, and has it taken down again however this ends.
    version="$(nix eval --raw ".#nixosConfigurations.superbird.config.superbird.version" 2>/dev/null || true)"
    say() { panel "command -v homie-update >/dev/null && homie-update say $1 $version" >/dev/null 2>&1 || true; }
    trap "say none" EXIT
    say installing

    echo "switching"
    # Run the switch as its own unit: it restarts the network and the screen,
    # and must not die if this connection drops for a moment.
    panel "nix-env -p /nix/var/nix/profiles/system --set $system && systemctl reset-failed homie-switch 2>/dev/null; systemd-run --unit=homie-switch --collect --quiet $system/bin/switch-to-configuration switch"
    for _ in $(seq 1 60); do
      sleep 3
      state="$(panel systemctl is-active homie-switch 2>/dev/null || true)"
      [ "$state" = "active" ] || [ "$state" = "activating" ] || break
    done
    panel "journalctl -u homie-switch --no-pager -n 12 | cut -c1-160" || true
    if [ "$(panel readlink -f /run/current-system)" = "$system" ]; then
      say done
      sleep 8
      echo "The panel now runs $system"
    else
      echo "The switch did not take. The panel still runs its previous system." >&2
      exit 1
    fi
  '

echo "==> Done"
