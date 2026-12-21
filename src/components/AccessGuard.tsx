"use client";

import React, { createContext, useContext } from "react";

export interface ScriptUserProfile {
    id: string;
    discordId?: string | null;
    username: string;
    globalName?: string | null;
    avatarUrl?: string | null;
    role: string;
    specialties?: string[];
    isInvited?: boolean;
    invitedScriptIds?: string[];
    pendingInvites?: {
        id: string;
        scriptId?: string | null;
        scriptTitle?: string | null;
        invitedBy: string;
        role: "editor" | "viewer";
    }[];
    acceptedInvites?: {
        id: string;
        scriptId?: string | null;
        scriptTitle?: string | null;
        invitedBy: string;
        role: "editor" | "viewer";
    }[];
}

const LOCAL_PROFILE: ScriptUserProfile = {
    id: "local-writer",
    username: "Lemniscate55",
    globalName: "Lemniscate55",
    avatarUrl: null,
    role: "super_admin"
};

export function checkUserAuthorized(data: ScriptUserProfile): boolean {
    const isSuperadmin = data.role === "super_admin";
    const isAdmin = data.role === "admin";
    const isInvited = Boolean(data.isInvited);
    const hasPending = Array.isArray(data.pendingInvites) && data.pendingInvites.length > 0;
    return Boolean(isSuperadmin || isAdmin || isInvited || hasPending);
}

export function canAccessScript(user: ScriptUserProfile | null, scriptId: string): boolean {
    if (!user) return false;
    if (user.role === "super_admin" || user.role === "admin") return true;
    if (!user.isInvited) return false;
    const permitted = user.invitedScriptIds || [];
    return permitted.includes("*") || permitted.includes(scriptId);
}

export function isUserAdminRole(data: ScriptUserProfile | null): boolean {
    if (!data) return false;
    return data.role === "super_admin" || data.role === "admin";
}

interface AuthContextValue {
    user: ScriptUserProfile | null;
    isLoading: boolean;
    isAuthorized: boolean;
    isAdmin: boolean;
    logout: () => Promise<void>;
    refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
    user: LOCAL_PROFILE,
    isLoading: false,
    isAuthorized: true,
    isAdmin: true,
    logout: async () => {},
    refreshAuth: async () => {}
});

export function useStudioAuth(): AuthContextValue {
    return useContext(AuthContext);
}

export function AccessGuard({ children }: { children: React.ReactNode }) {
    return (
        <AuthContext.Provider
            value={{
                user: LOCAL_PROFILE,
                isLoading: false,
                isAuthorized: true,
                isAdmin: true,
                logout: async () => {},
                refreshAuth: async () => {}
            }}
        >
            {children}
        </AuthContext.Provider>
    );
}
