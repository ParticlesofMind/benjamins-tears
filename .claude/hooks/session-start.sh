#!/bin/bash
set -euo pipefail

# Only provision Claude Code on the web sessions; leave local dev machines alone.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

echo '{"async": true, "asyncTimeout": 300000}'

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(pwd)}"
cd "$PROJECT_DIR"

GODOT_VERSION="4.6.2-stable"
GODOT_DIR="$HOME/.local/share/godot/$GODOT_VERSION"
GODOT_BIN="$GODOT_DIR/Godot_v${GODOT_VERSION}_linux.x86_64"

# --- Git LFS: pull real binary assets (models, textures, addon .so/.dll files) ---
# Without this, models/*.glb and addon native libraries are just LFS pointer
# text files and Godot fails to import or load them.
if ! command -v git-lfs >/dev/null 2>&1; then
  if [ "$(id -u)" = "0" ]; then
    apt-get update -qq && apt-get install -y -qq git-lfs
  else
    sudo apt-get update -qq && sudo apt-get install -y -qq git-lfs
  fi
fi
git lfs install --local >/dev/null
git lfs pull

# --- GDScript formatter/linter (matches requirements-dev.txt) ---
pip install --quiet -r requirements-dev.txt

# --- Godot engine binary (headless-capable editor build) ---
if [ ! -x "$GODOT_BIN" ]; then
  mkdir -p "$GODOT_DIR"
  curl -sSL "https://github.com/godotengine/godot/releases/download/${GODOT_VERSION}/Godot_v${GODOT_VERSION}_linux.x86_64.zip" -o /tmp/godot.zip
  unzip -q -o /tmp/godot.zip -d "$GODOT_DIR"
  chmod +x "$GODOT_BIN"
  rm -f /tmp/godot.zip
fi
ln -sf "$GODOT_BIN" "$GODOT_DIR/godot"

{
  echo "export PATH=\"$GODOT_DIR:\$PATH\""
  echo "export GODOT_BIN=\"$GODOT_BIN\""
} >> "$CLAUDE_ENV_FILE"

# Import assets once up front so a following GUT run or headless smoke test
# doesn't have to pay for the import pass itself (Dialogue Manager .dialogue
# files in particular need to be imported before GUT can load them).
"$GODOT_BIN" --headless --path "$PROJECT_DIR" --import
