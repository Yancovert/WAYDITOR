const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
};

const MAX_BODY_BYTES = 16 * 1024 * 1024;

function json(status, data) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json",
            ...CORS_HEADERS
        }
    });
}

function parseJsonOr(raw, fallback) {
    if (!raw || typeof raw !== "string") return fallback;
    try {
        return JSON.parse(raw);
    } catch {
        return fallback;
    }
}

async function readJson(request) {
    const lenHeader = request.headers.get("content-length");
    if (lenHeader && Number(lenHeader) > MAX_BODY_BYTES) {
        throw new Error("payload too large");
    }
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_BODY_BYTES) {
        throw new Error("payload too large");
    }
    if (buf.byteLength === 0) return {};
    try {
        return JSON.parse(new TextDecoder().decode(buf));
    } catch {
        throw new Error("invalid json");
    }
}

async function safeEqual(a, b) {
    const enc = new TextEncoder();
    const [ha, hb] = await Promise.all([
        crypto.subtle.digest("SHA-256", enc.encode(a)),
        crypto.subtle.digest("SHA-256", enc.encode(b))
    ]);
    const va = new Uint8Array(ha);
    const vb = new Uint8Array(hb);
    let diff = 0;
    for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
    return diff === 0;
}

async function isAuthed(request, env) {
    const expected = String(env.WAYDITOR_TOKEN || "").trim();
    // fail closed on hosted worker if secret is missing
    if (!expected) return false;
    const header = request.headers.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return false;
    return safeEqual(match[1].trim(), expected);
}

function rowToSummary(r) {
    return {
        id: r.id,
        ownerId: r.owner_id,
        owner: parseJsonOr(r.owner_json, { id: "sync-user", username: "Writer", avatarUrl: null }),
        title: r.title,
        shelfId: r.shelf_id ?? null,
        category: r.category ?? null,
        scope: "studio",
        wordCount: r.word_count || 0,
        sceneCount: r.scene_count || 0,
        userRole: "owner",
        createdAt: r.created_at,
        updatedAt: r.updated_at
    };
}

function rowToScript(r) {
    return {
        ...rowToSummary(r),
        content: parseJsonOr(r.content_json, { type: "doc", content: [{ type: "sceneHeading", content: [] }] }),
        titlePage: parseJsonOr(r.title_page_json, null),
        beatBoard: parseJsonOr(r.beat_board_json, null),
        collaborators: []
    };
}

function rowToVersion(r) {
    return {
        id: r.id,
        screenplayId: r.screenplay_id,
        userId: r.user_id,
        user: parseJsonOr(r.user_json, { id: "sync-user", username: "Writer", avatarUrl: null }),
        name: r.name,
        content: parseJsonOr(r.content_json, { type: "doc", content: [] }),
        wordCount: r.word_count || 0,
        sceneCount: r.scene_count || 0,
        createdAt: r.created_at
    };
}

export default {
    async fetch(request, env) {
        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        if (!(await isAuthed(request, env))) {
            return json(401, { error: "unauthorized" });
        }

        const url = new URL(request.url);
        const pathname = url.pathname.replace(/\/+$/, "") || "/";

        try {
            if (request.method === "GET" && pathname === "/api/health") {
                const [sc, sh] = await env.DB.batch([
                    env.DB.prepare("SELECT COUNT(*) AS n FROM scripts"),
                    env.DB.prepare("SELECT COUNT(*) AS n FROM shelves")
                ]);
                return json(200, {
                    ok: true,
                    scripts: sc.results?.[0]?.n ?? 0,
                    shelves: sh.results?.[0]?.n ?? 0
                });
            }

            if (request.method === "GET" && pathname === "/api/shelves") {
                const { results } = await env.DB.prepare(
                    "SELECT id, user_id AS userId, name, created_at AS createdAt FROM shelves ORDER BY created_at ASC"
                ).all();
                return json(200, results || []);
            }

            if (request.method === "POST" && pathname === "/api/shelves") {
                const body = await readJson(request);
                const id = String(body.id || crypto.randomUUID());
                const name = String(body.name || "Untitled Shelf").trim();
                const createdAt = body.createdAt || new Date().toISOString();
                await env.DB.prepare(
                    "INSERT INTO shelves (id, user_id, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name"
                )
                    .bind(id, "sync-user", name, createdAt)
                    .run();
                return json(201, { id, userId: "sync-user", name, createdAt });
            }

            const shelfDel = pathname.match(/^\/api\/shelves\/([^/]+)$/);
            if (request.method === "DELETE" && shelfDel) {
                const id = decodeURIComponent(shelfDel[1]);
                await env.DB.batch([
                    env.DB.prepare("DELETE FROM shelves WHERE id = ?").bind(id),
                    env.DB.prepare("UPDATE scripts SET shelf_id = NULL WHERE shelf_id = ?").bind(id)
                ]);
                return json(200, { ok: true });
            }

            if (request.method === "GET" && pathname === "/api/scripts") {
                const full = url.searchParams.get("full") === "1";
                const { results } = await env.DB.prepare("SELECT * FROM scripts ORDER BY updated_at DESC").all();
                const rows = results || [];
                return json(200, full ? rows.map(rowToScript) : rows.map(rowToSummary));
            }

            if (request.method === "POST" && pathname === "/api/scripts") {
                const body = await readJson(request);
                const now = new Date().toISOString();
                const id = String(body.id || crypto.randomUUID());
                const existing = await env.DB.prepare("SELECT id, beat_board_json FROM scripts WHERE id = ?").bind(id).first();
                const owner = body.owner || { id: "sync-user", username: "Writer", avatarUrl: null };
                const title = String(body.title || "Untitled Screenplay").trim();
                const content = body.content ?? { type: "doc", content: [{ type: "sceneHeading", content: [] }] };
                const titlePage = body.titlePage ?? null;
                const beatBoardJson =
                    body.beatBoard !== undefined
                        ? body.beatBoard === null
                            ? null
                            : JSON.stringify(body.beatBoard)
                        : existing?.beat_board_json ?? null;
                const shelfId = body.shelfId ?? null;
                const category = body.category ?? null;
                const wordCount = Number(body.wordCount || 0);
                const sceneCount = Number(body.sceneCount || 0);
                const createdAt = body.createdAt || now;
                const updatedAt = body.updatedAt || now;

                await env.DB.prepare(
                    `INSERT INTO scripts (
                        id, owner_id, owner_json, title, content_json, title_page_json,
                        beat_board_json, shelf_id, category, scope, word_count, scene_count,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'studio', ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        owner_json = excluded.owner_json,
                        title = excluded.title,
                        content_json = excluded.content_json,
                        title_page_json = excluded.title_page_json,
                        beat_board_json = excluded.beat_board_json,
                        shelf_id = excluded.shelf_id,
                        category = excluded.category,
                        scope = 'studio',
                        word_count = excluded.word_count,
                        scene_count = excluded.scene_count,
                        updated_at = excluded.updated_at`
                )
                    .bind(
                        id,
                        "sync-user",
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
                        updatedAt
                    )
                    .run();

                const saved = await env.DB.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
                return json(existing ? 200 : 201, rowToScript(saved));
            }

            const scriptMatch = pathname.match(/^\/api\/scripts\/([^/]+)$/);
            if (scriptMatch) {
                const id = decodeURIComponent(scriptMatch[1]);

                if (request.method === "GET") {
                    const row = await env.DB.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
                    if (!row) return json(404, { error: "not found" });
                    return json(200, rowToScript(row));
                }

                if (request.method === "PATCH") {
                    const prev = await env.DB.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
                    if (!prev) return json(404, { error: "not found" });
                    const body = await readJson(request);
                    const title = body.title !== undefined ? String(body.title).trim() || prev.title : prev.title;
                    const contentJson = body.content !== undefined ? JSON.stringify(body.content) : prev.content_json;
                    const titlePageJson =
                        body.titlePage !== undefined
                            ? body.titlePage === null
                                ? null
                                : JSON.stringify(body.titlePage)
                            : prev.title_page_json;
                    const beatBoardJson =
                        body.beatBoard !== undefined
                            ? body.beatBoard === null
                                ? null
                                : JSON.stringify(body.beatBoard)
                            : prev.beat_board_json;
                    const shelfId = body.shelfId !== undefined ? body.shelfId : prev.shelf_id;
                    const category = body.category !== undefined ? body.category : prev.category;
                    const wordCount = body.wordCount !== undefined ? Number(body.wordCount) : prev.word_count;
                    const sceneCount = body.sceneCount !== undefined ? Number(body.sceneCount) : prev.scene_count;
                    const updatedAt = body.updatedAt || new Date().toISOString();

                    await env.DB.prepare(
                        `UPDATE scripts SET
                            title = ?, content_json = ?, title_page_json = ?, beat_board_json = ?,
                            shelf_id = ?, category = ?, scope = 'studio', word_count = ?, scene_count = ?, updated_at = ?
                        WHERE id = ?`
                    )
                        .bind(title, contentJson, titlePageJson, beatBoardJson, shelfId, category, wordCount, sceneCount, updatedAt, id)
                        .run();

                    const updated = await env.DB.prepare("SELECT * FROM scripts WHERE id = ?").bind(id).first();
                    return json(200, rowToScript(updated));
                }

                if (request.method === "DELETE") {
                    await env.DB.batch([
                        env.DB.prepare("DELETE FROM versions WHERE screenplay_id = ?").bind(id),
                        env.DB.prepare("DELETE FROM scripts WHERE id = ?").bind(id)
                    ]);
                    return json(200, { ok: true });
                }
            }

            const versionsMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/versions$/);
            if (versionsMatch) {
                const scriptId = decodeURIComponent(versionsMatch[1]);
                if (request.method === "GET") {
                    const { results } = await env.DB.prepare(
                        "SELECT * FROM versions WHERE screenplay_id = ? ORDER BY created_at DESC"
                    )
                        .bind(scriptId)
                        .all();
                    return json(200, (results || []).map(rowToVersion));
                }
                if (request.method === "POST") {
                    const body = await readJson(request);
                    const id = String(body.id || crypto.randomUUID());
                    const user = { id: "sync-user", username: "Writer", avatarUrl: null };
                    const name = String(body.name || `Snapshot ${new Date().toISOString()}`).trim();
                    const content = body.content ?? { type: "doc", content: [] };
                    const wordCount = Number(body.wordCount || 0);
                    const sceneCount = Number(body.sceneCount || 0);
                    const createdAt = new Date().toISOString();
                    await env.DB.prepare(
                        `INSERT INTO versions (
                            id, screenplay_id, user_id, user_json, name, content_json, word_count, scene_count, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
                    )
                        .bind(id, scriptId, "sync-user", JSON.stringify(user), name, JSON.stringify(content), wordCount, sceneCount, createdAt)
                        .run();
                    return json(201, { id, screenplayId: scriptId, userId: "sync-user", user, name, content, wordCount, sceneCount, createdAt });
                }
            }

            const restoreMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/versions\/([^/]+)\/restore$/);
            if (request.method === "POST" && restoreMatch) {
                const scriptId = decodeURIComponent(restoreMatch[1]);
                const versionId = decodeURIComponent(restoreMatch[2]);
                const ver = await env.DB.prepare("SELECT * FROM versions WHERE id = ? AND screenplay_id = ?")
                    .bind(versionId, scriptId)
                    .first();
                const prev = await env.DB.prepare("SELECT id FROM scripts WHERE id = ?").bind(scriptId).first();
                if (!ver || !prev) return json(404, { error: "not found" });
                const updatedAt = new Date().toISOString();
                await env.DB.prepare(
                    "UPDATE scripts SET content_json = ?, word_count = ?, scene_count = ?, updated_at = ? WHERE id = ?"
                )
                    .bind(ver.content_json, ver.word_count, ver.scene_count, updatedAt, scriptId)
                    .run();
                const updated = await env.DB.prepare("SELECT * FROM scripts WHERE id = ?").bind(scriptId).first();
                return json(200, rowToScript(updated));
            }

            return json(404, { error: "not found" });
        } catch (err) {
            return json(400, { error: err instanceof Error ? err.message : "bad request" });
        }
    }
};
