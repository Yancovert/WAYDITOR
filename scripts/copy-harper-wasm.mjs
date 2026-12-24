import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "wasm");
const wasmSrc = path.join(root, "node_modules", "harper.js", "dist", "harper_wasm_slim_bg.wasm");
const wasmDest = path.join(outDir, "harper_wasm_slim_bg.wasm");
const workerEntry = path.join(root, "src", "workers", "harperWorker.ts");
const workerDest = path.join(outDir, "harper-worker.js");

if (!fs.existsSync(wasmSrc)) {
    throw new Error(`Missing Harper WASM binary at ${wasmSrc}. Run npm install first.`);
}

fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(wasmSrc, wasmDest);

const stubNodeFsPlugin = {
    name: "stub-node-fs",
    setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^fs$/ }, (args) => ({ path: args.path, namespace: "stub-fs" }));
        pluginBuild.onLoad({ filter: /.*/, namespace: "stub-fs" }, () => ({
            contents: "export default {}; export function readFile() { throw new Error('fs unavailable in browser worker'); }",
            loader: "js"
        }));
    }
};

await build({
    entryPoints: [workerEntry],
    outfile: workerDest,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2020"],
    minify: true,
    plugins: [stubNodeFsPlugin],
    logLevel: "warning"
});

const sizeMb = (fs.statSync(wasmDest).size / (1024 * 1024)).toFixed(1);
console.log(`Prepared Harper slim WASM (${sizeMb} MB) and worker in public/wasm/`);
