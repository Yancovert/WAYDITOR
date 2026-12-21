# WAYDITOR

Offline-first screenplay editor (Next.js, TipTap, Tauri v2) with standalone Local Mode and Server Mode sync.

## Run
```bash
npm install
npm run dev           # web on :3002
npm run desktop:dev   # Tauri desktop
npm run desktop:build # native binary
npm test
```

## Modes and Sync Server
Self-host `server/index.mjs` (Node 20+ or `server/Dockerfile`), or deploy `server/worker.mjs` to Cloudflare Workers + D1 (`DB` binding).

Visit your server root URL (`GET /`) in a browser to create the initial Admin account on first run and manage user accounts from the web portal. In WAYDITOR, open **Mode & Sync** to switch between **Local Mode** (on-device storage only) and **Server Mode** (username/password sync), and move or copy local scripts into your Server Space.

See [docs/AUTH_AND_SYNC.md](docs/AUTH_AND_SYNC.md) for architecture, session handling, and API routes.

## Releases
Tag pushes (`v*`) ship the Linux client, server tarball, debug-signed Android `arm64` APK, and `SHA256SUMS.txt`.
