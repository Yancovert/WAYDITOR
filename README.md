# WAYDITOR

Offline-first screenplay editor (Next.js, TipTap, Tauri v2) with optional custom sync server.

## Run
```bash
npm install
npm run dev           # web on :3002
npm run desktop:dev   # Tauri desktop
npm run desktop:build # native binary
npm test
```

## Sync Server
Self-host `server/index.mjs` (Node 20+ or `server/Dockerfile`), or deploy `server/worker.mjs` on Cloudflare Workers + D1 (`WAYDITOR_TOKEN` secret).

Set the server URL and bearer token under **Offline / Sync** in the dashboard. Scripts marked **Personal (Local only)** stay on-device; **Synced** scripts sync content, shelves, and beat boards.

## Releases
Tag pushes (`v*`) ship Linux client, server tarball, debug-signed Android `arm64` APK, and `SHA256SUMS.txt`.
