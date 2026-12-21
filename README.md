# WAYDITOR

Personal offline-first screenplay editor forked from Project Stairway's `@platform/script`. Runs locally as a Tauri desktop app or in a browser without auth or a remote backend.

## Layout
- `src/editor/` and `src/components/`: kept aligned with Project Stairway's `apps/script/` so editor fixes can port straight back.
- `src/contracts/screenplay.ts`: local DTO types replacing `@platform/contracts`.
- `src/lib/ScriptApiClient.ts`: local-first adapter using Tauri disk storage (`~/.local/share/wayditor/store.json` + rolling `.bak` copy), with `localStorage` fallback in browser dev mode. Swap this file when adding a sync server or Android client later.
- `src-tauri/`: Tauri v2 desktop wrapper.

## Commands
```bash
npm install
npm run dev           # browser mode on http://localhost:3002
npm run build         # static export to out/
npm run test          # vitest suite
npm run typecheck
npm run lint
npm run desktop:dev   # Tauri desktop dev window
npm run desktop:build # native desktop binary
```
