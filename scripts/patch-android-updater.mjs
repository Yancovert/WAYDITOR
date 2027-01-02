import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const updaterAssetsDir = path.join(scriptDir, "android-updater");
const mainDir = path.resolve(process.argv[2] || "src-tauri/gen/android/app/src/main");

function findMainActivity(dir) {
    if (!fs.existsSync(dir)) return null;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            const nested = findMainActivity(full);
            if (nested) return nested;
        } else if (entry.isFile() && entry.name === "MainActivity.kt") {
            return full;
        }
    }
    return null;
}

const manifestPath = path.join(mainDir, "AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) {
    console.error(`AndroidManifest.xml not found at ${manifestPath}`);
    process.exit(1);
}

const javaRoot = path.join(mainDir, "java");
const mainActivityPath = findMainActivity(javaRoot);
if (!mainActivityPath) {
    console.error(`MainActivity.kt not found under ${javaRoot}`);
    process.exit(1);
}

let mainActivity = fs.readFileSync(mainActivityPath, "utf8");
const pkgMatch = mainActivity.match(/^package\s+([^\s;]+)/m);
if (!pkgMatch) {
    console.error(`could not detect package declaration in ${mainActivityPath}`);
    process.exit(1);
}
const pkg = pkgMatch[1];

let manifest = fs.readFileSync(manifestPath, "utf8");
if (!manifest.includes("<application") || !manifest.includes("</application>")) {
    console.error(`AndroidManifest.xml missing <application> block at ${manifestPath}`);
    process.exit(1);
}

if (!manifest.includes("android.permission.REQUEST_INSTALL_PACKAGES")) {
    manifest = manifest.replace(
        "<application",
        '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application'
    );
}

if (!manifest.includes(".updater.fileprovider")) {
    const providerXml = `    <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.updater.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/updater_file_paths" />
        </provider>
    </application>`;
    manifest = manifest.replace("</application>", providerXml);
}
fs.writeFileSync(manifestPath, manifest, "utf8");

// copy fileprovider path config and kotlin helper next to MainActivity
const xmlDir = path.join(mainDir, "res", "xml");
fs.mkdirSync(xmlDir, { recursive: true });
fs.copyFileSync(
    path.join(updaterAssetsDir, "updater_file_paths.xml"),
    path.join(xmlDir, "updater_file_paths.xml")
);

const ktTemplate = fs.readFileSync(path.join(updaterAssetsDir, "ApkUpdater.kt"), "utf8");
const ktDest = path.join(path.dirname(mainActivityPath), "ApkUpdater.kt");
fs.writeFileSync(ktDest, ktTemplate.replace("__PACKAGE__", pkg), "utf8");

if (!mainActivity.includes("ApkUpdaterBridge")) {
    if (mainActivity.includes("override fun onWebViewCreate(")) {
        console.error(`MainActivity.kt already overrides onWebViewCreate without ApkUpdaterBridge: ${mainActivityPath}`);
        process.exit(1);
    }
    if (!mainActivity.includes("import android.webkit.WebView")) {
        mainActivity = mainActivity.replace(
            /^package\s+[^\n]+\n/m,
            (line) => `${line}\nimport android.webkit.WebView\n`
        );
    }
    const lastBrace = mainActivity.lastIndexOf("}");
    if (lastBrace === -1) {
        console.error(`MainActivity.kt missing closing brace: ${mainActivityPath}`);
        process.exit(1);
    }
    const hook = `
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(ApkUpdaterBridge(this, webView), "WayditorAndroidUpdater")
  }
`;
    mainActivity = `${mainActivity.slice(0, lastBrace)}${hook}${mainActivity.slice(lastBrace)}`;
    fs.writeFileSync(mainActivityPath, mainActivity, "utf8");
}

console.log(`patched android in-app apk updater in ${mainDir} (package ${pkg})`);
