import type { Update } from "@tauri-apps/plugin-updater";

export interface UpdateInfo {
    version: string;
    currentVersion: string;
    notes: string;
    kind: "desktop" | "android";
    url?: string;
    assetName?: string;
    sha256Url?: string;
}

export interface DownloadProgress {
    downloaded: number;
    total?: number;
    stage?: "checksum" | "downloading" | "verifying" | "installing" | "permission";
    message?: string;
}

interface AndroidUpdaterEvent {
    event: "checksum" | "downloading" | "verifying" | "installing" | "permission" | "error";
    downloaded?: number;
    total?: number;
    message?: string;
}

interface AndroidUpdaterBridge {
    isAvailable?: () => boolean;
    startUpdate: (apkUrl: string, sha256Url: string, assetName: string) => void;
}

declare global {
    interface Window {
        WayditorAndroidUpdater?: AndroidUpdaterBridge;
        __wayditorAndroidUpdateEvent?: (evt: AndroidUpdaterEvent) => void;
    }
}

const GITHUB_LATEST_URL = "https://api.github.com/repos/Yancovert/WAYDITOR/releases/latest";
export const CURRENT_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.0.0";
export const CHECK_UPDATES_EVENT = "wayditor:check-updates";

let pendingDesktopUpdate: Update | null = null;

export function formatUpdaterError(err: unknown, fallback: string): string {
    if (err instanceof Error && err.message.trim()) return err.message.trim();
    if (typeof err === "string" && err.trim()) return err.trim();
    return fallback;
}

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

export function hasNativeAndroidUpdater(): boolean {
    if (typeof window === "undefined") return false;
    const bridge = window.WayditorAndroidUpdater;
    if (!bridge || typeof bridge.startUpdate !== "function") return false;
    return typeof bridge.isAvailable === "function" ? bridge.isAvailable() : true;
}

export function canInstallAndroidInApp(update: UpdateInfo | null): boolean {
    if (!update || update.kind !== "android") return false;
    return hasNativeAndroidUpdater() && Boolean(update.url && update.sha256Url && update.assetName);
}

export function pickApkAsset(
    assets: ReadonlyArray<{ name?: string; browser_download_url?: string }> | undefined
): { name: string; url: string } | undefined {
    if (!Array.isArray(assets)) return undefined;
    const apk = assets.find(
        (a) =>
            typeof a.name === "string" &&
            a.name.toLowerCase().endsWith(".apk") &&
            typeof a.browser_download_url === "string"
    );
    if (!apk?.name || !apk.browser_download_url) return undefined;
    return { name: apk.name, url: apk.browser_download_url };
}

export function pickApkAssetUrl(
    assets: ReadonlyArray<{ name?: string; browser_download_url?: string }> | undefined
): string | undefined {
    return pickApkAsset(assets)?.url;
}

export function pickSha256SumsUrl(
    assets: ReadonlyArray<{ name?: string; browser_download_url?: string }> | undefined
): string | undefined {
    if (!Array.isArray(assets)) return undefined;
    const sums = assets.find(
        (a) =>
            typeof a.name === "string" &&
            a.name.trim() === "SHA256SUMS.txt" &&
            typeof a.browser_download_url === "string"
    );
    return sums?.browser_download_url;
}

export function parseSha256ForAsset(sumsText: string, assetName: string): string | undefined {
    const target = assetName.trim();
    if (!target) return undefined;
    for (const rawLine of sumsText.split(/\r?\n/)) {
        const match = rawLine.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
        if (match && match[2] === target) {
            return match[1]!.toLowerCase();
        }
    }
    return undefined;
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
    const apk = pickApkAsset(data.assets);
    const sha256Url = pickSha256SumsUrl(data.assets);
    const url = apk?.url || data.html_url;
    return {
        version: tag.replace(/^v/i, ""),
        currentVersion: CURRENT_VERSION,
        notes: data.body || "",
        kind: "android",
        ...(url ? { url } : {}),
        ...(apk?.name ? { assetName: apk.name } : {}),
        ...(sha256Url ? { sha256Url } : {})
    };
}

export async function installAndroidUpdate(
    update: UpdateInfo,
    onProgress?: (progress: DownloadProgress) => void
): Promise<"installing" | "permission"> {
    const bridge = typeof window !== "undefined" ? window.WayditorAndroidUpdater : undefined;
    if (!bridge || typeof bridge.startUpdate !== "function") {
        throw new Error("In-app Android updater is unavailable in this build.");
    }
    if (!update.url || !update.sha256Url || !update.assetName) {
        throw new Error("Release is missing APK or SHA256SUMS.txt asset.");
    }
    const apkUrl = update.url;
    const sha256Url = update.sha256Url;
    const assetName = update.assetName;

    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (cb: () => void) => {
            if (settled) return;
            settled = true;
            delete window.__wayditorAndroidUpdateEvent;
            cb();
        };

        window.__wayditorAndroidUpdateEvent = (evt) => {
            if (!evt || typeof evt.event !== "string") return;
            const downloaded = typeof evt.downloaded === "number" && evt.downloaded >= 0 ? evt.downloaded : 0;
            const total = typeof evt.total === "number" && evt.total > 0 ? evt.total : undefined;
            const message = typeof evt.message === "string" ? evt.message : "";

            if (evt.event === "checksum" || evt.event === "downloading" || evt.event === "verifying") {
                onProgress?.({
                    downloaded,
                    ...(total !== undefined ? { total } : {}),
                    stage: evt.event,
                    ...(message ? { message } : {})
                });
                return;
            }
            if (evt.event === "permission") {
                onProgress?.({ downloaded, stage: "permission", ...(message ? { message } : {}) });
                finish(() => resolve("permission"));
                return;
            }
            if (evt.event === "installing") {
                onProgress?.({
                    downloaded,
                    ...(total !== undefined ? { total } : {}),
                    stage: "installing",
                    ...(message ? { message } : {})
                });
                finish(() => resolve("installing"));
                return;
            }
            if (evt.event === "error") {
                finish(() => reject(new Error(message || "Android update failed.")));
            }
        };

        try {
            bridge.startUpdate(apkUrl, sha256Url, assetName);
        } catch (err) {
            finish(() => reject(new Error(formatUpdaterError(err, "Could not start Android update."))));
        }
    });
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
