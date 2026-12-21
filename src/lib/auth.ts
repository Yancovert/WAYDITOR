export type WorkspaceMode = "local" | "server";
export type AccountRole = "admin" | "user";

export interface AuthUser {
    id: string;
    username: string;
    displayName: string;
    role: AccountRole;
}

export interface WayditorAuthState {
    mode: WorkspaceMode;
    localName: string;
    serverUrl: string;
    token: string;
    user: AuthUser | null;
}

export interface ServerHealthInfo {
    ok: boolean;
    setupRequired: boolean;
    authMode: string;
    message: string;
}

const AUTH_STORAGE_KEY = "wayditor_auth_v1";
const LEGACY_SYNC_KEY = "wayditor_sync_v1";

export const DEFAULT_LOCAL_NAME = "Writer";

export const DEFAULT_AUTH_STATE: WayditorAuthState = {
    mode: "local",
    localName: DEFAULT_LOCAL_NAME,
    serverUrl: "",
    token: "",
    user: null
};

const listeners = new Set<(state: WayditorAuthState) => void>();

export function normalizeServerUrl(raw: string): string {
    return raw.trim().replace(/\/+$/, "");
}

function readLegacyServerUrl(): string {
    if (typeof window === "undefined") return "";
    try {
        const raw = window.localStorage.getItem(LEGACY_SYNC_KEY);
        if (!raw) return "";
        const parsed = JSON.parse(raw) as { url?: unknown };
        return typeof parsed.url === "string" ? normalizeServerUrl(parsed.url) : "";
    } catch {
        return "";
    }
}

export function loadAuthState(): WayditorAuthState {
    if (typeof window === "undefined") return DEFAULT_AUTH_STATE;
    try {
        const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
        if (!raw) {
            const legacyUrl = readLegacyServerUrl();
            return legacyUrl ? { ...DEFAULT_AUTH_STATE, serverUrl: legacyUrl } : DEFAULT_AUTH_STATE;
        }
        const parsed = JSON.parse(raw) as Partial<WayditorAuthState>;
        const serverUrl = normalizeServerUrl(typeof parsed.serverUrl === "string" ? parsed.serverUrl : "");
        const token = typeof parsed.token === "string" ? parsed.token.trim() : "";
        const localName =
            typeof parsed.localName === "string" && parsed.localName.trim() ? parsed.localName.trim() : DEFAULT_LOCAL_NAME;
        const user =
            parsed.user && typeof parsed.user.id === "string" && typeof parsed.user.username === "string"
                ? {
                      id: parsed.user.id,
                      username: parsed.user.username,
                      displayName: parsed.user.displayName || parsed.user.username,
                      role: (parsed.user.role === "admin" ? "admin" : "user") as AccountRole
                  }
                : null;
        const mode: WorkspaceMode = parsed.mode === "server" && serverUrl && token && user ? "server" : "local";
        return { mode, localName, serverUrl, token, user };
    } catch {
        return DEFAULT_AUTH_STATE;
    }
}

export function saveAuthState(next: WayditorAuthState): WayditorAuthState {
    const serverUrl = normalizeServerUrl(next.serverUrl);
    const token = next.token.trim();
    const localName = next.localName.trim() || DEFAULT_LOCAL_NAME;
    const user = next.user
        ? {
              id: next.user.id,
              username: next.user.username,
              displayName: next.user.displayName || next.user.username,
              role: (next.user.role === "admin" ? "admin" : "user") as AccountRole
          }
        : null;
    const mode: WorkspaceMode = next.mode === "server" && serverUrl && token && user ? "server" : "local";
    const clean: WayditorAuthState = { mode, localName, serverUrl, token, user };

    if (typeof window !== "undefined") {
        try {
            window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(clean));
            // keep legacy sync key clean without leaked secrets
            window.localStorage.removeItem(LEGACY_SYNC_KEY);
        } catch {}
    }

    for (const listener of listeners) {
        listener(clean);
    }
    return clean;
}

export function subscribeAuthState(listener: (state: WayditorAuthState) => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function isServerAuthenticated(state: WayditorAuthState = loadAuthState()): boolean {
    return state.mode === "server" && Boolean(state.serverUrl && state.token && state.user);
}

export function authHeaders(token: string): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
}

export async function probeServerHealth(rawUrl: string): Promise<ServerHealthInfo> {
    const base = normalizeServerUrl(rawUrl);
    if (!base) {
        return { ok: false, setupRequired: false, authMode: "", message: "Enter a server URL first." };
    }
    try {
        const res = await fetch(`${base}/api/health`, { method: "GET" });
        const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            setupRequired?: boolean;
            authMode?: string;
            error?: string;
        };
        if (!res.ok) {
            return {
                ok: false,
                setupRequired: false,
                authMode: "",
                message: data.error || `Server returned HTTP ${res.status}.`
            };
        }
        if (!data.ok) {
            return { ok: false, setupRequired: false, authMode: "", message: "Unexpected server health response." };
        }
        const setupRequired = Boolean(data.setupRequired);
        return {
            ok: true,
            setupRequired,
            authMode: String(data.authMode || "accounts"),
            message: setupRequired
                ? "Server online - no admin exists yet. Claim your admin account below."
                : "Server online and ready for account sign-in."
        };
    } catch (err) {
        return {
            ok: false,
            setupRequired: false,
            authMode: "",
            message: err instanceof Error ? err.message : "Could not reach server."
        };
    }
}

export async function setupServerAdmin(input: {
    serverUrl: string;
    username: string;
    displayName?: string;
    password: string;
    label?: string;
}): Promise<WayditorAuthState> {
    const base = normalizeServerUrl(input.serverUrl);
    if (!base) throw new Error("Enter a server URL.");
    const res = await fetch(`${base}/api/auth/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            username: input.username.trim(),
            displayName: (input.displayName || "").trim(),
            password: input.password,
            label: input.label || "WAYDITOR App"
        })
    });
    const data = (await res.json().catch(() => ({}))) as { token?: string; user?: AuthUser; error?: string };
    if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || `Setup failed (HTTP ${res.status}).`);
    }
    const prev = loadAuthState();
    return saveAuthState({
        ...prev,
        mode: "server",
        serverUrl: base,
        token: data.token,
        user: data.user
    });
}

export async function loginToServer(input: {
    serverUrl: string;
    username: string;
    password: string;
    label?: string;
}): Promise<WayditorAuthState> {
    const base = normalizeServerUrl(input.serverUrl);
    if (!base) throw new Error("Enter a server URL.");
    const res = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            username: input.username.trim(),
            password: input.password,
            label: input.label || "WAYDITOR App"
        })
    });
    const data = (await res.json().catch(() => ({}))) as { token?: string; user?: AuthUser; error?: string };
    if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || `Sign in failed (HTTP ${res.status}).`);
    }
    const prev = loadAuthState();
    return saveAuthState({
        ...prev,
        mode: "server",
        serverUrl: base,
        token: data.token,
        user: data.user
    });
}

export async function refreshServerSession(
    state: WayditorAuthState = loadAuthState()
): Promise<{ status: "ok"; state: WayditorAuthState } | { status: "unauthorized" } | { status: "offline" }> {
    if (!state.serverUrl || !state.token) return { status: "unauthorized" };
    try {
        const res = await fetch(`${state.serverUrl}/api/auth/me`, {
            method: "GET",
            headers: authHeaders(state.token)
        });
        if (res.status === 401 || res.status === 403) {
            return { status: "unauthorized" };
        }
        if (!res.ok) return { status: "offline" };
        const data = (await res.json().catch(() => ({}))) as { user?: AuthUser };
        if (!data.user) return { status: "offline" };
        const updated = saveAuthState({
            ...state,
            mode: "server",
            user: data.user
        });
        return { status: "ok", state: updated };
    } catch {
        return { status: "offline" };
    }
}

export async function logoutFromServer(keepLocalMode = true): Promise<WayditorAuthState> {
    const cur = loadAuthState();
    if (cur.serverUrl && cur.token) {
        await fetch(`${cur.serverUrl}/api/auth/logout`, {
            method: "POST",
            headers: authHeaders(cur.token)
        }).catch(() => {});
    }
    return saveAuthState({
        ...cur,
        mode: keepLocalMode ? "local" : cur.mode,
        token: "",
        user: null
    });
}

export function setLocalWriterName(name: string): WayditorAuthState {
    const cur = loadAuthState();
    return saveAuthState({
        ...cur,
        localName: name.trim() || DEFAULT_LOCAL_NAME
    });
}
