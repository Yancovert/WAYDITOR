export interface SyncConfig {
    url: string;
    token: string;
    enabled: boolean;
}

const SYNC_KEY = "wayditor_sync_v1";

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
    url: "",
    token: "",
    enabled: false
};

export function normalizeServerUrl(raw: string): string {
    return raw.trim().replace(/\/+$/, "");
}

export function loadSyncConfig(): SyncConfig {
    if (typeof window === "undefined") return DEFAULT_SYNC_CONFIG;
    try {
        const raw = window.localStorage.getItem(SYNC_KEY);
        if (!raw) return DEFAULT_SYNC_CONFIG;
        const parsed = JSON.parse(raw) as Partial<SyncConfig>;
        const url = normalizeServerUrl(typeof parsed.url === "string" ? parsed.url : "");
        const token = typeof parsed.token === "string" ? parsed.token.trim() : "";
        return {
            url,
            token,
            enabled: Boolean(parsed.enabled && url)
        };
    } catch {
        return DEFAULT_SYNC_CONFIG;
    }
}

export function saveSyncConfig(config: SyncConfig): SyncConfig {
    const clean: SyncConfig = {
        url: normalizeServerUrl(config.url),
        token: config.token.trim(),
        enabled: Boolean(config.enabled && normalizeServerUrl(config.url))
    };
    if (typeof window !== "undefined") {
        try {
            window.localStorage.setItem(SYNC_KEY, JSON.stringify(clean));
        } catch {}
    }
    return clean;
}

export function syncHeaders(config: SyncConfig): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (config.token) headers.Authorization = `Bearer ${config.token}`;
    return headers;
}

export async function testSyncServer(config: SyncConfig): Promise<{ ok: boolean; message: string }> {
    const base = normalizeServerUrl(config.url);
    if (!base) return { ok: false, message: "Enter a server URL first." };
    try {
        const res = await fetch(`${base}/api/health`, {
            method: "GET",
            headers: syncHeaders(config)
        });
        if (res.status === 401 || res.status === 403) {
            return { ok: false, message: "Auth rejected (check token)." };
        }
        if (!res.ok) {
            return { ok: false, message: `Server returned HTTP ${res.status}.` };
        }
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; scripts?: number };
        if (!data.ok) return { ok: false, message: "Unexpected health payload." };
        return { ok: true, message: `Connected (${data.scripts ?? 0} synced scripts).` };
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : "Could not reach server." };
    }
}
