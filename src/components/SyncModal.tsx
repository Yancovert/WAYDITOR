"use client";

import { useEffect, useState } from "react";
import type React from "react";
import {
    X,
    RefreshCw,
    CheckCircle2,
    AlertCircle,
    LogOut,
    ExternalLink,
    CloudUpload,
    Copy,
    Laptop,
    Server
} from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { useWayditorAuth } from "@/components/AuthProvider";
import { probeServerHealth, normalizeServerUrl } from "@/lib/auth";
import { ScriptApiClient } from "@/lib/ScriptApiClient";

interface SyncModalProps {
    open: boolean;
    onClose: () => void;
    onSynced?: () => void;
    localCount?: number;
}

export function SyncModal({ open, onClose, onSynced, localCount = 0 }: SyncModalProps) {
    const { auth, user, isServerMode, syncStatus, login, setupAdmin, logout, updateLocalName } = useWayditorAuth();
    const [tab, setTab] = useState<"local" | "server">(isServerMode ? "server" : "local");
    const [localNameInput, setLocalNameInput] = useState(auth.localName);
    const [serverUrl, setServerUrl] = useState(auth.serverUrl);
    const [username, setUsername] = useState("");
    const [displayName, setDisplayName] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [setupRequired, setSetupRequired] = useState(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

    useEffect(() => {
        if (!open) return;
        setTab(isServerMode ? "server" : "local");
        setLocalNameInput(auth.localName || "Writer");
        setServerUrl(auth.serverUrl || "");
        setPassword("");
        setConfirmPassword("");
        setSetupRequired(false);
        setStatus(null);
    }, [open, isServerMode, auth.localName, auth.serverUrl]);

    const handleSaveLocal = () => {
        updateLocalName(localNameInput);
        setStatus({ kind: "ok", text: "Local writer profile saved." });
    };

    const handleSwitchToLocal = async () => {
        updateLocalName(localNameInput);
        if (isServerMode) {
            setBusy(true);
            await logout();
            setBusy(false);
        }
        setTab("local");
        onSynced?.();
        setStatus({ kind: "ok", text: "Switched to Local Mode. Personal scripts stay on this device." });
    };

    const handleCheckServer = async () => {
        setBusy(true);
        setStatus(null);
        const info = await probeServerHealth(serverUrl);
        setBusy(false);
        setSetupRequired(info.setupRequired);
        setStatus({ kind: info.ok ? "ok" : "err", text: info.message });
    };

    const handleSubmitServerAuth = async (e: React.FormEvent) => {
        e.preventDefault();
        const cleanUrl = normalizeServerUrl(serverUrl);
        if (!cleanUrl) {
            setStatus({ kind: "err", text: "Enter a server URL first." });
            return;
        }
        setBusy(true);
        setStatus(null);
        try {
            const info = await probeServerHealth(cleanUrl);
            if (!info.ok) {
                setBusy(false);
                setStatus({ kind: "err", text: info.message });
                return;
            }
            if (info.setupRequired && !setupRequired) {
                setSetupRequired(true);
                setBusy(false);
                setStatus({ kind: "ok", text: info.message });
                return;
            }
            if (setupRequired) {
                if (password !== confirmPassword) {
                    setBusy(false);
                    setStatus({ kind: "err", text: "Passwords do not match." });
                    return;
                }
                await setupAdmin({ serverUrl: cleanUrl, username, displayName, password });
                setStatus({ kind: "ok", text: "Admin account created and signed in." });
            } else {
                await login({ serverUrl: cleanUrl, username, password });
                setStatus({ kind: "ok", text: "Signed in and synced server scripts." });
            }
            setPassword("");
            setConfirmPassword("");
            onSynced?.();
        } catch (err) {
            setStatus({ kind: "err", text: err instanceof Error ? err.message : "Authentication failed." });
        } finally {
            setBusy(false);
        }
    };

    const handleSyncNow = async () => {
        setBusy(true);
        setStatus(null);
        try {
            const count = await ScriptApiClient.syncWithServer();
            setStatus({ kind: "ok", text: `Synced ${count} server script(s). Local-only scripts untouched.` });
            onSynced?.();
        } catch (err) {
            setStatus({ kind: "err", text: err instanceof Error ? err.message : "Sync failed." });
        } finally {
            setBusy(false);
        }
    };

    const handlePushAllLocal = async (move: boolean) => {
        setBusy(true);
        setStatus(null);
        try {
            const count = await ScriptApiClient.syncAllLocalToServer({ move });
            setStatus({
                kind: "ok",
                text: move
                    ? `Moved ${count} local script(s) into your server space.`
                    : `Uploaded copy of ${count} local script(s) to your server space.`
            });
            onSynced?.();
        } catch (err) {
            setStatus({ kind: "err", text: err instanceof Error ? err.message : "Upload failed." });
        } finally {
            setBusy(false);
        }
    };

    const handleOpenPortal = () => {
        if (!auth.serverUrl) return;
        window.open(auth.serverUrl, "_blank", "noopener,noreferrer");
    };

    return (
        <Dialog
            open={open}
            onClose={onClose}
            labelledBy="sync-modal-title"
            className="w-full max-w-md bg-[#212326] border border-[#33353a] rounded-xl shadow-2xl p-5 text-zinc-200"
        >
            <div className="flex items-center justify-between mb-4">
                <h2 id="sync-modal-title" className="text-sm font-semibold uppercase tracking-wider text-zinc-100">
                    Workspace Mode & Account
                </h2>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close workspace mode settings"
                    className="p-1 text-zinc-400 hover:text-white rounded-lg"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="grid grid-cols-2 gap-1.5 bg-[#16171a] p-1 rounded-lg border border-[#33353a] mb-4 text-xs font-medium">
                <button
                    type="button"
                    onClick={() => {
                        setTab("local");
                        setStatus(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 rounded-md transition-colors ${
                        tab === "local" ? "bg-[#27292c] text-[#60a5fa]" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                >
                    <Laptop className="w-3.5 h-3.5" />
                    <span>Local Mode</span>
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setTab("server");
                        setStatus(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 rounded-md transition-colors ${
                        tab === "server" ? "bg-[#27292c] text-emerald-400" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                >
                    <Server className="w-3.5 h-3.5" />
                    <span>Server Mode</span>
                </button>
            </div>

            {tab === "local" ? (
                <div className="space-y-4 text-xs">
                    <div className="p-3 rounded-lg bg-[#16171a] border border-[#33353a] space-y-1">
                        <div className="font-medium text-zinc-200">On-Device Storage</div>
                        <p className="text-[11px] text-zinc-400 leading-relaxed">
                            Scripts stay strictly on this device with zero network dependency.
                        </p>
                    </div>

                    <div>
                        <label htmlFor="local-writer-name" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                            Local Writer Name
                        </label>
                        <input
                            id="local-writer-name"
                            type="text"
                            value={localNameInput}
                            onChange={(e) => setLocalNameInput(e.target.value)}
                            className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus:border-[#4c8aec]"
                        />
                    </div>

                    {status && (
                        <div
                            role="status"
                            className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-[11px] ${
                                status.kind === "ok"
                                    ? "bg-emerald-950/40 border-emerald-800/60 text-emerald-300"
                                    : "bg-red-950/40 border-red-800/60 text-red-300"
                            }`}
                        >
                            {status.kind === "ok" ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{status.text}</span>
                        </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#33353a]">
                        {isServerMode ? (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSwitchToLocal()}
                                className="px-3.5 py-1.5 rounded-lg bg-[#2f6fd6] hover:bg-[#2a68d0] text-white font-semibold disabled:opacity-40"
                            >
                                Switch to Local Mode
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleSaveLocal}
                                className="px-3.5 py-1.5 rounded-lg bg-[#2f6fd6] hover:bg-[#2a68d0] text-white font-semibold disabled:opacity-40"
                            >
                                Save
                            </button>
                        )}
                    </div>
                </div>
            ) : isServerMode && user ? (
                <div className="space-y-3.5 text-xs">
                    <div className="p-3 rounded-lg bg-[#16171a] border border-[#33353a] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                                <div className="text-sm font-semibold text-zinc-100 truncate">
                                    {user.displayName || user.username}
                                </div>
                                <div className="text-[11px] text-zinc-400 font-mono truncate">
                                    @{user.username} - {user.role}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleOpenPortal}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#27292c] hover:bg-[#32353a] border border-[#33353a] text-[11px] text-zinc-200 shrink-0"
                            >
                                <ExternalLink className="w-3 h-3" />
                                <span>Portal</span>
                            </button>
                        </div>
                        <div className="text-[11px] text-zinc-500 font-mono truncate">{auth.serverUrl}</div>
                        <div
                            className={`text-[11px] font-mono ${
                                syncStatus.phase === "error" || syncStatus.conflictCount > 0 ? "text-amber-400" : "text-emerald-400"
                            }`}
                        >
                            {syncStatus.message}
                        </div>
                    </div>

                    {localCount > 0 && (
                        <div className="p-3 rounded-lg bg-[#16171a] border border-[#33353a] space-y-2">
                            <div className="font-medium text-zinc-200">
                                Local-only scripts on this device ({localCount})
                            </div>
                            <p className="text-[11px] text-zinc-400">
                                Personal scripts remain local until you upload or move them into your server space.
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handlePushAllLocal(true)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#27292c] hover:bg-[#32353a] border border-[#33353a] text-zinc-200 disabled:opacity-40"
                                >
                                    <CloudUpload className="w-3.5 h-3.5 text-[#60a5fa]" />
                                    <span>Move All to Server</span>
                                </button>
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handlePushAllLocal(false)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#27292c] hover:bg-[#32353a] border border-[#33353a] text-zinc-200 disabled:opacity-40"
                                >
                                    <Copy className="w-3.5 h-3.5 text-zinc-400" />
                                    <span>Upload Copies</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {status && (
                        <div
                            role="status"
                            className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-[11px] ${
                                status.kind === "ok"
                                    ? "bg-emerald-950/40 border-emerald-800/60 text-emerald-300"
                                    : "bg-red-950/40 border-red-800/60 text-red-300"
                            }`}
                        >
                            {status.kind === "ok" ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{status.text}</span>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSwitchToLocal()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 disabled:opacity-40"
                        >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>Sign Out</span>
                        </button>

                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSyncNow()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2f6fd6] hover:bg-[#2a68d0] text-white font-semibold disabled:opacity-40"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
                            <span>Sync Now</span>
                        </button>
                    </div>
                </div>
            ) : (
                <form onSubmit={(e) => void handleSubmitServerAuth(e)} className="space-y-3 text-xs">
                    <div>
                        <label htmlFor="sync-server-url" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                            Server URL
                        </label>
                        <div className="flex items-center gap-2">
                            <input
                                id="sync-server-url"
                                type="url"
                                required
                                value={serverUrl}
                                onChange={(e) => setServerUrl(e.target.value)}
                                className="flex-1 min-w-0 px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus:border-[#4c8aec]"
                            />
                            <button
                                type="button"
                                onClick={() => void handleCheckServer()}
                                disabled={busy || !serverUrl.trim()}
                                className="px-3 py-2 rounded-lg bg-[#27292c] hover:bg-[#32353a] border border-[#33353a] text-zinc-200 disabled:opacity-40 shrink-0"
                            >
                                Check
                            </button>
                        </div>
                    </div>

                    <div>
                        <label htmlFor="sync-username" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                            Username
                        </label>
                        <input
                            id="sync-username"
                            type="text"
                            required
                            autoComplete="username"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus:border-[#4c8aec]"
                        />
                    </div>

                    {setupRequired && (
                        <div>
                            <label htmlFor="sync-display-name" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                                Display Name
                            </label>
                            <input
                                id="sync-display-name"
                                type="text"
                                value={displayName}
                                onChange={(e) => setDisplayName(e.target.value)}
                                className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus:border-[#4c8aec]"
                            />
                        </div>
                    )}

                    <div>
                        <label htmlFor="sync-password" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                            Password
                        </label>
                        <input
                            id="sync-password"
                            type="password"
                            required
                            autoComplete={setupRequired ? "new-password" : "current-password"}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus:border-[#4c8aec]"
                        />
                    </div>

                    {setupRequired && (
                        <div>
                            <label htmlFor="sync-password-confirm" className="block text-[11px] font-semibold text-zinc-400 uppercase mb-1.5">
                                Confirm Password
                            </label>
                            <input
                                id="sync-password-confirm"
                                type="password"
                                required
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                className="w-full px-3 py-2 bg-[#16171a] border border-[#33353a] rounded-lg text-sm text-zinc-100 focus:outline-none focus:border-[#4c8aec]"
                            />
                        </div>
                    )}

                    {status && (
                        <div
                            role="status"
                            className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-[11px] ${
                                status.kind === "ok"
                                    ? "bg-emerald-950/40 border-emerald-800/60 text-emerald-300"
                                    : "bg-red-950/40 border-red-800/60 text-red-300"
                            }`}
                        >
                            {status.kind === "ok" ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{status.text}</span>
                        </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#33353a]">
                        <button
                            type="button"
                            onClick={() => {
                                if (serverUrl.trim()) {
                                    window.open(normalizeServerUrl(serverUrl), "_blank", "noopener,noreferrer");
                                }
                            }}
                            disabled={!serverUrl.trim()}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#27292c] disabled:opacity-40"
                        >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open Portal</span>
                        </button>

                        <button
                            type="submit"
                            disabled={busy || !serverUrl.trim()}
                            className="px-4 py-1.5 rounded-lg bg-[#2f6fd6] hover:bg-[#2a68d0] text-white font-semibold disabled:opacity-40"
                        >
                            {setupRequired ? "Create Admin & Sign In" : "Sign In"}
                        </button>
                    </div>
                </form>
            )}
        </Dialog>
    );
}
