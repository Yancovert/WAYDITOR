"use client";

import React, { useEffect, useState } from "react";
import { detectUpdaterPlatform, triggerUpdateCheck } from "@/lib/updater";

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.1.0";
const COMMIT = process.env.NEXT_PUBLIC_APP_COMMIT || "dev";

interface BuildFooterProps {
    syncLabel?: string;
}

export function BuildFooter({ syncLabel = "Local only" }: BuildFooterProps) {
    const [canUpdate, setCanUpdate] = useState(false);

    useEffect(() => {
        setCanUpdate(detectUpdaterPlatform() !== "web");
    }, []);

    return (
        <footer className="no-print min-h-7 py-1 px-3 sm:px-4 pb-[max(0.25rem,env(safe-area-inset-bottom))] bg-[#16171a] border-t border-[#33353a] flex items-center justify-between gap-3 text-[10px] font-mono text-zinc-500 shrink-0 select-none">
            <div className="flex items-center gap-2 shrink-0">
                <span>
                    WAYDITOR v{VERSION} ({COMMIT})
                </span>
                {canUpdate && (
                    <button
                        type="button"
                        onClick={triggerUpdateCheck}
                        className="text-zinc-400 hover:text-zinc-200 underline underline-offset-2 cursor-pointer"
                    >
                        Check for updates
                    </button>
                )}
            </div>
            <span className="truncate max-w-[55%] text-right">{syncLabel}</span>
        </footer>
    );
}
