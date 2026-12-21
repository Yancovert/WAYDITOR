# WAYDITOR

Offline-first screenplay editor with WGA/Final Draft formatting, bundled offline fonts, hard-isolated local scripts, and an optional self-hosted sync server in the same repo.

## Layout
- `src/`: Next.js + TipTap editor (`src/editor/`, `src/components/`) and local-first client (`src/lib/ScriptApiClient.ts`, `src/lib/sync.ts`).
- `src-tauri/`: Tauri v2 desktop wrapper storing data in `~/.local/share/wayditor/store.json` (+ `.bak`).
- `server/`: zero-dependency Node sync server (`index.mjs` + `Dockerfile`).

## Client Setup
```bash
npm install
npm run dev           # browser mode on http://localhost:3002
npm run build         # static export to out/
npm run desktop:dev   # Tauri desktop dev window
npm run desktop:build # native desktop binary
npm run test          # vitest suite
```

## Sync Server Setup (optional)
Run on any Node 20+ host, VPS, or Docker container (port `7860` works directly with Hugging Face Spaces Docker too):
```bash
cd server
WAYDITOR_TOKEN="pick-a-long-secret" PORT=8787 node index.mjs
```
Or with Docker:
```bash
cd server
docker build -t wayditor-server .
docker run -d -p 7860:7860 -e WAYDITOR_TOKEN="pick-a-long-secret" -v wayditor-data:/app/data wayditor-server
```
Then open `WAYDITOR` -> click **Offline / Sync** in the dashboard header -> enter your server URL + token -> **Test** -> **Save**. Only scripts marked **Synced** touch the server; **Personal (Local only)** scripts stay strictly on-device.

## Release Packs
GitHub Releases on `v*` tags ship the Linux client tarball, self-hosted server tarball, debug-signed Android `arm64` APK (sideloadable directly), and `SHA256SUMS.txt`.

Locally:
- Linux + server: `bash scripts/pack-release.sh`
- Android APK (requires Android SDK, NDK, Java 17, and `aarch64-linux-android` Rust target): `npx tauri android init --ci && npx tauri android build --ci --debug --apk --target aarch64`
