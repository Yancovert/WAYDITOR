# WAYDITOR Auth and Sync

WAYDITOR uses its own standalone account and session module (`src/lib/auth.ts`, `server/shared.mjs`). It does not rely on external SSO providers, shared workspaces, or invite tokens.

## Workspace Modes

### Local Mode
- Active by default with zero network calls.
- Scripts live in `wayditor_personal_store_v1` in device storage (`localStorage`), with the active script open at `/editor`.
- An optional local display name (`Writer` by default) is stored locally and attached to newly created scripts and snapshots.

### Server Mode
- Connects to a WAYDITOR sync server (Cloudflare Worker + D1 via `server/worker.mjs`, or Node via `server/index.mjs`) using username and password login.
- Keeps two separate areas inside the same dashboard:
  - **Local Only (`scope: "local"`)**: stays strictly on the current device and never syncs unless you choose to move or copy it.
  - **Server Space (`scope: "server"`)**: synced to your signed-in account on the server and cached locally in `wayditor_server_cache_v1` (keyed per `${serverUrl}::${user.id}`) so edits work offline and push in the background when back online.
- Moving or copying between areas:
  - **Move to Server Space**: moves a local script and its saved version snapshots into Server Space and removes it from Local Only once queued/synced.
  - **Upload Copy to Server**: creates an independent Server Space copy while leaving the Local Only original untouched.
  - **Save Local Copy / Move to Local Only**: creates a device-only copy or demotes a Server Space script back to the device (queueing a server delete).
  - **Push All Local Scripts**: available inside Mode & Sync settings to move or copy all device-only scripts in one action.

## Account Portal Website

Visiting the server root (`GET /`) opens a web account portal served directly by `server/portal.mjs`:

1. **First run**: when the server has zero users (`setupRequired: true`), `/` shows an admin setup form. The first admin account adopts any legacy `sync-user` scripts or shelves already in the database.
2. **Normal use**: users sign in with username + password to copy their server URL for the WAYDITOR client, change their password, or inspect/revoke active sessions.
3. **Admin management**: admins can create accounts (`admin` or `user` roles), reset user passwords (which immediately clears that user's active sessions), enable/disable accounts, change roles, and delete accounts along with their server data.

There is no public sign-up route; accounts are provisioned by an admin on the web portal.

## Security Model

- Passwords are salted with 16 random bytes and hashed with `PBKDF2-SHA256` at `100,000` iterations via Web Crypto (`crypto.subtle`).
- Login/setup issues an opaque random `wayditor_...` session token (30-day TTL). Only the `SHA-256` hex digest of the token is stored in the `sessions` table.
- Web portal requests authenticate via an `HttpOnly; SameSite=Lax` cookie (`wayditor_session`, plus `Secure` over HTTPS) guarded by an `Origin` check on mutations.
- Desktop, mobile, and static web app requests authenticate via `Authorization: Bearer <token>` stored locally in `wayditor_auth_v1`.
- Every script, shelf, and version row is scoped to `owner_id`. Cross-user access returns `404` or `403`.

## HTTP Endpoints

- `GET /`: Web account portal HTML
- `GET /api/health`: `{ ok, setupRequired, authMode: "accounts" }`
- `POST /api/auth/setup`: Initial admin creation (returns `409` once any user exists)
- `POST /api/auth/login`: Sign in with username/password -> `{ token, user }`
- `POST /api/auth/logout`: Revoke current session and clear cookie
- `GET /api/auth/me`: Current user profile and script/shelf counts
- `POST /api/auth/password`: Change current user password (revokes other sessions)
- `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`: List or revoke user sessions
- `GET /api/admin/users`, `POST /api/admin/users`, `PATCH /api/admin/users/:id`, `DELETE /api/admin/users/:id`: Admin user CRUD
- `GET/POST /api/shelves`, `PATCH/DELETE /api/shelves/:id`: User-scoped shelves
- `GET/POST /api/scripts`, `GET/PATCH/DELETE /api/scripts/:id`: User-scoped scripts and beat boards
- `GET/POST /api/scripts/:id/versions`, `POST /api/scripts/:id/versions/:versionId/restore`: Script snapshots
