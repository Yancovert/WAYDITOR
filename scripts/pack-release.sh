#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
OUT="$ROOT/releases"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

rm -rf "$OUT"
mkdir -p "$OUT" "$TMP/client" "$TMP/server"

BIN="$ROOT/src-tauri/target/release/wayditor"
if [ ! -f "$BIN" ]; then
    echo "missing binary at $BIN - run npx tauri build --no-bundle first" >&2
    exit 1
fi

cp "$BIN" "$TMP/client/wayditor"
cp "$ROOT/src-tauri/icons/icon.png" "$TMP/client/wayditor.png"
cat > "$TMP/client/wayditor.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=WAYDITOR
Comment=Offline-first screenplay editor
Exec=wayditor
Icon=wayditor
Terminal=false
Categories=Office;Utility;TextEditor;
StartupWMClass=wayditor
EOF
tar -C "$TMP/client" -czf "$OUT/wayditor-client-linux-x86_64-v${VERSION}.tar.gz" .

cp "$ROOT/server/index.mjs" "$ROOT/server/package.json" "$ROOT/server/Dockerfile" "$TMP/server/"
tar -C "$TMP/server" -czf "$OUT/wayditor-server-v${VERSION}.tar.gz" .

(cd "$OUT" && sha256sum wayditor-client-linux-x86_64-v${VERSION}.tar.gz wayditor-server-v${VERSION}.tar.gz > SHA256SUMS.txt)
ls -lh "$OUT"
cat "$OUT/SHA256SUMS.txt"
