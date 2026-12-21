import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT || process.env.WAYDITOR_PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const TOKEN = (process.env.WAYDITOR_TOKEN || "").trim();
const DATA_DIR = path.resolve(process.env.WAYDITOR_DATA_DIR || "./data");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const MAX_BODY_BYTES = 16 * 1024 * 1024;

function ensureDir() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadStore() {
    ensureDir();
    if (!fs.existsSync(STORE_PATH)) {
        return { scripts: [], versions: {}, shelves: [] };
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
        return {
            scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
            versions: parsed.versions && typeof parsed.versions === "object" ? parsed.versions : {},
            shelves: Array.isArray(parsed.shelves) ? parsed.shelves : []
        };
    } catch {
        return { scripts: [], versions: {}, shelves: [] };
    }
}

function saveStore(store) {
    ensureDir();
    const tmp = `${STORE_PATH}.tmp`;
    const bak = `${STORE_PATH}.bak`;
    fs.writeFileSync(tmp, JSON.stringify(store));
    if (fs.existsSync(STORE_PATH)) fs.copyFileSync(STORE_PATH, bak);
    fs.renameSync(tmp, STORE_PATH);
}

function sendJson(res, status, data) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
    });
    res.end(body);
}

function readJson(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on("data", (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error("payload too large"));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => {
            if (chunks.length === 0) return resolve({});
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch {
                reject(new Error("invalid json"));
            }
        });
        req.on("error", reject);
    });
}

function isAuthed(req) {
    if (!TOKEN) return true;
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return false;
    const got = Buffer.from(match[1].trim());
    const expected = Buffer.from(TOKEN);
    if (got.length !== expected.length) return false;
    return crypto.timingSafeEqual(got, expected);
}

function toSummary(s) {
    return {
        id: s.id,
        ownerId: s.ownerId || "sync-user",
        owner: s.owner || { id: "sync-user", username: "Writer", avatarUrl: null },
        title: s.title,
        shelfId: s.shelfId ?? null,
        category: s.category ?? null,
        scope: "studio",
        wordCount: s.wordCount || 0,
        sceneCount: s.sceneCount || 0,
        userRole: "owner",
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
    };
}

const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
        res.writeHead(204, {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
        });
        res.end();
        return;
    }

    if (!isAuthed(req)) {
        sendJson(res, 401, { error: "unauthorized" });
        return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const store = loadStore();

    try {
        if (req.method === "GET" && pathname === "/api/health") {
            sendJson(res, 200, { ok: true, scripts: store.scripts.length, shelves: store.shelves.length });
            return;
        }

        if (req.method === "GET" && pathname === "/api/shelves") {
            sendJson(res, 200, store.shelves);
            return;
        }

        if (req.method === "POST" && pathname === "/api/shelves") {
            const body = await readJson(req);
            const shelf = {
                id: body.id || crypto.randomUUID(),
                userId: "sync-user",
                name: String(body.name || "Untitled Shelf").trim(),
                createdAt: new Date().toISOString()
            };
            store.shelves.push(shelf);
            saveStore(store);
            sendJson(res, 201, shelf);
            return;
        }

        const shelfDeleteMatch = pathname.match(/^\/api\/shelves\/([^/]+)$/);
        if (req.method === "DELETE" && shelfDeleteMatch) {
            const id = decodeURIComponent(shelfDeleteMatch[1]);
            store.shelves = store.shelves.filter((sh) => sh.id !== id);
            store.scripts = store.scripts.map((s) => (s.shelfId === id ? { ...s, shelfId: null } : s));
            saveStore(store);
            sendJson(res, 200, { ok: true });
            return;
        }

        if (req.method === "GET" && pathname === "/api/scripts") {
            const full = url.searchParams.get("full") === "1";
            const sorted = [...store.scripts].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
            sendJson(res, 200, full ? sorted : sorted.map(toSummary));
            return;
        }

        if (req.method === "POST" && pathname === "/api/scripts") {
            const body = await readJson(req);
            const now = new Date().toISOString();
            const existingIdx = body.id ? store.scripts.findIndex((s) => s.id === body.id) : -1;
            const script = {
                id: body.id || crypto.randomUUID(),
                ownerId: "sync-user",
                owner: body.owner || { id: "sync-user", username: "Writer", avatarUrl: null },
                title: String(body.title || "Untitled Screenplay").trim(),
                content: body.content ?? { type: "doc", content: [{ type: "sceneHeading", content: [] }] },
                titlePage: body.titlePage ?? null,
                beatBoard: body.beatBoard !== undefined ? body.beatBoard : existingIdx >= 0 ? store.scripts[existingIdx].beatBoard ?? null : null,
                shelfId: body.shelfId ?? null,
                category: body.category ?? null,
                scope: "studio",
                wordCount: body.wordCount || 0,
                sceneCount: body.sceneCount || 0,
                userRole: "owner",
                collaborators: [],
                createdAt: body.createdAt || now,
                updatedAt: body.updatedAt || now
            };
            if (existingIdx >= 0) {
                store.scripts[existingIdx] = script;
            } else {
                store.scripts.push(script);
                store.versions[script.id] = store.versions[script.id] || [];
            }
            saveStore(store);
            sendJson(res, existingIdx >= 0 ? 200 : 201, script);
            return;
        }

        const scriptMatch = pathname.match(/^\/api\/scripts\/([^/]+)$/);
        if (scriptMatch) {
            const id = decodeURIComponent(scriptMatch[1]);
            const idx = store.scripts.findIndex((s) => s.id === id);

            if (req.method === "GET") {
                if (idx === -1) return sendJson(res, 404, { error: "not found" });
                return sendJson(res, 200, store.scripts[idx]);
            }

            if (req.method === "PATCH") {
                if (idx === -1) return sendJson(res, 404, { error: "not found" });
                const body = await readJson(req);
                const prev = store.scripts[idx];
                const updated = {
                    ...prev,
                    title: body.title !== undefined ? String(body.title).trim() || prev.title : prev.title,
                    content: body.content !== undefined ? body.content : prev.content,
                    titlePage: body.titlePage !== undefined ? body.titlePage : prev.titlePage,
                    beatBoard: body.beatBoard !== undefined ? body.beatBoard : prev.beatBoard ?? null,
                    shelfId: body.shelfId !== undefined ? body.shelfId : prev.shelfId,
                    category: body.category !== undefined ? body.category : prev.category,
                    scope: "studio",
                    wordCount: body.wordCount !== undefined ? body.wordCount : prev.wordCount,
                    sceneCount: body.sceneCount !== undefined ? body.sceneCount : prev.sceneCount,
                    updatedAt: body.updatedAt || new Date().toISOString()
                };
                store.scripts[idx] = updated;
                saveStore(store);
                return sendJson(res, 200, updated);
            }

            if (req.method === "DELETE") {
                store.scripts = store.scripts.filter((s) => s.id !== id);
                store.versions = Object.fromEntries(Object.entries(store.versions).filter(([k]) => k !== id));
                saveStore(store);
                return sendJson(res, 200, { ok: true });
            }
        }

        const versionsMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/versions$/);
        if (versionsMatch) {
            const scriptId = decodeURIComponent(versionsMatch[1]);
            if (req.method === "GET") {
                return sendJson(res, 200, store.versions[scriptId] || []);
            }
            if (req.method === "POST") {
                const body = await readJson(req);
                const version = {
                    id: body.id || crypto.randomUUID(),
                    screenplayId: scriptId,
                    userId: "sync-user",
                    user: { id: "sync-user", username: "Writer", avatarUrl: null },
                    name: String(body.name || `Snapshot ${new Date().toISOString()}`).trim(),
                    content: body.content ?? { type: "doc", content: [] },
                    wordCount: body.wordCount || 0,
                    sceneCount: body.sceneCount || 0,
                    createdAt: new Date().toISOString()
                };
                const list = store.versions[scriptId] || [];
                list.unshift(version);
                store.versions[scriptId] = list;
                saveStore(store);
                return sendJson(res, 201, version);
            }
        }

        const restoreMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/versions\/([^/]+)\/restore$/);
        if (req.method === "POST" && restoreMatch) {
            const scriptId = decodeURIComponent(restoreMatch[1]);
            const versionId = decodeURIComponent(restoreMatch[2]);
            const version = (store.versions[scriptId] || []).find((v) => v.id === versionId);
            const idx = store.scripts.findIndex((s) => s.id === scriptId);
            if (!version || idx === -1) return sendJson(res, 404, { error: "not found" });
            store.scripts[idx] = {
                ...store.scripts[idx],
                content: version.content,
                wordCount: version.wordCount,
                sceneCount: version.sceneCount,
                updatedAt: new Date().toISOString()
            };
            saveStore(store);
            return sendJson(res, 200, store.scripts[idx]);
        }

        sendJson(res, 404, { error: "not found" });
    } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : "bad request" });
    }
});

server.listen(PORT, HOST, () => {
    process.stdout.write(`wayditor-server listening on http://${HOST}:${PORT}\n`);
});
