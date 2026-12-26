"use client";

import React from "react";
import { WayditorMark } from "./WayditorMark";

interface WayditorLoaderProps {
    size?: "sm" | "md" | "lg";
    className?: string;
    label?: string;
}

const markSizes = {
    sm: 24,
    md: 36,
    lg: 48
} as const;

export function WayditorLoader({ size = "md", className = "", label }: WayditorLoaderProps) {
    return (
        <div
            className={`flex flex-col items-center justify-center gap-3 select-none ${className}`}
            role="status"
            aria-label={label ?? "Loading"}
        >
            <WayditorMark
                size={markSizes[size]}
                animated
                className="border border-[#24262d] shadow-lg shadow-black/50"
            />
            {label && <p className="text-zinc-400 font-mono text-[11px] tracking-[0.18em] uppercase">{label}</p>}
        </div>
    );
}
