import { describe, it, expect, afterEach } from "vitest";
import {
    canInstallAndroidInApp,
    formatUpdaterError,
    installAndroidUpdate,
    isNewerVersion,
    parseSha256ForAsset,
    pickApkAsset,
    pickApkAssetUrl,
    pickSha256SumsUrl
} from "./updater";

describe("updater helpers", () => {
    const origWindow = (globalThis as { window?: unknown }).window;

    afterEach(() => {
        if (origWindow === undefined) {
            delete (globalThis as { window?: unknown }).window;
        } else {
            (globalThis as { window?: unknown }).window = origWindow;
        }
    });

    it("compares semver strings with optional v prefix", () => {
        expect(isNewerVersion("v0.2.3", "0.2.2")).toBe(true);
        expect(isNewerVersion("0.3.0", "0.2.9")).toBe(true);
        expect(isNewerVersion("1.0.0", "0.9.9")).toBe(true);
        expect(isNewerVersion("v0.2.2", "0.2.2")).toBe(false);
        expect(isNewerVersion("0.2.1", "0.2.2")).toBe(false);
        expect(isNewerVersion("invalid", "0.2.2")).toBe(false);
    });

    it("picks the android apk asset and SHA256SUMS url from release assets", () => {
        const assets = [
            { name: "WAYDITOR_0.2.3_amd64.AppImage", browser_download_url: "https://example.com/app.AppImage" },
            { name: "wayditor-android-arm64-debug-v0.2.3.apk", browser_download_url: "https://example.com/app.apk" },
            { name: "SHA256SUMS.txt", browser_download_url: "https://example.com/SHA256SUMS.txt" }
        ];
        expect(pickApkAssetUrl(assets)).toBe("https://example.com/app.apk");
        expect(pickApkAsset(assets)).toEqual({
            name: "wayditor-android-arm64-debug-v0.2.3.apk",
            url: "https://example.com/app.apk"
        });
        expect(pickSha256SumsUrl(assets)).toBe("https://example.com/SHA256SUMS.txt");
        expect(pickApkAssetUrl([])).toBeUndefined();
        expect(pickSha256SumsUrl([])).toBeUndefined();
    });

    it("parses sha256sum lines matching the exact asset name", () => {
        const hash = "A".repeat(64);
        const other = "b".repeat(64);
        const sums = [
            `${other}  other.apk`,
            `${hash}  wayditor-android-arm64-debug-v0.2.6.apk`,
            `${other} *binary-mode.apk`
        ].join("\n");
        expect(parseSha256ForAsset(sums, "wayditor-android-arm64-debug-v0.2.6.apk")).toBe(hash.toLowerCase());
        expect(parseSha256ForAsset(sums, "binary-mode.apk")).toBe(other);
        expect(parseSha256ForAsset(sums, "missing.apk")).toBeUndefined();
    });

    it("formats Error objects and plain string rejections", () => {
        expect(formatUpdaterError(new Error("boom"), "fallback")).toBe("boom");
        expect(formatUpdaterError("string failure", "fallback")).toBe("string failure");
        expect(formatUpdaterError("   ", "fallback")).toBe("fallback");
        expect(formatUpdaterError(null, "fallback")).toBe("fallback");
    });

    it("runs native android updater bridge and relays progress events", async () => {
        const progress: Array<{ stage?: string; downloaded: number; total?: number }> = [];
        const mockWindow: Record<string, unknown> = {};
        mockWindow.WayditorAndroidUpdater = {
            isAvailable: () => true,
            startUpdate: (apkUrl: string, sha256Url: string, assetName: string) => {
                expect(apkUrl).toBe("https://github.com/Yancovert/WAYDITOR/releases/download/v0.2.6/app.apk");
                expect(sha256Url).toBe("https://github.com/Yancovert/WAYDITOR/releases/download/v0.2.6/SHA256SUMS.txt");
                expect(assetName).toBe("app.apk");
                const emit = mockWindow.__wayditorAndroidUpdateEvent as (evt: Record<string, unknown>) => void;
                emit({ event: "checksum" });
                emit({ event: "downloading", downloaded: 50, total: 100 });
                emit({ event: "verifying" });
                emit({ event: "installing", message: "Installer opened." });
            }
        };
        (globalThis as { window?: unknown }).window = mockWindow;

        const update = {
            version: "0.2.6",
            currentVersion: "0.2.5",
            notes: "",
            kind: "android" as const,
            url: "https://github.com/Yancovert/WAYDITOR/releases/download/v0.2.6/app.apk",
            sha256Url: "https://github.com/Yancovert/WAYDITOR/releases/download/v0.2.6/SHA256SUMS.txt",
            assetName: "app.apk"
        };
        expect(canInstallAndroidInApp(update)).toBe(true);
        const outcome = await installAndroidUpdate(update, (p) => progress.push(p));
        expect(outcome).toBe("installing");
        expect(progress.map((p) => p.stage)).toEqual(["checksum", "downloading", "verifying", "installing"]);
        expect(mockWindow.__wayditorAndroidUpdateEvent).toBeUndefined();
    });

    it("rejects and cleans up listener when native android updater emits error", async () => {
        const mockWindow: Record<string, unknown> = {};
        mockWindow.WayditorAndroidUpdater = {
            startUpdate: () => {
                const emit = mockWindow.__wayditorAndroidUpdateEvent as (evt: Record<string, unknown>) => void;
                emit({ event: "error", message: "SHA-256 mismatch - download discarded." });
            }
        };
        (globalThis as { window?: unknown }).window = mockWindow;

        await expect(
            installAndroidUpdate({
                version: "0.2.6",
                currentVersion: "0.2.5",
                notes: "",
                kind: "android",
                url: "https://github.com/Yancovert/WAYDITOR/releases/download/v0.2.6/app.apk",
                sha256Url: "https://github.com/Yancovert/WAYDITOR/releases/download/v0.2.6/SHA256SUMS.txt",
                assetName: "app.apk"
            })
        ).rejects.toThrow("SHA-256 mismatch - download discarded.");
        expect(mockWindow.__wayditorAndroidUpdateEvent).toBeUndefined();
    });
});
