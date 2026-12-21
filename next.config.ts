import { execSync } from "node:child_process";
import fs from "node:fs";
import type { NextConfig } from "next";

const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version?: string };
let commit = (process.env.GITHUB_SHA || "").slice(0, 7);
if (!commit) {
    try {
        commit = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
    } catch {
        commit = "dev";
    }
}

const nextConfig: NextConfig = {
    output: "export",
    trailingSlash: true,
    poweredByHeader: false,
    reactStrictMode: true,
    images: { unoptimized: true },
    env: {
        NEXT_PUBLIC_APP_VERSION: pkg.version || "0.1.0",
        NEXT_PUBLIC_APP_COMMIT: commit
    }
};

export default nextConfig;
