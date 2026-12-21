"use client";

import React from "react";

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.1.0";
const COMMIT = process.env.NEXT_PUBLIC_APP_COMMIT || "dev";

interface BuildFooterProps {
    syncLabel?: string;
}

export function BuildFooter({ syncLabel = "Local storage" }: BuildFooterProps) {
    return (
        <footer className="no-print h-6 px-4 bg-[#16171a] border-t border-[#33353a] flex items-center justify-between text-[10px] font-mono text-zinc-500 shrink-0 select-none">
            <span>
                WAYDITOR v{VERSION} ({COMMIT})
            </span>
            <span className="truncate max-w-[50%]">{syncLabel}</span>
        </footer>
    );
}
