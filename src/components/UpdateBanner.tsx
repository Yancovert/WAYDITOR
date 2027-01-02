"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw, X } from "lucide-react";
import {
    CHECK_UPDATES_EVENT,
    canInstallAndroidInApp,
    checkForUpdates,
    detectUpdaterPlatform,
    formatUpdaterError,
    installAndroidUpdate,
    installDesktopUpdate,
    type UpdateInfo
} from "@/lib/updater";

export function UpdateBanner() {
    const [update, setUpdate] = useState<UpdateInfo | null>(null);
    const [status, setStatus] = useState<"idle" | "checking" | "downloading" | "uptodate" | "error">("idle");
    const [stageLabel, setStageLabel] = useState<string>("");
    const [progressPct, setProgressPct] = useState<number | null>(null);
    const [message, setMessage] = useState<string>("");
    const [dismissed, setDismissed] = useState(false);

    const runCheck = useCallback(async (manual: boolean) => {
        const platform = detectUpdaterPlatform();
        if (platform === "web") return;
        if (manual) {
            setStatus("checking");
            setMessage("");
            setStageLabel("");
            setDismissed(false);
        }
        try {
            const found = await checkForUpdates();
            if (found) {
                setUpdate(found);
                setStatus("idle");
                setDismissed(false);
            } else if (manual) {
                setUpdate(null);
                setStatus("uptodate");
                setMessage("You are on the latest version.");
                window.setTimeout(() => setStatus((s) => (s === "uptodate" ? "idle" : s)), 3500);
            }
        } catch (err) {
            if (manual) {
                setStatus("error");
                setMessage(formatUpdaterError(err, "Could not check for updates."));
                window.setTimeout(() => setStatus((s) => (s === "error" ? "idle" : s)), 4500);
            }
        }
    }, []);

    useEffect(() => {
        if (detectUpdaterPlatform() === "web") return;
        const timer = window.setTimeout(() => {
            void runCheck(false);
        }, 2500);
        const onManual = () => {
            void runCheck(true);
        };
        window.addEventListener(CHECK_UPDATES_EVENT, onManual);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener(CHECK_UPDATES_EVENT, onManual);
        };
    }, [runCheck]);

    const handleInstall = async () => {
        if (!update) return;
        const isAndroidInApp = canInstallAndroidInApp(update);
        if (update.kind !== "desktop" && !isAndroidInApp) return;

        setStatus("downloading");
        setProgressPct(update.kind === "desktop" ? 0 : null);
        setStageLabel(update.kind === "desktop" ? "Downloading..." : "Checking checksum...");
        setMessage("");
        try {
            if (update.kind === "desktop") {
                await installDesktopUpdate(({ downloaded, total }) => {
                    if (total && total > 0) {
                        const pct = Math.min(100, Math.round((downloaded / total) * 100));
                        setProgressPct(pct);
                        setStageLabel(`Downloading ${pct}%`);
                    } else {
                        setProgressPct(null);
                        setStageLabel("Installing...");
                    }
                });
                return;
            }

            const outcome = await installAndroidUpdate(update, (progress) => {
                if (progress.stage === "checksum") {
                    setProgressPct(null);
                    setStageLabel("Checking checksum...");
                } else if (progress.stage === "verifying") {
                    setProgressPct(100);
                    setStageLabel("Verifying...");
                } else if (progress.stage === "downloading") {
                    if (progress.total && progress.total > 0) {
                        const pct = Math.min(100, Math.round((progress.downloaded / progress.total) * 100));
                        setProgressPct(pct);
                        setStageLabel(`Downloading ${pct}%`);
                    } else {
                        setProgressPct(null);
                        setStageLabel("Downloading...");
                    }
                } else if (progress.stage === "installing") {
                    setProgressPct(100);
                    setStageLabel("Opening installer...");
                }
                if (progress.message && (progress.stage === "permission" || progress.stage === "installing")) {
                    setMessage(progress.message);
                }
            });

            setStatus("idle");
            setStageLabel("");
            setProgressPct(null);
            if (outcome === "permission") {
                setMessage("Allow installing apps from WAYDITOR in Settings, then tap Update again.");
            } else {
                setMessage("Installer opened. Confirm to finish updating.");
            }
        } catch (err) {
            setStatus("error");
            setStageLabel("");
            setProgressPct(null);
            setMessage(formatUpdaterError(err, "Update install failed."));
        }
    };

    if (dismissed) return null;
    const showToast = Boolean(update) || status === "checking" || status === "uptodate" || status === "error";
    if (!showToast) return null;

    const canInAppInstall = Boolean(update && (update.kind === "desktop" || canInstallAndroidInApp(update)));

    return (
        <div
            role="status"
            aria-live="polite"
            className="wd-toast no-print fixed bottom-10 right-3 z-50 max-w-xs w-[calc(100vw-1.5rem)] bg-[#14161a] border border-[#2a2d36] rounded-xl shadow-2xl shadow-black/80 p-3 text-xs text-zinc-200"
        >
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    {update ? (
                        <>
                            <div className="font-semibold text-white">Update available: v{update.version}</div>
                            <div className="text-[11px] text-zinc-400 mt-0.5">
                                Installed: v{update.currentVersion}
                            </div>
                        </>
                    ) : status === "checking" ? (
                        <div className="flex items-center gap-2 text-zinc-300">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                            <span>Checking for updates...</span>
                        </div>
                    ) : status === "uptodate" ? (
                        <div className="text-emerald-300">{message || "Up to date."}</div>
                    ) : (
                        <div className="text-rose-300">{message || "Update check failed."}</div>
                    )}
                </div>
                <button
                    type="button"
                    onClick={() => {
                        setDismissed(true);
                        if (!update) setStatus("idle");
                    }}
                    aria-label="Dismiss update notice"
                    className="p-0.5 text-zinc-400 hover:text-white rounded cursor-pointer"
                >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
            </div>

            {update && status === "downloading" && (
                <div className="mt-2 h-1.5 w-full rounded-full bg-[#2a2d36] overflow-hidden" aria-hidden="true">
                    <div
                        className="h-full bg-[#2563eb] transition-all duration-150"
                        style={{ width: `${progressPct !== null ? progressPct : 100}%`, opacity: progressPct !== null ? 1 : 0.45 }}
                    />
                </div>
            )}

            {update && (
                <div className="mt-2.5 flex items-center gap-2">
                    {canInAppInstall ? (
                        <button
                            type="button"
                            disabled={status === "downloading"}
                            onClick={() => void handleInstall()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white font-medium cursor-pointer"
                        >
                            {status === "downloading" ? (
                                <>
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                    <span>{stageLabel || (progressPct !== null ? `Downloading ${progressPct}%` : "Installing...")}</span>
                                </>
                            ) : (
                                <>
                                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{update.kind === "desktop" ? "Update & Restart" : "Update"}</span>
                                </>
                            )}
                        </button>
                    ) : update.url ? (
                        <a
                            href={update.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-medium"
                        >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Download APK</span>
                        </a>
                    ) : null}
                    <button
                        type="button"
                        disabled={status === "downloading"}
                        onClick={() => setDismissed(true)}
                        className="px-2.5 py-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#2a2d34] cursor-pointer"
                    >
                        Later
                    </button>
                </div>
            )}

            {update && message && status !== "downloading" && (
                <div className={`mt-2 text-[11px] ${status === "error" ? "text-rose-300" : "text-zinc-300"}`}>
                    {message}
                </div>
            )}
        </div>
    );
}
