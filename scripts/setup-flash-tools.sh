#!/usr/bin/env bash
# Installs the tools needed to talk to a Car Thing over USB: libusb, a Python
# virtual environment with pyusb and pyamlboot, and superbird-tool.
#
# Everything lands in ./tools, which is gitignored. Safe to re-run.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS_DIR="$REPO_ROOT/tools"
SUPERBIRD_TOOL_REPO="https://github.com/ThingLabsOSS/superbird-tool"
# Pinned so the backup and restore commands in the docs keep matching the tool.
SUPERBIRD_TOOL_COMMIT="da05fb49f7ebb2d0aebff128d3e197fd087d1709"

PYTHON="${PYTHON:-python3}"

if [[ "$(uname -s)" == "Darwin" ]]; then
  if ! command -v brew >/dev/null; then
    echo "Homebrew is required on macOS: https://brew.sh" >&2
    exit 1
  fi
  brew list libusb >/dev/null 2>&1 || brew install libusb
else
  if ! ldconfig -p 2>/dev/null | grep -q libusb-1.0; then
    echo "Install libusb first, for example: sudo apt install libusb-1.0-0" >&2
    exit 1
  fi
fi

mkdir -p "$TOOLS_DIR"

if [[ ! -d "$TOOLS_DIR/.venv" ]]; then
  "$PYTHON" -m venv "$TOOLS_DIR/.venv"
fi
# The PyPI releases of both packages are too old: pyamlboot lacks bulkcmd, and
# Apple Silicon needs pyusb from its main branch.
"$TOOLS_DIR/.venv/bin/python" -m pip install --quiet --upgrade pip
"$TOOLS_DIR/.venv/bin/python" -m pip install --quiet \
  "git+https://github.com/pyusb/pyusb" \
  "git+https://github.com/superna9999/pyamlboot"

if [[ ! -d "$TOOLS_DIR/superbird-tool/.git" ]]; then
  git clone "$SUPERBIRD_TOOL_REPO" "$TOOLS_DIR/superbird-tool"
fi
git -C "$TOOLS_DIR/superbird-tool" fetch --quiet origin
git -C "$TOOLS_DIR/superbird-tool" checkout --quiet "$SUPERBIRD_TOOL_COMMIT"

cat <<EOF

Tools are ready. To check for a Car Thing in USB mode (hold buttons 1 and 4
while plugging it in):

  cd "$TOOLS_DIR/superbird-tool"
  ../.venv/bin/python superbird_tool.py --find_device
EOF
