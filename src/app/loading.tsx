import type { ReactNode } from "react";
import { WayditorLoader } from "@/components/WayditorLoader";

export default function Loading(): ReactNode {
    return (
        <div className="flex min-h-dvh items-center justify-center bg-[#121214] py-20 select-none">
            <WayditorLoader size="md" />
        </div>
    );
}
