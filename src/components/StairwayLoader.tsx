"use client";

import React from "react";

interface StairwayLoaderProps {
    size?: "sm" | "md" | "lg";
    className?: string;
    label?: string;
}

const sizeClasses = {
    sm: "w-6 h-6 border-2",
    md: "w-9 h-9 border-2",
    lg: "w-12 h-12 border-[3px]"
} as const;

export function StairwayLoader({ size = "md", className = "", label }: StairwayLoaderProps) {
    return (
        <div
            className={`flex flex-col items-center justify-center gap-3 select-none ${className}`}
            role="status"
            aria-label={label ?? "Loading"}
        >
            <div className={`${sizeClasses[size]} rounded-full border-zinc-700 border-t-zinc-200 animate-spin`} />
            {label && <p className="text-zinc-400 font-mono text-xs tracking-wider uppercase">{label}</p>}
        </div>
    );
}
