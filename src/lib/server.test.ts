import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeServer } from "../../server/index.mjs";

async function startTestServer(seedStore?: Record<string, unknown>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wayditor-test-"));
    const storePath = path.join(dir, "store.json");
    if (seedStore) {
        fs.writeFileSync(storePath, JSON.stringify(seedStore));
    }
    const server = createNodeServer(storePath);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("unexpected address");
    return {
        dir,
        storePath,
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`
    };
}

function stopTestServer(ctx: { dir: string; server: http.Server }) {
    return new Promise<void>((resolve) => {
        ctx.server.close(() => {
            fs.rmSync(ctx.dir, { recursive: true, force: true });
            resolve();
        });
    });
}

describe("WAYDITOR sync server and web portal", () => {
    const active: Array<{ dir: string; server: http.Server }> = [];

    afterEach(async () => {
        while (active.length > 0) {
            const ctx = active.pop();
            if (ctx) await stopTestServer(ctx);
        }
    });

    it("serves the account web portal at / without placeholder attributes and reports setupRequired", async () => {
        const ctx = await startTestServer();
        active.push(ctx);

        const htmlRes = await fetch(`${ctx.baseUrl}/`);
        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers.get("cache-control")).toBe("no-store");
        const html = await htmlRes.text();
        expect(html).toContain("WAYDITOR Server");
        expect(html).not.toMatch(/placeholder\s*=/i);

        const headRoot = await fetch(`${ctx.baseUrl}/`, { method: "HEAD" });
        expect(headRoot.status).toBe(200);

        const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
        expect(healthRes.status).toBe(200);
        expect(await healthRes.json()).toEqual({
            ok: true,
            setupRequired: true,
            authMode: "accounts"
        });
    });

    it("adopts legacy sync-user scripts and shelves during first admin setup and blocks duplicate setup", async () => {
        const ctx = await startTestServer({
            users: [],
            sessions: [],
            shelves: [{ id: "sh-1", userId: "sync-user", name: "Drafts", createdAt: "2026-01-01T00:00:00.000Z" }],
            scripts: [
                {
                    id: "sc-1",
                    ownerId: "sync-user",
                    owner: { id: "sync-user", username: "Sync User", avatarUrl: null },
                    title: "Adopted Draft",
                    content: { type: "doc", content: [] },
                    titlePage: null,
                    beatBoard: null,
                    shelfId: "sh-1",
                    category: null,
                    scope: "studio",
                    wordCount: 42,
                    sceneCount: 1,
                    createdAt: "2026-01-01T00:00:00.000Z",
                    updatedAt: "2026-01-01T00:00:00.000Z"
                }
            ],
            versions: {}
        });
        active.push(ctx);

        const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "admin1", displayName: "Lead", password: "password123" })
        });
        expect(setupRes.status).toBe(201);
        const setupBody = (await setupRes.json()) as {
            token: string;
            user: { id: string; username: string; role: string };
            adopted: { scripts: number; shelves: number };
        };
        expect(setupBody.user.role).toBe("admin");
        expect(setupBody.token.startsWith("wayditor_")).toBe(true);
        expect(setupBody.adopted.scripts).toBe(1);
        expect(setupBody.adopted.shelves).toBe(1);

        // set-cookie must also be issued for browser portal logins
        const setCookie = setupRes.headers.get("set-cookie") || "";
        expect(setCookie).toContain("wayditor_session=");
        expect(setCookie).toContain("HttpOnly");

        const healthAfter = await fetch(`${ctx.baseUrl}/api/health`);
        expect((await healthAfter.json()).setupRequired).toBe(false);

        const secondSetup = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "admin2", password: "password123" })
        });
        expect(secondSetup.status).toBe(409);

        const scriptsRes = await fetch(`${ctx.baseUrl}/api/scripts`, {
            headers: { Authorization: `Bearer ${setupBody.token}` }
        });
        const scripts = (await scriptsRes.json()) as Array<{ id: string; title: string; scope: string; ownerId: string }>;
        expect(scripts).toHaveLength(1);
        expect(scripts[0]?.id).toBe("sc-1");
        expect(scripts[0]?.ownerId).toBe(setupBody.user.id);
        expect(scripts[0]?.scope).toBe("server");
    });

    it("isolates scripts/shelves/versions per user, enforces admin RBAC, and revokes disabled or reset accounts", async () => {
        const ctx = await startTestServer();
        active.push(ctx);

        const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "boss", password: "password123" })
        });
        const { token: adminToken } = (await setupRes.json()) as { token: string };

        const createUserRes = await fetch(`${ctx.baseUrl}/api/admin/users`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice-pass-99", role: "user" })
        });
        expect(createUserRes.status).toBe(201);
        const { user: alice } = (await createUserRes.json()) as { user: { id: string } };

        const loginAlice = await fetch(`${ctx.baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "alice", password: "alice-pass-99" })
        });
        expect(loginAlice.status).toBe(200);
        const aliceCookie = (loginAlice.headers.get("set-cookie") || "").split(";")[0] || "";
        const { token: aliceToken } = (await loginAlice.json()) as { token: string };

        // cross-origin cookie mutation is blocked while same-origin cookie works
        const csrfBlock = await fetch(`${ctx.baseUrl}/api/shelves`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Origin: "https://evil.example",
                Cookie: aliceCookie
            },
            body: JSON.stringify({ id: "bad-shelf", name: "CSRF" })
        });
        expect(csrfBlock.status).toBe(403);

        // standard user cannot reach /api/admin/*
        const deniedAdmin = await fetch(`${ctx.baseUrl}/api/admin/users`, {
            headers: { Authorization: `Bearer ${aliceToken}` }
        });
        expect(deniedAdmin.status).toBe(403);

        // admin creates a private script
        await fetch(`${ctx.baseUrl}/api/scripts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ id: "boss-script", title: "Boss Only", content: { type: "doc", content: [] } })
        });

        // alice creates her own script and version snapshot
        await fetch(`${ctx.baseUrl}/api/scripts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceToken}` },
            body: JSON.stringify({ id: "alice-script", title: "Alice Only", content: { type: "doc", content: [] } })
        });
        await fetch(`${ctx.baseUrl}/api/scripts/alice-script/versions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceToken}` },
            body: JSON.stringify({ id: "v1", name: "Draft 1", content: { type: "doc", content: [] } })
        });

        // cross-user reads return 404 or empty lists
        const aliceList = (await (
            await fetch(`${ctx.baseUrl}/api/scripts`, { headers: { Authorization: `Bearer ${aliceToken}` } })
        ).json()) as Array<{ id: string }>;
        expect(aliceList.map((s) => s.id)).toEqual(["alice-script"]);

        const aliceReadsBoss = await fetch(`${ctx.baseUrl}/api/scripts/boss-script`, {
            headers: { Authorization: `Bearer ${aliceToken}` }
        });
        expect(aliceReadsBoss.status).toBe(404);

        const bossReadsAliceVer = await fetch(`${ctx.baseUrl}/api/scripts/alice-script/versions`, {
            headers: { Authorization: `Bearer ${adminToken}` }
        });
        expect(await bossReadsAliceVer.json()).toEqual([]);

        // resetting password revokes alice's active bearer session
        const resetRes = await fetch(`${ctx.baseUrl}/api/admin/users/${alice.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ password: "new-alice-pass-99" })
        });
        expect(resetRes.status).toBe(200);

        const revokedCheck = await fetch(`${ctx.baseUrl}/api/auth/me`, {
            headers: { Authorization: `Bearer ${aliceToken}` }
        });
        expect(revokedCheck.status).toBe(401);

        // disabling user blocks login immediately
        await fetch(`${ctx.baseUrl}/api/admin/users/${alice.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ disabled: true })
        });
        const disabledLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "alice", password: "new-alice-pass-99" })
        });
        expect(disabledLogin.status).toBe(403);
    });
});
