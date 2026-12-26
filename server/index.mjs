import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createServerHandler, HttpError, MAX_BODY_BYTES, nextMonotonicIso, scriptFieldsMatch } from "./shared.mjs";

const PORT = Number(process.env.PORT || process.env.WAYDITOR_PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.resolve(process.env.WAYDITOR_DATA_DIR || "./data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

function emptyStore() {
    return { users: [], sessions: [], scripts: [], versions: {}, shelves: [] };
}

function loadStore(storePath = STORE_PATH) {
    const dir = path.dirname(storePath);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(storePath)) return emptyStore();
    try {
        const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
        return {
            users: Array.isArray(parsed.users) ? parsed.users : [],
            sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
            scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
            versions: parsed.versions && typeof parsed.versions === "object" ? parsed.versions : {},
            shelves: Array.isArray(parsed.shelves) ? parsed.shelves : []
        };
    } catch {
        return emptyStore();
    }
}

function saveStore(store, storePath = STORE_PATH) {
    const dir = path.dirname(storePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${storePath}.tmp`;
    const bak = `${storePath}.bak`;
    fs.writeFileSync(tmp, JSON.stringify(store));
    if (fs.existsSync(storePath)) fs.copyFileSync(storePath, bak);
    fs.renameSync(tmp, storePath);
}

function toSummary(s) {
    return {
        id: s.id,
        ownerId: s.ownerId,
        owner: s.owner || { id: s.ownerId, username: "Writer", avatarUrl: null },
        title: s.title,
        shelfId: s.shelfId ?? null,
        category: s.category ?? null,
        scope: "server",
        wordCount: s.wordCount || 0,
        sceneCount: s.sceneCount || 0,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
    };
}

export function createJsonAdapter(storePath = STORE_PATH) {
    const read = () => loadStore(storePath);
    const write = (st) => saveStore(st, storePath);

    return {
        async countUsers() {
            return read().users.length;
        },

        async getUserByUsername(username) {
            const lower = username.toLowerCase();
            return read().users.find((u) => u.username.toLowerCase() === lower) || null;
        },

        async getUserById(id) {
            return read().users.find((u) => u.id === id) || null;
        },

        async listUsers() {
            const st = read();
            return st.users.map((u) => ({
                id: u.id,
                username: u.username,
                displayName: u.displayName || u.username,
                role: u.role === "admin" ? "admin" : "user",
                disabled: Boolean(u.disabled),
                scriptCount: st.scripts.filter((s) => s.ownerId === u.id).length,
                shelfCount: st.shelves.filter((sh) => sh.userId === u.id).length,
                createdAt: u.createdAt,
                updatedAt: u.updatedAt
            }));
        },

        async createUser({ id, username, displayName, role, passwordHash, passwordSalt, now }) {
            const st = read();
            const lower = username.toLowerCase();
            if (st.users.some((u) => u.username.toLowerCase() === lower)) {
                throw new HttpError(409, "Username already exists.");
            }
            const user = { id, username, displayName, role, passwordHash, passwordSalt, disabled: false, createdAt: now, updatedAt: now };
            st.users.push(user);
            write(st);
            return user;
        },

        async adoptLegacyData({ ownerId, ownerJson }) {
            const owner = JSON.parse(ownerJson);
            const st = read();
            let scripts = 0;
            let shelves = 0;
            let versions = 0;
            st.scripts = st.scripts.map((s) => {
                if (!s.ownerId || s.ownerId === "sync-user") {
                    scripts++;
                    return { ...s, ownerId, owner, scope: "server" };
                }
                return s;
            });
            st.shelves = st.shelves.map((sh) => {
                if (!sh.userId || sh.userId === "sync-user") {
                    shelves++;
                    return { ...sh, userId: ownerId };
                }
                return sh;
            });
            for (const sid of Object.keys(st.versions)) {
                st.versions[sid] = (st.versions[sid] || []).map((v) => {
                    if (!v.userId || v.userId === "sync-user") {
                        versions++;
                        return { ...v, userId: ownerId, user: owner };
                    }
                    return v;
                });
            }
            write(st);
            return { scripts, shelves, versions };
        },

        async updateUser(id, patch) {
            const st = read();
            const idx = st.users.findIndex((u) => u.id === id);
            if (idx === -1) return null;
            st.users[idx] = { ...st.users[idx], ...patch };
            write(st);
            return st.users[idx];
        },

        async deleteUser(id) {
            const st = read();
            const ownedIds = new Set(st.scripts.filter((s) => s.ownerId === id).map((s) => s.id));
            st.users = st.users.filter((u) => u.id !== id);
            st.sessions = st.sessions.filter((s) => s.userId !== id);
            st.scripts = st.scripts.filter((s) => s.ownerId !== id);
            st.shelves = st.shelves.filter((sh) => sh.userId !== id);
            for (const sid of ownedIds) delete st.versions[sid];
            write(st);
        },

        async createSession({ id, tokenHash, userId, label, expiresAt, now }) {
            const st = read();
            st.sessions.push({ id, tokenHash, userId, label, expiresAt, createdAt: now });
            write(st);
        },

        async getSessionAndUser(tokenHash, nowIso) {
            const st = read();
            const s = st.sessions.find((item) => item.tokenHash === tokenHash);
            if (!s) return null;
            if (s.expiresAt && s.expiresAt < nowIso) {
                st.sessions = st.sessions.filter((item) => item.id !== s.id);
                write(st);
                return null;
            }
            const u = st.users.find((item) => item.id === s.userId);
            if (!u) return null;
            return { session: s, user: u };
        },

        async listUserSessions(userId) {
            return read()
                .sessions.filter((s) => s.userId === userId)
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        },

        async deleteSessionByTokenHash(tokenHash) {
            const st = read();
            st.sessions = st.sessions.filter((s) => s.tokenHash !== tokenHash);
            write(st);
        },

        async deleteSessionById(id, userId) {
            const st = read();
            const prevLen = st.sessions.length;
            st.sessions = st.sessions.filter((s) => !(s.id === id && s.userId === userId));
            write(st);
            return st.sessions.length < prevLen;
        },

        async deleteAllUserSessions(userId, exceptSessionId) {
            const st = read();
            st.sessions = st.sessions.filter((s) => s.userId !== userId || (exceptSessionId && s.id === exceptSessionId));
            write(st);
        },

        async getUserStats(userId) {
            const st = read();
            const ownedIds = new Set(st.scripts.filter((s) => s.ownerId === userId).map((s) => s.id));
            let versions = 0;
            for (const sid of ownedIds) versions += (st.versions[sid] || []).length;
            return {
                scripts: ownedIds.size,
                shelves: st.shelves.filter((sh) => sh.userId === userId).length,
                versions,
                sessions: st.sessions.filter((s) => s.userId === userId).length
            };
        },

        async listShelves(userId) {
            return read().shelves.filter((sh) => sh.userId === userId);
        },

        async upsertShelf(userId, { id, name, createdAt }) {
            const st = read();
            const idx = st.shelves.findIndex((sh) => sh.id === id);
            if (idx >= 0) {
                if (st.shelves[idx].userId !== userId) throw new HttpError(403, "shelf not owned by account");
                st.shelves[idx] = { ...st.shelves[idx], name };
                write(st);
                return st.shelves[idx];
            }
            const shelf = { id, userId, name, createdAt };
            st.shelves.push(shelf);
            write(st);
            return shelf;
        },

        async renameShelf(userId, id, name) {
            const st = read();
            const idx = st.shelves.findIndex((sh) => sh.id === id && sh.userId === userId);
            if (idx === -1) return null;
            st.shelves[idx] = { ...st.shelves[idx], name };
            write(st);
            return st.shelves[idx];
        },

        async deleteShelf(userId, id) {
            const st = read();
            st.shelves = st.shelves.filter((sh) => !(sh.id === id && sh.userId === userId));
            st.scripts = st.scripts.map((s) => (s.ownerId === userId && s.shelfId === id ? { ...s, shelfId: null } : s));
            write(st);
        },

        async listScripts(userId, full) {
            const list = read()
                .scripts.filter((s) => s.ownerId === userId)
                .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
            return full ? list : list.map(toSummary);
        },

        async getScript(userId, id) {
            return read().scripts.find((s) => s.id === id && s.ownerId === userId) || null;
        },

        async upsertScript(userId, owner, body) {
            const st = read();
            const now = new Date().toISOString();
            const id = String(body.id || crypto.randomUUID());
            const existingIdx = st.scripts.findIndex((s) => s.id === id);
            if (existingIdx >= 0 && st.scripts[existingIdx].ownerId !== userId) {
                throw new HttpError(403, "script not owned by account");
            }
            const prev = existingIdx >= 0 ? st.scripts[existingIdx] : null;
            const title = String(body.title || prev?.title || "Untitled Screenplay").trim() || "Untitled Screenplay";
            const content = body.content ?? prev?.content ?? { type: "doc", content: [{ type: "sceneHeading", content: [] }] };
            const titlePage = body.titlePage !== undefined ? body.titlePage : prev?.titlePage ?? null;
            const beatBoard = body.beatBoard !== undefined ? body.beatBoard : prev?.beatBoard ?? null;
            const shelfId = body.shelfId !== undefined ? body.shelfId : prev?.shelfId ?? null;
            const category = body.category !== undefined ? body.category : prev?.category ?? null;
            const wordCount = body.wordCount !== undefined ? Number(body.wordCount) : prev?.wordCount || 0;
            const sceneCount = body.sceneCount !== undefined ? Number(body.sceneCount) : prev?.sceneCount || 0;

            if (prev) {
                const same = scriptFieldsMatch(prev, { title, content, titlePage, beatBoard, shelfId, category });
                if (body.expectedUpdatedAt && prev.updatedAt !== body.expectedUpdatedAt) {
                    if (same) return { created: false, script: prev };
                    throw new HttpError(409, "conflict", { error: "conflict", serverScript: prev });
                }
                if (same) return { created: false, script: prev };
            }

            const script = {
                id,
                ownerId: userId,
                owner,
                title,
                content,
                titlePage,
                beatBoard,
                shelfId,
                category,
                scope: "server",
                wordCount,
                sceneCount,
                createdAt: prev?.createdAt || body.createdAt || now,
                // keep updatedAt strictly monotonic on server clock so skewed clients cannot clobber newer writes
                updatedAt: prev ? nextMonotonicIso(prev.updatedAt) : now
            };
            if (existingIdx >= 0) {
                st.scripts[existingIdx] = script;
            } else {
                st.scripts.push(script);
                st.versions[id] = st.versions[id] || [];
            }
            write(st);
            return { created: existingIdx === -1, script };
        },

        async patchScript(userId, id, body) {
            const st = read();
            const idx = st.scripts.findIndex((s) => s.id === id && s.ownerId === userId);
            if (idx === -1) return null;
            const prev = st.scripts[idx];
            const title = body.title !== undefined ? String(body.title).trim() || prev.title : prev.title;
            const content = body.content !== undefined ? body.content : prev.content;
            const titlePage = body.titlePage !== undefined ? body.titlePage : prev.titlePage;
            const beatBoard = body.beatBoard !== undefined ? body.beatBoard : prev.beatBoard ?? null;
            const shelfId = body.shelfId !== undefined ? body.shelfId : prev.shelfId;
            const category = body.category !== undefined ? body.category : prev.category;
            const wordCount = body.wordCount !== undefined ? Number(body.wordCount) : prev.wordCount;
            const sceneCount = body.sceneCount !== undefined ? Number(body.sceneCount) : prev.sceneCount;
            const same = scriptFieldsMatch(prev, { title, content, titlePage, beatBoard, shelfId, category });
            if (body.expectedUpdatedAt && prev.updatedAt !== body.expectedUpdatedAt) {
                if (same) return prev;
                throw new HttpError(409, "conflict", { error: "conflict", serverScript: prev });
            }
            if (same) return prev;
            const updated = {
                ...prev,
                title,
                content,
                titlePage,
                beatBoard,
                shelfId,
                category,
                scope: "server",
                wordCount,
                sceneCount,
                updatedAt: nextMonotonicIso(prev.updatedAt)
            };
            st.scripts[idx] = updated;
            write(st);
            return updated;
        },

        async deleteScript(userId, id) {
            const st = read();
            if (!st.scripts.some((s) => s.id === id && s.ownerId === userId)) return;
            st.scripts = st.scripts.filter((s) => !(s.id === id && s.ownerId === userId));
            delete st.versions[id];
            write(st);
        },

        async listVersions(userId, scriptId) {
            const st = read();
            if (!st.scripts.some((s) => s.id === scriptId && s.ownerId === userId)) return [];
            return st.versions[scriptId] || [];
        },

        async createVersion(userId, owner, scriptId, body) {
            const st = read();
            if (!st.scripts.some((s) => s.id === scriptId && s.ownerId === userId)) return null;
            const version = {
                id: String(body.id || crypto.randomUUID()),
                screenplayId: scriptId,
                userId,
                user: owner,
                name: String(body.name || `Snapshot ${new Date().toISOString()}`).trim(),
                content: body.content ?? { type: "doc", content: [] },
                wordCount: Number(body.wordCount || 0),
                sceneCount: Number(body.sceneCount || 0),
                createdAt: body.createdAt || new Date().toISOString()
            };
            st.versions[scriptId] = st.versions[scriptId] || [];
            st.versions[scriptId].unshift(version);
            write(st);
            return version;
        },

        async restoreVersion(userId, scriptId, versionId) {
            const st = read();
            const idx = st.scripts.findIndex((s) => s.id === scriptId && s.ownerId === userId);
            if (idx === -1) return null;
            const ver = (st.versions[scriptId] || []).find((v) => v.id === versionId);
            if (!ver) return null;
            st.scripts[idx] = {
                ...st.scripts[idx],
                content: ver.content,
                wordCount: ver.wordCount,
                sceneCount: ver.sceneCount,
                updatedAt: new Date().toISOString()
            };
            write(st);
            return st.scripts[idx];
        }
    };
}

function readRawBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on("data", (c) => {
            size += c.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error("payload too large"));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on("end", () => resolve(chunks.length ? Buffer.concat(chunks) : undefined));
        req.on("error", reject);
    });
}

export function createNodeServer(storePath = STORE_PATH) {
    const handle = createServerHandler(createJsonAdapter(storePath));
    return http.createServer(async (req, res) => {
        try {
            const proto = req.headers["x-forwarded-proto"] || "http";
            const url = new URL(req.url || "/", `${proto}://${req.headers.host || "localhost"}`);
            const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
            const body = hasBody ? await readRawBody(req) : undefined;
            const webReq = new Request(url, {
                method: req.method,
                headers: req.headers,
                body
            });
            const webRes = await handle(webReq);
            const hdrObj = {};
            const setCookies = typeof webRes.headers.getSetCookie === "function" ? webRes.headers.getSetCookie() : [];
            for (const [k, v] of webRes.headers.entries()) {
                if (k.toLowerCase() !== "set-cookie") hdrObj[k] = v;
            }
            if (setCookies.length > 0) hdrObj["set-cookie"] = setCookies;
            res.writeHead(webRes.status, hdrObj);
            const buf = Buffer.from(await webRes.arrayBuffer());
            res.end(buf);
        } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : "server error" }));
        }
    });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
    const server = createNodeServer();
    server.listen(PORT, HOST, () => {
        process.stdout.write(`wayditor-server listening on http://${HOST}:${PORT}\n`);
    });
}
