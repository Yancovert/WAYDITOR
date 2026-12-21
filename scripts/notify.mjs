import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function loadWebhookUrl() {
    if (process.env.DISCORD_WEBHOOK?.trim()) return process.env.DISCORD_WEBHOOK.trim();
    const hostFile = path.join(os.homedir(), ".config", "wayditor", "webhook.env");
    if (!fs.existsSync(hostFile)) return "";
    for (const line of fs.readFileSync(hostFile, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*DISCORD_WEBHOOK\s*=\s*(.+)\s*$/);
        if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    }
    return "";
}

function withComponentsParam(rawUrl) {
    const url = new URL(rawUrl);
    url.searchParams.set("with_components", "true");
    return url.toString();
}

const [title = "WAYDITOR update", status = "ok", ...detailParts] = process.argv.slice(2);
const details = detailParts.join(" ").trim();
const webhook = loadWebhookUrl();

if (!webhook) {
    process.stdout.write("DISCORD_WEBHOOK not set; skipping notification\n");
    process.exit(0);
}

const accentColor = status === "fail" ? 0xdc2626 : status === "warn" ? 0xd97706 : 0x2f6fd6;
const components = [
    {
        type: 17,
        accent_color: accentColor,
        components: [
            {
                type: 10,
                content: details ? `**${title}**\n${details}` : `**${title}**`
            }
        ]
    }
];

const res = await fetch(withComponentsParam(webhook), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flags: 32768, components })
});

if (!res.ok) {
    const body = await res.text().catch(() => "");
    process.stderr.write(`webhook failed: HTTP ${res.status} ${body.slice(0, 200)}\n`);
    process.exit(1);
}

process.stdout.write("webhook sent\n");
