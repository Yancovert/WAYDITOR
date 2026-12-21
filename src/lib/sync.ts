import {
    authHeaders,
    isServerAuthenticated,
    loadAuthState,
    normalizeServerUrl,
    probeServerHealth,
    type WayditorAuthState
} from "@/lib/auth";

export interface SyncConfig {
    url: string;
    token: string;
    enabled: boolean;
}

export { normalizeServerUrl };

export function loadSyncConfig(): SyncConfig {
    const auth = loadAuthState();
    return {
        url: auth.serverUrl,
        token: auth.token,
        enabled: isServerAuthenticated(auth)
    };
}

export function syncHeaders(config?: Pick<SyncConfig, "token">): Record<string, string> {
    const tok = config?.token ?? loadAuthState().token;
    return authHeaders(tok);
}

export function syncStatusSummary(auth: WayditorAuthState = loadAuthState()): string {
    if (!isServerAuthenticated(auth)) {
        return "Local only (this device)";
    }
    return `Server (${auth.user?.username || "account"}) @ ${auth.serverUrl}`;
}

export async function testSyncServer(rawUrl: string): Promise<{ ok: boolean; setupRequired: boolean; message: string }> {
    const res = await probeServerHealth(rawUrl);
    return { ok: res.ok, setupRequired: res.setupRequired, message: res.message };
}
