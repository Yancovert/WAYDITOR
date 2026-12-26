import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeServer } from "../../server/index.mjs";

function installMockBrowserWindow(initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    const listeners = new Map<string, Set<() => void>>();
    const mockWindow = {
        localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => {
                store.set(key, value);
            },
            removeItem: (key: string) => {
                store.delete(key);
            }
        },
        addEventListener: (ev: string, fn: () => void) => {
            if (!listeners.has(ev)) listeners.set(ev, new Set());
            listeners.get(ev)!.add(fn);
        },
        removeEventListener: (ev: string, fn: () => void) => {
            listeners.get(ev)?.delete(fn);
        }
    };
    Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true });
    return store;
}

describe("WAYDITOR auth and client storage isolation", () => {
    const originalWindow = globalThis.window;
    let dir = "";
    let server: http.Server | null = null;
    let baseUrl = "";

    beforeEach(async () => {
        vi.resetModules();
        installMockBrowserWindow();
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayditor-auth-"));
        const srv = createNodeServer(path.join(dir, "store.json"));
        server = srv;
        await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
        const addr = srv.address();
        if (!addr || typeof addr === "string") throw new Error("unexpected address");
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterEach(async () => {
        if (originalWindow === undefined) {
            Reflect.deleteProperty(globalThis, "window");
        } else {
            Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
        }
        if (server) {
            await new Promise<void>((resolve) => server!.close(() => resolve()));
            server = null;
        }
        if (dir) {
            fs.rmSync(dir, { recursive: true, force: true });
            dir = "";
        }
    });

    it("migrates legacy sync URL without keeping old token and defaults to local mode", async () => {
        installMockBrowserWindow({
            wayditor_sync_v1: JSON.stringify({
                enabled: true,
                url: `${baseUrl}///`,
                token: "stale-shared-token"
            })
        });

        const authMod = await import("./auth");
        const state = authMod.loadAuthState();
        expect(state.mode).toBe("local");
        expect(state.serverUrl).toBe(baseUrl);
        expect(state.token).toBe("");
        expect(state.user).toBeNull();
    });

    it("authenticates against server, isolates local scripts, and syncs explicit move vs copy choices", async () => {
        const authMod = await import("./auth");
        const clientMod = await import("./ScriptApiClient");

        // 1. Create a local-only script with a version snapshot while in Local Mode
        const localOnly = await clientMod.ScriptApiClient.createScript({
            title: "Offline Scratchpad",
            scope: "local"
        });
        await clientMod.ScriptApiClient.createVersion(localOnly.id, {
            name: "Local V1",
            content: localOnly.content,
            wordCount: 5,
            sceneCount: 1
        });
        expect(localOnly.scope).toBe("local");

        // 2. Claim initial admin account and sign into Server Mode
        const health = await authMod.probeServerHealth(baseUrl);
        expect(health.ok).toBe(true);
        expect(health.setupRequired).toBe(true);

        const signedIn = await authMod.setupServerAdmin({
            serverUrl: baseUrl,
            username: "writer1",
            displayName: "Lead Writer",
            password: "strong-password-1"
        });
        expect(signedIn.mode).toBe("server");
        expect(signedIn.user?.role).toBe("admin");

        // 3. Create another local-only script and verify syncWithServer leaves personal scripts on-device
        const keepLocal = await clientMod.ScriptApiClient.createScript({
            title: "Private Notes",
            scope: "local"
        });
        const serverDraft = await clientMod.ScriptApiClient.createScript({
            title: "Shared Episode",
            scope: "server"
        });

        await clientMod.ScriptApiClient.syncWithServer();

        const remoteRes = await fetch(`${baseUrl}/api/scripts`, {
            headers: { Authorization: `Bearer ${signedIn.token}` }
        });
        const remoteList = (await remoteRes.json()) as Array<{ id: string; title: string }>;
        expect(remoteList.map((s) => s.id)).toEqual([serverDraft.id]);

        // 4. Copy one local script (original stays local) and Move the other (with versions) to Server Space
        const copied = await clientMod.ScriptApiClient.syncLocalScriptToServer(keepLocal.id, { move: false });
        expect(copied.id).not.toBe(keepLocal.id);
        expect(copied.scope).toBe("server");

        const moved = await clientMod.ScriptApiClient.syncLocalScriptToServer(localOnly.id, { move: true });
        expect(moved.id).toBe(localOnly.id);
        expect(moved.scope).toBe("server");

        const allClientScripts = await clientMod.ScriptApiClient.listScripts();
        const personalIds = allClientScripts.filter((s) => s.scope === "local").map((s) => s.id);
        const serverIds = allClientScripts.filter((s) => s.scope === "server").map((s) => s.id);
        expect(personalIds).toEqual([keepLocal.id]);
        expect(new Set(serverIds)).toEqual(new Set([serverDraft.id, copied.id, localOnly.id]));

        // Saved version snapshot on the moved script must also sync to server
        const verRes = await fetch(`${baseUrl}/api/scripts/${encodeURIComponent(localOnly.id)}/versions`, {
            headers: { Authorization: `Bearer ${signedIn.token}` }
        });
        const serverVers = (await verRes.json()) as Array<{ name: string }>;
        expect(serverVers.map((v) => v.name)).toContain("Local V1");

        // 5. Save Local Copy creates a device-only copy from a server script
        const savedCopy = await clientMod.ScriptApiClient.saveLocalCopy(serverDraft.id);
        expect(savedCopy.scope).toBe("local");
        expect(savedCopy.id).not.toBe(serverDraft.id);

        // 6. Deleting a synced script queues tombstone + removes it cleanly on next sync
        await clientMod.ScriptApiClient.deleteScript(copied.id);
        await clientMod.ScriptApiClient.syncWithServer();

        const remoteAfterDelete = (await (
            await fetch(`${baseUrl}/api/scripts`, { headers: { Authorization: `Bearer ${signedIn.token}` } })
        ).json()) as Array<{ id: string }>;
        expect(remoteAfterDelete.map((s) => s.id)).not.toContain(copied.id);

        // 6b. Edits made while a sync push is in flight must not be reverted or dropped
        const v1Doc = { type: "doc", content: [{ type: "action", content: [{ type: "text", text: "v1 text" }] }] };
        const v2Doc = { type: "doc", content: [{ type: "action", content: [{ type: "text", text: "v2 newer text" }] }] };
        await clientMod.ScriptApiClient.updateScript(serverDraft.id, { content: v1Doc });
        const realFetch = globalThis.fetch;
        let injectedEdit = false;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            if (!injectedEdit && init?.method === "POST" && url.endsWith("/api/scripts")) {
                injectedEdit = true;
                const res = await realFetch(input, init);
                await clientMod.ScriptApiClient.updateScript(serverDraft.id, { content: v2Doc });
                return res;
            }
            return realFetch(input, init);
        }) as typeof fetch;
        try {
            await clientMod.ScriptApiClient.syncWithServer();
        } finally {
            globalThis.fetch = realFetch;
        }
        expect(injectedEdit).toBe(true);
        const afterRace = await clientMod.ScriptApiClient.getScript(serverDraft.id);
        expect(JSON.stringify(afterRace.content)).toContain("v2 newer text");
        expect(clientMod.ScriptApiClient.hasPendingPush(serverDraft.id)).toBe(true);
        await clientMod.ScriptApiClient.syncWithServer();
        expect(clientMod.ScriptApiClient.hasPendingPush(serverDraft.id)).toBe(false);
        const remoteAfterFollowup = (await (
            await fetch(`${baseUrl}/api/scripts/${encodeURIComponent(serverDraft.id)}`, {
                headers: { Authorization: `Bearer ${signedIn.token}` }
            })
        ).json()) as { content: unknown };
        expect(JSON.stringify(remoteAfterFollowup.content)).toContain("v2 newer text");

        // 7. Switching back to Local Mode hides server scripts and leaves personal scripts intact
        const afterLogout = await authMod.logoutFromServer(true);
        expect(afterLogout.mode).toBe("local");
        const localAfterLogout = await clientMod.ScriptApiClient.listScripts();
        expect(localAfterLogout.every((s) => s.scope === "local")).toBe(true);
        expect(localAfterLogout.map((s) => s.id)).toContain(keepLocal.id);
        expect(localAfterLogout.map((s) => s.id)).toContain(savedCopy.id);
    });

    it("pulls newer server edits instead of overwriting, preserves conflicts in version history, and keeps pending pushes on 401", async () => {
        const authMod = await import("./auth");
        const clientMod = await import("./ScriptApiClient");

        const signedIn = await authMod.setupServerAdmin({
            serverUrl: baseUrl,
            username: "writer1",
            password: "strong-password-1"
        });

        // seed a synced script shared between two devices (phone + pc)
        const docBase = { type: "doc", content: [{ type: "action", content: [{ type: "text", text: "base draft" }] }] };
        const docPhone = { type: "doc", content: [{ type: "action", content: [{ type: "text", text: "phone rewrite" }] }] };
        const docPcStale = { type: "doc", content: [{ type: "action", content: [{ type: "text", text: "pc offline edit" }] }] };

        const created = await clientMod.ScriptApiClient.createScript({
            title: "PASSE",
            content: docBase,
            scope: "server"
        });
        await clientMod.ScriptApiClient.syncWithServer();
        const syncedInitial = await clientMod.ScriptApiClient.getScript(created.id);

        // phone updates the server directly (newer server state)
        const phonePush = await fetch(`${baseUrl}/api/scripts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${signedIn.token}` },
            body: JSON.stringify({
                ...syncedInitial,
                content: docPhone,
                expectedUpdatedAt: syncedInitial.updatedAt
            })
        });
        expect(phonePush.status).toBe(200);
        const phoneSaved = (await phonePush.json()) as { updatedAt: string };
        expect(phoneSaved.updatedAt > syncedInitial.updatedAt).toBe(true);

        // stale expectedUpdatedAt returns 409 conflict with serverScript
        const stalePush = await fetch(`${baseUrl}/api/scripts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${signedIn.token}` },
            body: JSON.stringify({
                ...syncedInitial,
                content: docPcStale,
                expectedUpdatedAt: syncedInitial.updatedAt
            })
        });
        expect(stalePush.status).toBe(409);

        // 1. Clean local cache with skewed future clock must pull phone rewrite, not overwrite server
        const seenRemote: string[] = [];
        const unsub = clientMod.subscribeToScriptEvents(created.id, (ev) => {
            if (ev.type === "script.updated" && ev.source === "remote") seenRemote.push(ev.updatedAt);
        });
        const cachedRaw = JSON.parse(window.localStorage.getItem("wayditor_server_cache_v1") || "{}");
        cachedRaw.scripts[0].updatedAt = "2099-01-01T00:00:00.000Z";
        window.localStorage.setItem("wayditor_server_cache_v1", JSON.stringify(cachedRaw));
        clientMod.resetMemoryCache();

        const reqUrl = (u: RequestInfo | URL) => (typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
        const fetchSpy = vi.spyOn(globalThis, "fetch");
        await clientMod.ScriptApiClient.syncWithServer();
        expect(fetchSpy.mock.calls.some(([u]) => reqUrl(u).includes("/api/scripts?full=0"))).toBe(true);
        fetchSpy.mockRestore();
        unsub();

        const afterPull = await clientMod.ScriptApiClient.getScript(created.id);
        expect(JSON.stringify(afterPull.content)).toContain("phone rewrite");
        expect(seenRemote).toContain(phoneSaved.updatedAt);

        // unchanged second sync must not re-fetch full script body
        const idleSpy = vi.spyOn(globalThis, "fetch");
        await clientMod.ScriptApiClient.syncWithServer();
        expect(idleSpy.mock.calls.some(([u]) => reqUrl(u).endsWith(`/api/scripts/${created.id}`))).toBe(false);
        idleSpy.mockRestore();

        // 2. Legacy dirty cache with no baseUpdatedAt triggers conflict backup instead of silent overwrite
        const dirtyRaw = JSON.parse(window.localStorage.getItem("wayditor_server_cache_v1") || "{}");
        dirtyRaw.scripts[0].content = docPcStale;
        dirtyRaw.scripts[0].updatedAt = "2099-01-01T00:00:00.000Z";
        dirtyRaw.pendingScriptPushes = [created.id];
        dirtyRaw.baseUpdatedAt = {};
        window.localStorage.setItem("wayditor_server_cache_v1", JSON.stringify(dirtyRaw));
        clientMod.resetMemoryCache();

        await clientMod.ScriptApiClient.syncWithServer();
        expect(clientMod.getSyncStatus().conflictCount).toBe(1);
        const afterConflict = await clientMod.ScriptApiClient.getScript(created.id);
        expect(JSON.stringify(afterConflict.content)).toContain("phone rewrite");
        const vers = await clientMod.ScriptApiClient.listVersions(created.id);
        expect(vers.some((v) => v.name.startsWith("Conflict backup") && JSON.stringify(v.content).includes("pc offline edit"))).toBe(
            true
        );

        // 3. 401 session expiry must preserve queued pendingScriptPushes on disk
        await clientMod.ScriptApiClient.updateScript(created.id, {
            content: { type: "doc", content: [{ type: "action", content: [{ type: "text", text: "offline unsynced edit" }] }] }
        });
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })) as typeof fetch;
        try {
            await expect(clientMod.ScriptApiClient.syncWithServer()).rejects.toThrow();
        } finally {
            globalThis.fetch = realFetch;
        }
        const preserved = JSON.parse(window.localStorage.getItem("wayditor_server_cache_v1") || "{}");
        expect(preserved.pendingScriptPushes).toContain(created.id);
    });
});
