import { renderPortalHtml } from "./portal.mjs";

export const MAX_BODY_BYTES = 16 * 1024 * 1024;
const SESSION_COOKIE = "wayditor_session";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 100000;
const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
};

export function jsonResponse(status, data, extraHeaders = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json",
            ...CORS_HEADERS,
            ...extraHeaders
        }
    });
}

function bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesToBase64Url(bytes) {
    return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesToHex(bytes) {
    let hex = "";
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
    return hex;
}

function timingSafeEqualBytes(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

export async function sha256Hex(input) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return bytesToHex(new Uint8Array(buf));
}

export async function hashPassword(password) {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
        key,
        256
    );
    return {
        hash: bytesToBase64(new Uint8Array(bits)),
        salt: bytesToBase64(salt)
    };
}

export async function verifyPassword(password, expectedHashB64, saltB64) {
    if (!expectedHashB64 || !saltB64) return false;
    try {
        const salt = base64ToBytes(saltB64);
        const expected = base64ToBytes(expectedHashB64);
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
        const bits = await crypto.subtle.deriveBits(
            { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
            key,
            256
        );
        return timingSafeEqualBytes(new Uint8Array(bits), expected);
    } catch {
        return false;
    }
}

export async function createSessionToken() {
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    const token = `wayditor_${bytesToBase64Url(raw)}`;
    const tokenHash = await sha256Hex(token);
    return { token, tokenHash };
}

function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const part of header.split(";")) {
        const eq = part.indexOf("=");
        if (eq === -1) continue;
        const k = part.slice(0, eq).trim();
        const v = part.slice(eq + 1).trim();
        try {
            out[k] = decodeURIComponent(v);
        } catch {
            out[k] = v;
        }
    }
    return out;
}

function buildCookieHeader(token, isHttps, maxAge = SESSION_TTL_SECONDS) {
    const secure = isHttps ? "; Secure" : "";
    return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function publicUser(user) {
    return {
        id: user.id,
        username: user.username,
        displayName: user.displayName || user.username,
        role: user.role === "admin" ? "admin" : "user",
        disabled: Boolean(user.disabled),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
    };
}

function ownerSummary(user) {
    return {
        id: user.id,
        username: user.displayName || user.username,
        avatarUrl: null
    };
}

async function readJsonBody(request) {
    const lenHeader = request.headers.get("content-length");
    if (lenHeader && Number(lenHeader) > MAX_BODY_BYTES) {
        throw new HttpError(413, "payload too large");
    }
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_BODY_BYTES) {
        throw new HttpError(413, "payload too large");
    }
    if (buf.byteLength === 0) return {};
    try {
        return JSON.parse(new TextDecoder().decode(buf));
    } catch {
        throw new HttpError(400, "invalid json");
    }
}

export class HttpError extends Error {
    constructor(status, message, body = null) {
        super(message);
        this.status = status;
        this.body = body;
    }
}

export function nextMonotonicIso(prevIso) {
    const nowMs = Date.now();
    const prevMs = prevIso ? Date.parse(prevIso) : NaN;
    return new Date(Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs).toISOString();
}

export function scriptFieldsMatch(a, b) {
    return (
        a.title === b.title &&
        JSON.stringify(a.content) === JSON.stringify(b.content) &&
        JSON.stringify(a.titlePage ?? null) === JSON.stringify(b.titlePage ?? null) &&
        JSON.stringify(a.beatBoard ?? null) === JSON.stringify(b.beatBoard ?? null) &&
        (a.shelfId ?? null) === (b.shelfId ?? null) &&
        (a.category ?? null) === (b.category ?? null)
    );
}

function validateUsername(raw) {
    const trimmed = String(raw || "").trim();
    if (!USERNAME_RE.test(trimmed)) {
        throw new HttpError(400, "Username must be 2-32 chars (letters, numbers, ., _, -).");
    }
    return trimmed;
}

function validatePassword(raw) {
    const pw = String(raw || "");
    if (pw.length < 8) {
        throw new HttpError(400, "Password must be at least 8 characters.");
    }
    return pw;
}

async function resolveAuth(request, db) {
    const authHeader = request.headers.get("authorization") || "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    let token = bearerMatch ? bearerMatch[1].trim() : "";
    let viaCookie = false;
    if (!token) {
        const cookies = parseCookies(request.headers.get("cookie") || "");
        if (cookies[SESSION_COOKIE]) {
            token = cookies[SESSION_COOKIE];
            viaCookie = true;
        }
    }
    if (!token) return null;
    const tokenHash = await sha256Hex(token);
    const nowIso = new Date().toISOString();
    const record = await db.getSessionAndUser(tokenHash, nowIso);
    if (!record || !record.user || record.user.disabled) return null;
    return {
        tokenHash,
        viaCookie,
        session: record.session,
        user: record.user
    };
}

// enforce same-origin check when cookie auth mutates state
function assertCookieCsrf(request, url, auth) {
    if (!auth?.viaCookie) return;
    if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return;
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) {
        throw new HttpError(403, "cross-origin cookie write blocked");
    }
}

export function createServerHandler(db) {
    return async function handleRequest(request) {
        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        const url = new URL(request.url);
        const pathname = url.pathname.replace(/\/+$/, "") || "/";
        const isHttps = url.protocol === "https:";
        const noStore = { "Cache-Control": "no-store" };

        try {
            if ((request.method === "GET" || request.method === "HEAD") && pathname === "/") {
                return new Response(request.method === "HEAD" ? null : renderPortalHtml(), {
                    status: 200,
                    headers: {
                        "Content-Type": "text/html; charset=utf-8",
                        "Cache-Control": "no-store",
                        "X-Frame-Options": "DENY",
                        "Referrer-Policy": "same-origin"
                    }
                });
            }

            if ((request.method === "GET" || request.method === "HEAD") && pathname === "/api/health") {
                const userCount = await db.countUsers();
                return jsonResponse(
                    200,
                    {
                        ok: true,
                        setupRequired: userCount === 0,
                        authMode: "accounts"
                    },
                    noStore
                );
            }

            if (request.method === "POST" && pathname === "/api/auth/setup") {
                const existingCount = await db.countUsers();
                if (existingCount > 0) {
                    throw new HttpError(409, "Server already initialized. Sign in as an admin.");
                }
                const body = await readJsonBody(request);
                const username = validateUsername(body.username);
                const password = validatePassword(body.password);
                const displayName = String(body.displayName || "").trim() || username;
                const now = new Date().toISOString();
                const id = crypto.randomUUID();
                const { hash, salt } = await hashPassword(password);
                const user = await db.createUser({
                    id,
                    username,
                    displayName,
                    role: "admin",
                    passwordHash: hash,
                    passwordSalt: salt,
                    now
                });
                const adopted = await db.adoptLegacyData({
                    ownerId: user.id,
                    ownerJson: JSON.stringify(ownerSummary(user))
                });
                const { token, tokenHash } = await createSessionToken();
                const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
                await db.createSession({
                    id: crypto.randomUUID(),
                    tokenHash,
                    userId: user.id,
                    label: String(body.label || "Initial Admin").slice(0, 64),
                    expiresAt,
                    now
                });
                return jsonResponse(
                    201,
                    { token, user: publicUser(user), adopted },
                    { "Set-Cookie": buildCookieHeader(token, isHttps), ...noStore }
                );
            }

            if (request.method === "POST" && pathname === "/api/auth/login") {
                const body = await readJsonBody(request);
                const username = String(body.username || "").trim();
                const password = String(body.password || "");
                if (!username || !password) {
                    throw new HttpError(400, "Username and password are required.");
                }
                const user = await db.getUserByUsername(username);
                if (!user) {
                    throw new HttpError(401, "Invalid username or password.");
                }
                const ok = await verifyPassword(password, user.passwordHash, user.passwordSalt);
                if (!ok) {
                    throw new HttpError(401, "Invalid username or password.");
                }
                if (user.disabled) {
                    throw new HttpError(403, "Account is disabled by an administrator.");
                }
                const now = new Date().toISOString();
                const { token, tokenHash } = await createSessionToken();
                const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
                await db.createSession({
                    id: crypto.randomUUID(),
                    tokenHash,
                    userId: user.id,
                    label: String(body.label || "WAYDITOR Client").slice(0, 64),
                    expiresAt,
                    now
                });
                return jsonResponse(
                    200,
                    { token, user: publicUser(user) },
                    { "Set-Cookie": buildCookieHeader(token, isHttps), ...noStore }
                );
            }

            if (request.method === "POST" && pathname === "/api/auth/logout") {
                const auth = await resolveAuth(request, db);
                assertCookieCsrf(request, url, auth);
                if (auth) {
                    await db.deleteSessionByTokenHash(auth.tokenHash);
                }
                return jsonResponse(
                    200,
                    { ok: true },
                    { "Set-Cookie": buildCookieHeader("", isHttps, 0), ...noStore }
                );
            }

            // everything below requires an authenticated user session
            const auth = await resolveAuth(request, db);
            if (!auth) {
                return jsonResponse(401, { error: "unauthorized" }, noStore);
            }
            assertCookieCsrf(request, url, auth);
            const { user } = auth;

            if (request.method === "GET" && pathname === "/api/auth/me") {
                const stats = await db.getUserStats(user.id);
                return jsonResponse(200, { user: publicUser(user), stats }, noStore);
            }

            if (request.method === "POST" && pathname === "/api/auth/password") {
                const body = await readJsonBody(request);
                const cur = String(body.currentPassword || "");
                const nextPw = validatePassword(body.newPassword);
                const valid = await verifyPassword(cur, user.passwordHash, user.passwordSalt);
                if (!valid) {
                    throw new HttpError(401, "Current password is incorrect.");
                }
                const { hash, salt } = await hashPassword(nextPw);
                await db.updateUser(user.id, {
                    passwordHash: hash,
                    passwordSalt: salt,
                    updatedAt: new Date().toISOString()
                });
                await db.deleteAllUserSessions(user.id, auth.session.id);
                return jsonResponse(200, { ok: true }, noStore);
            }

            if (request.method === "GET" && pathname === "/api/auth/sessions") {
                const rows = await db.listUserSessions(user.id);
                return jsonResponse(
                    200,
                    {
                        sessions: rows.map((s) => ({
                            id: s.id,
                            label: s.label,
                            createdAt: s.createdAt,
                            expiresAt: s.expiresAt,
                            current: s.id === auth.session.id
                        }))
                    },
                    noStore
                );
            }

            const sessionDelMatch = pathname.match(/^\/api\/auth\/sessions\/([^/]+)$/);
            if (request.method === "DELETE" && sessionDelMatch) {
                const sid = decodeURIComponent(sessionDelMatch[1]);
                const removed = await db.deleteSessionById(sid, user.id);
                if (!removed) throw new HttpError(404, "Session not found.");
                const headers = sid === auth.session.id ? { "Set-Cookie": buildCookieHeader("", isHttps, 0), ...noStore } : noStore;
                return jsonResponse(200, { ok: true }, headers);
            }

            // admin user management routes
            if (pathname.startsWith("/api/admin/")) {
                if (user.role !== "admin") {
                    throw new HttpError(403, "Admin role required.");
                }

                if (request.method === "GET" && pathname === "/api/admin/users") {
                    const users = await db.listUsers();
                    return jsonResponse(200, { users }, noStore);
                }

                if (request.method === "POST" && pathname === "/api/admin/users") {
                    const body = await readJsonBody(request);
                    const username = validateUsername(body.username);
                    const password = validatePassword(body.password);
                    const displayName = String(body.displayName || "").trim() || username;
                    const role = body.role === "admin" ? "admin" : "user";
                    const existing = await db.getUserByUsername(username);
                    if (existing) {
                        throw new HttpError(409, "Username already exists.");
                    }
                    const now = new Date().toISOString();
                    const { hash, salt } = await hashPassword(password);
                    const created = await db.createUser({
                        id: crypto.randomUUID(),
                        username,
                        displayName,
                        role,
                        passwordHash: hash,
                        passwordSalt: salt,
                        now
                    });
                    return jsonResponse(201, { user: publicUser(created) }, noStore);
                }

                const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
                if (adminUserMatch) {
                    const targetId = decodeURIComponent(adminUserMatch[1]);
                    const target = await db.getUserById(targetId);
                    if (!target) throw new HttpError(404, "User not found.");

                    if (request.method === "PATCH") {
                        const body = await readJsonBody(request);
                        const patch = { updatedAt: new Date().toISOString() };
                        if (body.displayName !== undefined) {
                            patch.displayName = String(body.displayName || "").trim() || target.username;
                        }
                        if (body.role !== undefined) {
                            const nextRole = body.role === "admin" ? "admin" : "user";
                            if (target.id === user.id && nextRole !== "admin") {
                                throw new HttpError(400, "Cannot demote yourself while signed in.");
                            }
                            patch.role = nextRole;
                        }
                        if (body.disabled !== undefined) {
                            const nextDisabled = Boolean(body.disabled);
                            if (target.id === user.id && nextDisabled) {
                                throw new HttpError(400, "Cannot disable your own admin account.");
                            }
                            patch.disabled = nextDisabled;
                        }
                        if (body.password !== undefined && String(body.password) !== "") {
                            const { hash, salt } = await hashPassword(validatePassword(body.password));
                            patch.passwordHash = hash;
                            patch.passwordSalt = salt;
                        }
                        const updated = await db.updateUser(target.id, patch);
                        if (patch.disabled || patch.passwordHash) {
                            await db.deleteAllUserSessions(target.id);
                        }
                        return jsonResponse(200, { user: publicUser(updated) }, noStore);
                    }

                    if (request.method === "DELETE") {
                        if (target.id === user.id) {
                            throw new HttpError(400, "Cannot delete your own signed-in admin account.");
                        }
                        await db.deleteUser(target.id);
                        return jsonResponse(200, { ok: true }, noStore);
                    }
                }
            }

            // user-scoped shelves
            if (request.method === "GET" && pathname === "/api/shelves") {
                const shelves = await db.listShelves(user.id);
                return jsonResponse(200, shelves);
            }

            if (request.method === "POST" && pathname === "/api/shelves") {
                const body = await readJsonBody(request);
                const shelf = await db.upsertShelf(user.id, {
                    id: String(body.id || crypto.randomUUID()),
                    name: String(body.name || "Untitled Shelf").trim() || "Untitled Shelf",
                    createdAt: body.createdAt || new Date().toISOString()
                });
                return jsonResponse(201, shelf);
            }

            const shelfMatch = pathname.match(/^\/api\/shelves\/([^/]+)$/);
            if (shelfMatch) {
                const id = decodeURIComponent(shelfMatch[1]);
                if (request.method === "PATCH") {
                    const body = await readJsonBody(request);
                    const name = String(body.name || "").trim();
                    if (!name) throw new HttpError(400, "Shelf name cannot be empty.");
                    const updated = await db.renameShelf(user.id, id, name);
                    if (!updated) throw new HttpError(404, "Shelf not found.");
                    return jsonResponse(200, updated);
                }
                if (request.method === "DELETE") {
                    await db.deleteShelf(user.id, id);
                    return jsonResponse(200, { ok: true });
                }
            }

            // user-scoped scripts
            if (request.method === "GET" && pathname === "/api/scripts") {
                const full = url.searchParams.get("full") === "1";
                const scripts = await db.listScripts(user.id, full);
                return jsonResponse(200, scripts);
            }

            if (request.method === "POST" && pathname === "/api/scripts") {
                const body = await readJsonBody(request);
                const owner = ownerSummary(user);
                const result = await db.upsertScript(user.id, owner, body);
                return jsonResponse(result.created ? 201 : 200, result.script);
            }

            const scriptMatch = pathname.match(/^\/api\/scripts\/([^/]+)$/);
            if (scriptMatch) {
                const id = decodeURIComponent(scriptMatch[1]);
                if (request.method === "GET") {
                    const script = await db.getScript(user.id, id);
                    if (!script) throw new HttpError(404, "not found");
                    return jsonResponse(200, script);
                }
                if (request.method === "PATCH") {
                    const body = await readJsonBody(request);
                    const updated = await db.patchScript(user.id, id, body);
                    if (!updated) throw new HttpError(404, "not found");
                    return jsonResponse(200, updated);
                }
                if (request.method === "DELETE") {
                    await db.deleteScript(user.id, id);
                    return jsonResponse(200, { ok: true });
                }
            }

            const versionsMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/versions$/);
            if (versionsMatch) {
                const scriptId = decodeURIComponent(versionsMatch[1]);
                if (request.method === "GET") {
                    const versions = await db.listVersions(user.id, scriptId);
                    return jsonResponse(200, versions);
                }
                if (request.method === "POST") {
                    const body = await readJsonBody(request);
                    const created = await db.createVersion(user.id, ownerSummary(user), scriptId, body);
                    if (!created) throw new HttpError(404, "not found");
                    return jsonResponse(201, created);
                }
            }

            const restoreMatch = pathname.match(/^\/api\/scripts\/([^/]+)\/versions\/([^/]+)\/restore$/);
            if (request.method === "POST" && restoreMatch) {
                const scriptId = decodeURIComponent(restoreMatch[1]);
                const versionId = decodeURIComponent(restoreMatch[2]);
                const restored = await db.restoreVersion(user.id, scriptId, versionId);
                if (!restored) throw new HttpError(404, "not found");
                return jsonResponse(200, restored);
            }

            return jsonResponse(404, { error: "not found" });
        } catch (err) {
            if (err instanceof HttpError) {
                return jsonResponse(err.status, err.body ?? { error: err.message });
            }
            return jsonResponse(400, { error: err instanceof Error ? err.message : "bad request" });
        }
    };
}
