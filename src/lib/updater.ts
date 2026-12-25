export interface UpdateInfo {
    version: string;
    currentVersion: string;
    notes: string;
    kind: "desktop" | "android";
    url?: string;
}

export interface DownloadProgress {
    downloaded: number;
    total?: number;
}

const GITHUB_LATEST_URL = "https://api.github.com/repos/Yancovert/WAYDITOR/releases/latest";
export const CURRENT_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.0.0";
export const CHECK_UPDATES_EVENT = "wayditor:check-updates";

let pendingDesktopUpdate: import("@tauri-apps/plugin-updater").Update | null = null;

function parseSemver(raw: string): [number, number, number] | null {
    const clean = raw.trim().replace(/^v/i, "").split("-")[0]?.split("+")[0];
    if (!clean) return null;
    const parts = clean.split(".").map((p) => Number.parseInt(p, 10));
    if (parts.length < 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    return [parts[0]!, parts[1]!, parts[2]!];
}

export function isNewerVersion(remote: string, current: string): boolean {
    const r = parseSemver(remote);
    const c = parseSemver(current);
    if (!r || !c) return false;
    for (let i = 0; i < 3; i++) {
        if (r[i]! > c[i]!) return true;
        if (r[i]! < c[i]!) return false;
    }
    return false;
}

export function detectUpdaterPlatform(): "desktop" | "android" | "web" {
    if (typeof window === "undefined") return "web";
    const isTauri = "__TAURI_INTERNALS__" in window;
    if (!isTauri) return "web";
    if (/Android/i.test(navigator.userAgent)) return "android";
    return "desktop";
}

export function pickApkAssetUrl(
    assets: ReadonlyArray<{ name?: string; browser_download_url?: string }> | undefined
): string | undefined {
    if (!Array.isArray(assets)) return undefined;
    const apk = assets.find((a) => typeof a.name === "string" && a.name.toLowerCase().endsWith(".apk") && typeof a.browser_download_url === "string");
    return apk?.browser_download_url;
}

export async function checkForUpdates(): Promise<UpdateInfo | null> {
    const platform = detectUpdaterPlatform();
    if (platform === "web") return null;

    if (platform === "desktop") {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check();
        if (!update) {
            pendingDesktopUpdate = null;
            return null;
        }
        pendingDesktopUpdate = update;
        return {
            version: update.version,
            currentVersion: update.currentVersion || CURRENT_VERSION,
            notes: update.body || "",
            kind: "desktop"
        };
    }

    const res = await fetch(GITHUB_LATEST_URL, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store"
    });
    if (!res.ok) {
        throw new Error(`Update check failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as {
        tag_name?: string;
        body?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const tag = String(data.tag_name || "");
    if (!isNewerVersion(tag, CURRENT_VERSION)) return null;
    const apkUrl = pickApkAssetUrl(data.assets) || data.html_url;
    return {
        version: tag.replace(/^v/i, ""),
        currentVersion: CURRENT_VERSION,
        notes: data.body || "",
        kind: "android",
        ...(apkUrl ? { url: apkUrl } : {})
    };
}

export async function installDesktopUpdate(onProgress?: (progress: DownloadProgress) => void): Promise<void> {
    if (!pendingDesktopUpdate) {
        throw new Error("No update ready to install.");
    }
    let downloaded = 0;
    let total: number | undefined;
    await pendingDesktopUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
            total = event.data.contentLength;
            onProgress?.({ downloaded: 0, ...(total !== undefined ? { total } : {}) });
        } else if (event.event === "Progress") {
            downloaded += event.data.chunkLength;
            onProgress?.({ downloaded, ...(total !== undefined ? { total } : {}) });
        } else if (event.event === "Finished") {
            onProgress?.({ downloaded, ...(total !== undefined ? { total } : {}) });
        }
    });
    pendingDesktopUpdate = null;
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
}

export function triggerUpdateCheck(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CHECK_UPDATES_EVENT));
    }
}
