import React from "react";

interface WayditorMarkProps {
    size?: number;
    className?: string;
    animated?: boolean;
    tile?: boolean;
}

// stark brutalist W monogram matching public/icon.svg and all native app icons
export function WayditorMark({ size = 24, className = "", animated = false, tile = true }: WayditorMarkProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 512 512"
            fill="none"
            aria-hidden="true"
            className={className}
        >
            {tile && <rect width="512" height="512" fill="#09090b" />}
            {animated ? (
                <g fill="#f4f4f5">
                    <polygon className="wd-mark-seg wd-mark-seg-1" points="64,128 140,128 188,308 148,388" />
                    <polygon className="wd-mark-seg wd-mark-seg-2" points="148,388 188,308 230,172 256,172 256,276 224,388" />
                    <polygon className="wd-mark-seg wd-mark-seg-3" points="256,172 282,172 324,308 364,388 288,388 256,276" />
                    <polygon className="wd-mark-seg wd-mark-seg-4" points="324,308 372,128 448,128 364,388" />
                </g>
            ) : (
                <path
                    fill={tile ? "#f4f4f5" : "currentColor"}
                    d="M64 128H140L188 308L230 172H282L324 308L372 128H448L364 388H288L256 276L224 388H148L64 128Z"
                />
            )}
        </svg>
    );
}
