import fs from "node:fs";
import path from "node:path";

const releasesDir = path.resolve(process.argv[2] || "releases");
const rawTag = process.argv[3] || "";
const repo = process.argv[4] || "Yancovert/WAYDITOR";
const version = rawTag.replace(/^v/i, "").trim();

if (!version) {
    console.error("usage: node scripts/build-latest-json.mjs <releases-dir> <tag> [owner/repo]");
    process.exit(1);
}

const files = fs.readdirSync(releasesDir);

function findSignedPair(ext) {
    const asset = files.find((f) => f.toLowerCase().endsWith(ext) && files.includes(`${f}.sig`));
    if (!asset) return null;
    const signature = fs.readFileSync(path.join(releasesDir, `${asset}.sig`), "utf8").trim();
    if (!signature) return null;
    return {
        url: `https://github.com/${repo}/releases/download/${rawTag}/${asset}`,
        signature
    };
}

const platforms = {};
const linux = findSignedPair(".appimage");
if (linux) platforms["linux-x86_64"] = linux;
const windows = findSignedPair(".exe");
if (windows) platforms["windows-x86_64"] = windows;

if (Object.keys(platforms).length === 0) {
    console.log("no signed desktop updater artifacts found - skipping latest.json");
    process.exit(0);
}

const manifest = {
    version,
    notes: `WAYDITOR ${rawTag}`,
    pub_date: new Date().toISOString(),
    platforms
};

const outPath = path.join(releasesDir, "latest.json");
fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${outPath} with platforms: ${Object.keys(platforms).join(", ")}`);
