import { createServerHandler, HttpError, nextMonotonicIso, scriptFieldsMatch } from "./shared.mjs";

let schemaInitPromise = null;

async function ensureSchema(d1) {
    if (schemaInitPromise) return schemaInitPromise;
    schemaInitPromise = (async () => {
        await d1.batch([
            d1.prepare(`CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                display_name TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL DEFAULT 'user',
                password_hash TEXT NOT NULL,
                password_salt TEXT NOT NULL,
                disabled INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`),
            d1.prepare(`CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                token_hash TEXT NOT NULL UNIQUE,
                user_id TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT 'Client',
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            )`),
            d1.prepare(`CREATE TABLE IF NOT EXISTS shelves (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL
            )`),
            d1.prepare(`CREATE TABLE IF NOT EXISTS scripts (
                id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL,
                owner_json TEXT NOT NULL,
                title TEXT NOT NULL,
                content_json TEXT NOT NULL,
                title_page_json TEXT,
                beat_board_json TEXT,
                shelf_id TEXT,
                category TEXT,
                scope TEXT NOT NULL DEFAULT 'server',
                word_count INTEGER NOT NULL DEFAULT 0,
                scene_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`),
            d1.prepare(`CREATE TABLE IF NOT EXISTS versions (
                id TEXT PRIMARY KEY,
                screenplay_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                user_json TEXT NOT NULL,
                name TEXT NOT NULL,
                content_json TEXT NOT NULL,
                word_count INTEGER NOT NULL DEFAULT 0,
                scene_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )`),
            d1.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"),
            d1.prepare("CREATE INDEX IF NOT EXISTS idx_scripts_owner ON scripts(owner_id)"),
            d1.prepare("CREATE INDEX IF NOT EXISTS idx_shelves_user ON shelves(user_id)"),
            d1.prepare("CREATE INDEX IF NOT EXISTS idx_versions_script ON versions(screenplay_id, created_at DESC)")
        ]);
    })().catch((err) => {
        schemaInitPromise = null;
        throw err;
    });
    return schemaInitPromise;
}

function parseJsonOr(raw, fallback) {
    if (!raw || typeof raw !== "string") return fallback;
    try {
        return JSON.parse(raw);
    } catch {
        return fallback;
    }
}

function rowToUser(r) {
    if (!r) return null;
    return {
        id: r.id,
        username: r.username,
        displayName: r.display_name || r.username,
        role: r.role === "admin" ? "admin" : "user",
        passwordHash: r.password_hash,
        passwordSalt: r.password_salt,
        disabled: Boolean(r.disabled),
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
}

function rowToSummary(r) {
    return {
        id: r.id,
        ownerId: r.owner_id,
        owner: parseJsonOr(r.owner_json, { id: r.owner_id, username: "Writer", avatarUrl: null }),
        title: r.title,
        shelfId: r.shelf_id ?? null,
        category: r.category ?? null,
        scope: "server",
        wordCount: r.word_count || 0,
        sceneCount: r.scene_count || 0,
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
}

function rowToScript(r) {
    return {
        ...rowToSummary(r),
        content: parseJsonOr(r.content_json, { type: "doc", content: [{ type: "sceneHeading", content: [] }] }),
        titlePage: parseJsonOr(r.title_page_json, null),
        beatBoard: parseJsonOr(r.beat_board_json, null)
    };
}

function rowToVersion(r) {
    return {
        id: r.id,
        screenplayId: r.screenplay_id,
        userId: r.user_id,
        user: parseJsonOr(r.user_json, { id: r.user_id, username: "Writer", avatarUrl: null }),
        name: r.name,
        content: parseJsonOr(r.content_json, { type: "doc", content: [] }),
        wordCount: r.word_count || 0,
        sceneCount: r.scene_count || 0,
        createdAt: r.created_at
    };
}

function createD1Adapter(d1) {
    return {
        async countUsers() {
            const row = await d1.prepare("SELECT COUNT(*) AS n FROM users").first();
            return Number(row?.n ?? 0);
        },

        async getUserByUsername(username) {
            const row = await d1.prepare("SELECT * FROM users WHERE LOWER(username) = LOWER(?)").bind(username).first();
            return rowToUser(row);
        },

        async getUserById(id) {
            const row = await d1.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
            return rowToUser(row);
        },

        async listUsers() {
            const { results } = await d1.prepare(
                `SELECT u.id, u.username, u.display_name, u.role, u.disabled, u.created_at, u.updated_at,
                    (SELECT COUNT(*) FROM scripts s WHERE s.owner_id = u.id) AS script_count,
                    (SELECT COUNT(*) FROM shelves sh WHERE sh.user_id = u.id) AS shelf_count
                FROM users u ORDER BY u.created_at ASC`
            ).all();
            return (results || []).map((r) => ({
                id: r.id,
                username: r.username,
                displayName: r.display_name || r.username,
                role: r.role === "admin" ? "admin" : "user",
                disabled: Boolean(r.disabled),
                scriptCount: Number(r.script_count ?? 0),
                shelfCount: Number(r.shelf_count ?? 0),
                createdAt: r.created_at,
                updatedAt: r.updated_at
            }));
        },

        async createUser({ id, username, displayName, role, passwordHash, passwordSalt, now }) {
            await d1.prepare(
                `INSERT INTO users (id, username, display_name, role, password_hash, password_salt, disabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
            )
                .bind(id, username, displayName, role, passwordHash, passwordSalt, now, now)
                .run();
            return this.getUserById(id);
        },

        async adoptLegacyData({ ownerId, ownerJson }) {
            const legacyScripts = await d1.prepare("SELECT COUNT(*) AS n FROM scripts WHERE owner_id = 'sync-user'").first();
            const legacyShelves = await d1.prepare("SELECT COUNT(*) AS n FROM shelves WHERE user_id = 'sync-user'").first();
            const legacyVersions = await d1.prepare("SELECT COUNT(*) AS n FROM versions WHERE user_id = 'sync-user'").first();
            await d1.batch([
                d1.prepare("UPDATE scripts SET owner_id = ?, owner_json = ?, scope = 'server' WHERE owner_id = 'sync-user'").bind(ownerId, ownerJson),
                d1.prepare("UPDATE shelves SET user_id = ? WHERE user_id = 'sync-user'").bind(ownerId),
                d1.prepare("UPDATE versions SET user_id = ?, user_json = ? WHERE user_id = 'sync-user'").bind(ownerId, ownerJson)
            ]);
            return {
                scripts: Number(legacyScripts?.n ?? 0),
                shelves: Number(legacyShelves?.n ?? 0),
                versions: Number(legacyVersions?.n ?? 0)
            };
        },

        async updateUser(id, patch) {
            const sets = [];
            const binds = [];
            if (patch.displayName !== undefined) { sets.push("display_name = ?"); binds.push(patch.displayName); }
            if (patch.role !== undefined) { sets.push("role = ?"); binds.push(patch.role); }
            if (patch.disabled !== undefined) { sets.push("disabled = ?"); binds.push(patch.disabled ? 1 : 0); }
            if (patch.passwordHash !== undefined) { sets.push("password_hash = ?"); binds.push(patch.passwordHash); }
            if (patch.passwordSalt !== undefined) { sets.push("password_salt = ?"); binds.push(patch.passwordSalt); }
            if (patch.updatedAt !== undefined) { sets.push("updated_at = ?"); binds.push(patch.updatedAt); }
            if (sets.length > 0) {
                binds.push(id);
                await d1.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...binds).run();
            }
            return this.getUserById(id);
        },

        async deleteUser(id) {
            await d1.batch([
                d1.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
                d1.prepare("DELETE FROM versions WHERE screenplay_id IN (SELECT id FROM scripts WHERE owner_id = ?) OR user_id = ?").bind(id, id),
                d1.prepare("DELETE FROM scripts WHERE owner_id = ?").bind(id),
                d1.prepare("DELETE FROM shelves WHERE user_id = ?").bind(id),
                d1.prepare("DELETE FROM users WHERE id = ?").bind(id)
            ]);
        },

        async createSession({ id, tokenHash, userId, label, expiresAt, now }) {
            await d1.prepare(
                "INSERT INTO sessions (id, token_hash, user_id, label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)"
            )
                .bind(id, tokenHash, userId, label, expiresAt, now)
                .run();
        },

        async getSessionAndUser(tokenHash, nowIso) {
            const row = await d1.prepare(
                `SELECT s.id AS sid, s.label AS slabel, s.expires_at AS sexpires, s.created_at AS screated, u.*
                FROM sessions s JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ?`
            )
                .bind(tokenHash)
                .first();
            if (!row) return null;
            if (row.sexpires && row.sexpires < nowIso) {
                await d1.prepare("DELETE FROM sessions WHERE id = ?").bind(row.sid).run().catch(() => {});
                return null;
            }
            return {
                session: {
                    id: row.sid,
                    label: row.slabel,
                    expiresAt: row.sexpires,
                    createdAt: row.screated
                },
                user: rowToUser(row)
            };
        },

        async listUserSessions(userId) {
            const { results } = await d1.prepare(
                "SELECT id, label, created_at AS createdAt, expires_at AS expiresAt FROM sessions WHERE user_id = ? ORDER BY created_at DESC"
            )
                .bind(userId)
                .all();
            return results || [];
        },

        async deleteSessionByTokenHash(tokenHash) {
            await d1.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
        },

        async deleteSessionById(id, userId) {
            const res = await d1.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").bind(id, userId).run();
            return Number(res.meta?.changes ?? 0) > 0;
        },

        async deleteAllUserSessions(userId, exceptSessionId) {
            if (exceptSessionId) {
                await d1.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").bind(userId, exceptSessionId).run();
            } else {
                await d1.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
            }
        },

        async getUserStats(userId) {
            const [sc, sh, vs, ss] = await d1.batch([
                d1.prepare("SELECT COUNT(*) AS n FROM scripts WHERE owner_id = ?").bind(userId),
                d1.prepare("SELECT COUNT(*) AS n FROM shelves WHERE user_id = ?").bind(userId),
                d1.prepare("SELECT COUNT(*) AS n FROM versions WHERE screenplay_id IN (SELECT id FROM scripts WHERE owner_id = ?)").bind(userId),
                d1.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").bind(userId)
            ]);
            return {
                scripts: Number(sc.results?.[0]?.n ?? 0),
                shelves: Number(sh.results?.[0]?.n ?? 0),
                versions: Number(vs.results?.[0]?.n ?? 0),
                sessions: Number(ss.results?.[0]?.n ?? 0)
            };
        },

        async listShelves(userId) {
            const { results } = await d1.prepare(
                "SELECT id, user_id AS userId, name, created_at AS createdAt FROM shelves WHERE user_id = ? ORDER BY created_at ASC"
            )
                .bind(userId)
                .all();
            return results || [];
        },

        async upsertShelf(userId, { id, name, createdAt }) {
            const existing = await d1.prepare("SELECT user_id FROM shelves WHERE id = ?").bind(id).first();
            if (existing && existing.user_id !== userId) {
                throw new HttpError(403, "shelf not owned by account");
            }
            if (existing) {
                await d1.prepare("UPDATE shelves SET name = ? WHERE id = ? AND user_id = ?").bind(name, id, userId).run();
            } else {
                await d1.prepare("INSERT INTO shelves (id, user_id, name, created_at) VALUES (?, ?, ?, ?)").bind(id, userId, name, createdAt).run();
            }
            return { id, userId, name, createdAt };
        },

        async renameShelf(userId, id, name) {
            const res = await d1.prepare("UPDATE shelves SET name = ? WHERE id = ? AND user_id = ?").bind(name, id, userId).run();
            if (!res.meta?.changes) return null;
            return d1.prepare("SELECT id, user_id AS userId, name, created_at AS createdAt FROM shelves WHERE id = ?").bind(id).first();
        },

        async deleteShelf(userId, id) {
            await d1.batch([
                d1.prepare("DELETE FROM shelves WHERE id = ? AND user_id = ?").bind(id, userId),
                d1.prepare("UPDATE scripts SET shelf_id = NULL WHERE shelf_id = ? AND owner_id = ?").bind(id, userId)
            ]);
        },

        async listScripts(userId, full) {
            const { results } = await d1.prepare("SELECT * FROM scripts WHERE owner_id = ? ORDER BY updated_at DESC").bind(userId).all();
            const rows = results || [];
            return full ? rows.map(rowToScript) : rows.map(rowToSummary);
        },

        async getScript(userId, id) {
            const row = await d1.prepare("SELECT * FROM scripts WHERE id = ? AND owner_id = ?").bind(id, userId).first();
            return row ? rowToScript(row) : null;
        },

        async upsertScript(userId, owner, body) {
            const now = new Date().toISOString();
            const id = String(body.id || crypto.randomUUID());
            const existingRow = await d1.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
            if (existingRow && existingRow.owner_id !== userId) {
                throw new HttpError(403, "script not owned by account");
            }
            const existing = existingRow ? rowToScript(existingRow) : null;
            const title = String(body.title || existing?.title || "Untitled Screenplay").trim() || "Untitled Screenplay";
            const content = body.content ?? existing?.content ?? { type: "doc", content: [{ type: "sceneHeading", content: [] }] };
            const titlePage = body.titlePage !== undefined ? body.titlePage : existing?.titlePage ?? null;
            const beatBoard = body.beatBoard !== undefined ? body.beatBoard : existing?.beatBoard ?? null;
            const beatBoardJson = beatBoard === null ? null : JSON.stringify(beatBoard);
            const shelfId = body.shelfId !== undefined ? body.shelfId : existing?.shelfId ?? null;
            const category = body.category !== undefined ? body.category : existing?.category ?? null;
            const wordCount = body.wordCount !== undefined ? Number(body.wordCount || 0) : existing?.wordCount || 0;
            const sceneCount = body.sceneCount !== undefined ? Number(body.sceneCount || 0) : existing?.sceneCount || 0;
            const nextFields = { title, content, titlePage, beatBoard, shelfId, category };

            if (existing) {
                const same = scriptFieldsMatch(existing, nextFields);
                if (body.expectedUpdatedAt && existing.updatedAt !== body.expectedUpdatedAt) {
                    if (same) return { created: false, script: existing };
                    throw new HttpError(409, "conflict", { error: "conflict", serverScript: existing });
                }
                if (same) {
                    return { created: false, script: existing };
                }
                // keep updatedAt strictly monotonic on server clock so skewed clients cannot clobber newer writes
                const updatedAt = nextMonotonicIso(existing.updatedAt);
                await d1.prepare(
                    `UPDATE scripts SET
                        owner_json = ?, title = ?, content_json = ?, title_page_json = ?,
                        beat_board_json = ?, shelf_id = ?, category = ?, scope = 'server',
                        word_count = ?, scene_count = ?, updated_at = ?
                    WHERE id = ? AND owner_id = ?`
                )
                    .bind(
                        JSON.stringify(owner),
                        title,
                        JSON.stringify(content),
                        titlePage === null ? null : JSON.stringify(titlePage),
                        beatBoardJson,
                        shelfId,
                        category,
                        wordCount,
                        sceneCount,
                        updatedAt,
                        id,
                        userId
                    )
                    .run();
            } else {
                const createdAt = body.createdAt || now;
                await d1.prepare(
                    `INSERT INTO scripts (
                        id, owner_id, owner_json, title, content_json, title_page_json,
                        beat_board_json, shelf_id, category, scope, word_count, scene_count,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'server', ?, ?, ?, ?)`
                )
                    .bind(
                        id,
                        userId,
                        JSON.stringify(owner),
                        title,
                        JSON.stringify(content),
                        titlePage === null ? null : JSON.stringify(titlePage),
                        beatBoardJson,
                        shelfId,
                        category,
                        wordCount,
                        sceneCount,
                        createdAt,
                        now
                    )
                    .run();
            }
            const saved = await d1.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
            return { created: !existing, script: rowToScript(saved) };
        },

        async patchScript(userId, id, body) {
            const prevRow = await d1.prepare("SELECT * FROM scripts WHERE id = ? AND owner_id = ?").bind(id, userId).first();
            if (!prevRow) return null;
            const prev = rowToScript(prevRow);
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
            const updatedAt = nextMonotonicIso(prev.updatedAt);

            await d1.prepare(
                `UPDATE scripts SET
                    title = ?, content_json = ?, title_page_json = ?, beat_board_json = ?,
                    shelf_id = ?, category = ?, scope = 'server', word_count = ?, scene_count = ?, updated_at = ?
                WHERE id = ? AND owner_id = ?`
            )
                .bind(
                    title,
                    JSON.stringify(content),
                    titlePage === null ? null : JSON.stringify(titlePage),
                    beatBoard === null ? null : JSON.stringify(beatBoard),
                    shelfId,
                    category,
                    wordCount,
                    sceneCount,
                    updatedAt,
                    id,
                    userId
                )
                .run();
            const updated = await d1.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
            return rowToScript(updated);
        },

        async deleteScript(userId, id) {
            const owns = await d1.prepare("SELECT id FROM scripts WHERE id = ? AND owner_id = ?").bind(id, userId).first();
            if (!owns) return;
            await d1.batch([
                d1.prepare("DELETE FROM versions WHERE screenplay_id = ?").bind(id),
                d1.prepare("DELETE FROM scripts WHERE id = ? AND owner_id = ?").bind(id, userId)
            ]);
        },

        async listVersions(userId, scriptId) {
            const owns = await d1.prepare("SELECT id FROM scripts WHERE id = ? AND owner_id = ?").bind(scriptId, userId).first();
            if (!owns) return [];
            const { results } = await d1.prepare(
                "SELECT * FROM versions WHERE screenplay_id = ? ORDER BY created_at DESC"
            )
                .bind(scriptId)
                .all();
            return (results || []).map(rowToVersion);
        },

        async createVersion(userId, owner, scriptId, body) {
            const owns = await d1.prepare("SELECT id FROM scripts WHERE id = ? AND owner_id = ?").bind(scriptId, userId).first();
            if (!owns) return null;
            const id = String(body.id || crypto.randomUUID());
            const name = String(body.name || `Snapshot ${new Date().toISOString()}`).trim();
            const content = body.content ?? { type: "doc", content: [] };
            const wordCount = Number(body.wordCount || 0);
            const sceneCount = Number(body.sceneCount || 0);
            const createdAt = body.createdAt || new Date().toISOString();
            await d1.prepare(
                `INSERT INTO versions (
                    id, screenplay_id, user_id, user_json, name, content_json, word_count, scene_count, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
                .bind(id, scriptId, userId, JSON.stringify(owner), name, JSON.stringify(content), wordCount, sceneCount, createdAt)
                .run();
            return { id, screenplayId: scriptId, userId, user: owner, name, content, wordCount, sceneCount, createdAt };
        },

        async restoreVersion(userId, scriptId, versionId) {
            const owns = await d1.prepare("SELECT id FROM scripts WHERE id = ? AND owner_id = ?").bind(scriptId, userId).first();
            if (!owns) return null;
            const ver = await d1.prepare("SELECT * FROM versions WHERE id = ? AND screenplay_id = ?").bind(versionId, scriptId).first();
            if (!ver) return null;
            const updatedAt = new Date().toISOString();
            await d1.prepare(
                "UPDATE scripts SET content_json = ?, word_count = ?, scene_count = ?, updated_at = ? WHERE id = ? AND owner_id = ?"
            )
                .bind(ver.content_json, ver.word_count, ver.scene_count, updatedAt, scriptId, userId)
                .run();
            const updated = await d1.prepare("SELECT * FROM scripts WHERE id = ?").bind(scriptId).first();
            return rowToScript(updated);
        }
    };
}

export default {
    async fetch(request, env) {
        await ensureSchema(env.DB);
        const handler = createServerHandler(createD1Adapter(env.DB));
        return handler(request);
    }
};
