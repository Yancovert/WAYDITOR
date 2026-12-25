import { describe, it, expect } from "vitest";
import { isNewerVersion, pickApkAssetUrl } from "./updater";

describe("updater helpers", () => {
    it("compares semver strings with optional v prefix", () => {
        expect(isNewerVersion("v0.2.3", "0.2.2")).toBe(true);
        expect(isNewerVersion("0.3.0", "0.2.9")).toBe(true);
        expect(isNewerVersion("1.0.0", "0.9.9")).toBe(true);
        expect(isNewerVersion("v0.2.2", "0.2.2")).toBe(false);
        expect(isNewerVersion("0.2.1", "0.2.2")).toBe(false);
        expect(isNewerVersion("invalid", "0.2.2")).toBe(false);
    });

    it("picks the android apk download url from release assets", () => {
        const url = pickApkAssetUrl([
            { name: "WAYDITOR_0.2.3_amd64.AppImage", browser_download_url: "https://example.com/app.AppImage" },
            { name: "wayditor-android-arm64-debug-v0.2.3.apk", browser_download_url: "https://example.com/app.apk" }
        ]);
        expect(url).toBe("https://example.com/app.apk");
        expect(pickApkAssetUrl([])).toBeUndefined();
    });
});
