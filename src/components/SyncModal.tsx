"use client";

import React, { useState, useEffect } from "react";
import { X, RefreshCw, CheckCircle2, AlertCircle, Unplug } from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { loadSyncConfig, saveSyncConfig, testSyncServer, type SyncConfig } from "@/lib/sync";
import { ScriptApiClient } from "@/lib/ScriptApiClient";

interface SyncModalProps {
    open: boolean;
    onClose: () => void;
    onConfigChange?: (config: SyncConfig) => void;
    onSynced?: () => void;
}

export function SyncModal({ open, onClose, onConfigChange, onSynced }: SyncModalProps) {
    const [url, setUrl] = useState("");
    const [token, setToken] = useState("");
    const [enabled, setEnabled] = useState(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

    useEffect(() => {
        if (!open) return;
        const cfg = loadSyncConfig();
        setUrl(cfg.url);
        setToken(cfg.token);
        setEnabled(cfg.enabled);
        setStatus(null);
    }, [open]);

    const handleSave = async () => {
        const clean = saveSyncConfig({ url, token, enabled: enabled && Boolean(url.trim()) });
        onConfigChange?.(clean);
        if (clean.enabled) {
            setBusy(true);
            const res = await testSyncServer(clean);
            setBusy(false);
            setStatus({ kind: res.ok ? "ok" : "err", text: res.message });
        } else {
            setStatus({ kind: "ok", text: "Saved offline mode." });
        }
    };

    const handleTest = async () => {
        setBusy(true);
        setStatus(null);
        const res = await testSyncServer({ url, token, enabled: true });
        setBusy(false);
        setStatus({ kind: res.ok ? "ok" : "err", text: res.message });
    };

    const handleSyncNow = async () => {
        const clean = saveSyncConfig({ url, token, enabled: true });
        setEnabled(clean.enabled);
        onConfigChange?.(clean);
        setBusy(true);
        setStatus(null);
        try {
            const count = await ScriptApiClient.syncWithServer();
            setStatus({ kind: "ok", text: `Synced ${count} script(s). Local-only scripts untouched.` });
            onSynced?.();
        } catch (err) {
            setStatus({ kind: "err", text: err instanceof Error ? err.message : "Sync failed." });
        } finally {
            setBusy(false);
        }
    };

    const handleDisconnect = () => {
        const clean = saveSyncConfig({ url: "", token: "", enabled: false });
        setUrl("");
        setToken("");
        setEnabled(false);
        onConfigChange?.(clean);
        setStatus({ kind: "ok", text: "Disconnected. All scripts remain on this device." });
    };

    return (
        <Dialog open={open} onClose={onClose} labelledBy="sync-modal-title" className="w-full max-w-md bg-[#212326] border border-[#33353a] rounded-xl shadow-2xl p-5 text-zinc-200">
            <div className="flex items-center justify-between mb-4">
                <h2 id="sync-modal-title" className="text-sm font-semibold uppercase tracking-wider text-zinc-100">
                    Custom Sync Server
                </h2>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close sync settings"
                    className="p-1 text-zinc-400 hover:text-white rounded-lg"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            <div className="space-y-3.5 text-xs">
                <div>
                    <label htmlFor="sync-server-url" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                        Server API URL
                    </label>
                    <input
                        id="sync-server-url"
                        type="url"
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="https://your-server.example.com"
                        className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#4c8aec]"
                    />
                </div>

                <div>
                    <label htmlFor="sync-server-token" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                        Bearer Token (optional)
                    </label>
                    <input
                        id="sync-server-token"
                        type="password"
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        placeholder="Leave empty if server has no token"
                        className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#4c8aec]"
                    />
                </div>

                <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#16171a] border border-[#33353a] cursor-pointer">
                    <span className="text-zinc-200">Enable sync for Synced scripts</span>
                    <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => setEnabled(e.target.checked)}
                        className="accent-[#4c8aec] w-4 h-4"
                    />
                </label>

                <p className="text-[11px] text-zinc-500">
                    Scripts set to Personal (Local only) never leave this device and are ignored by sync.
                </p>

                {status && (
                    <div
                        role="status"
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-[11px] ${
                            status.kind === "ok"
                                ? "bg-emerald-950/40 border-emerald-800/60 text-emerald-300"
                                : "bg-red-950/40 border-red-800/60 text-red-300"
                        }`}
                    >
                        {status.kind === "ok" ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                        <span>{status.text}</span>
                    </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#33353a]">
                    <button
                        type="button"
                        onClick={handleDisconnect}
                        disabled={busy || (!url && !enabled)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#27292c] disabled:opacity-40"
                    >
                        <Unplug className="w-3.5 h-3.5" />
                        Clear
                    </button>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => void handleTest()}
                            disabled={busy || !url.trim()}
                            className="px-3 py-1.5 rounded-lg bg-[#27292c] hover:bg-[#32353a] border border-[#33353a] text-zinc-200 disabled:opacity-40"
                        >
                            Test
                        </button>
                        <button
                            type="button"
                            onClick={() => void handleSyncNow()}
                            disabled={busy || !url.trim()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#27292c] hover:bg-[#32353a] border border-[#33353a] text-zinc-200 disabled:opacity-40"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
                            Sync
                        </button>
                        <button
                            type="button"
                            onClick={() => void handleSave()}
                            disabled={busy}
                            className="px-3.5 py-1.5 rounded-lg bg-[#2f6fd6] hover:bg-[#2a68d0] text-white font-semibold disabled:opacity-40"
                        >
                            Save
                        </button>
                    </div>
                </div>
            </div>
        </Dialog>
    );
}
