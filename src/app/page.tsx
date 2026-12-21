"use client";

import React from "react";
import { AuthProvider } from "@/components/AuthProvider";
import { ScriptDashboard } from "@/components/ScriptDashboard";

export default function HomePage() {
    return (
        <AuthProvider>
            <ScriptDashboard />
        </AuthProvider>
    );
}
