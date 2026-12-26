"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
    DEFAULT_AUTH_STATE,
    isServerAuthenticated,
    loadAuthState,
    loginToServer,
    logoutFromServer,
    refreshServerSession,
    saveAuthState,
    setLocalWriterName,
    setupServerAdmin,
    subscribeAuthState,
    type AuthUser,
    type WayditorAuthState
} from "@/lib/auth";
import {
    getSyncStatus,
    ScriptApiClient,
    subscribeSyncStatus,
    type SyncStatusSnapshot
} from "@/lib/ScriptApiClient";

interface AuthContextValue {
    auth: WayditorAuthState;
    user: AuthUser | null;
    isServerMode: boolean;
    displayName: string;
    syncStatus: SyncStatusSnapshot;
    isLoading: boolean;
    login: (input: { serverUrl: string; username: string; password: string }) => Promise<void>;
    setupAdmin: (input: { serverUrl: string; username: string; displayName?: string; password: string }) => Promise<void>;
    logout: () => Promise<void>;
    updateLocalName: (name: string) => void;
    refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
    auth: DEFAULT_AUTH_STATE,
    user: null,
    isServerMode: false,
    displayName: "Writer",
    syncStatus: { phase: "local", pendingCount: 0, conflictCount: 0, dataRevision: 0, lastSyncedAt: null, message: "Local mode" },
    isLoading: false,
    login: async () => {},
    setupAdmin: async () => {},
    logout: async () => {},
    updateLocalName: () => {},
    refreshAuth: async () => {}
});

export function useWayditorAuth(): AuthContextValue {
    return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [auth, setAuth] = useState<WayditorAuthState>(DEFAULT_AUTH_STATE);
    const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(() => getSyncStatus());
    const [isLoading, setIsLoading] = useState(true);

    const refreshAuth = useCallback(async () => {
        const cur = loadAuthState();
        setAuth(cur);
        if (!isServerAuthenticated(cur)) {
            setIsLoading(false);
            return;
        }
        const check = await refreshServerSession(cur);
        if (check.status === "ok") {
            setAuth(check.state);
            void ScriptApiClient.syncWithServer().catch(() => {});
        } else if (check.status === "unauthorized") {
            const cleared = saveAuthState({ ...cur, mode: "local", token: "", user: null });
            setAuth(cleared);
        }
        setIsLoading(false);
    }, []);

    useEffect(() => {
        const unsubAuth = subscribeAuthState(setAuth);
        const unsubSync = subscribeSyncStatus(setSyncStatus);
        void refreshAuth();

        const triggerSync = () => {
            if (typeof navigator !== "undefined" && !navigator.onLine) return;
            if (!isServerAuthenticated()) return;
            void ScriptApiClient.syncWithServer().catch(() => {});
        };
        const onFocus = () => triggerSync();
        const onVisibility = () => {
            if (document.visibilityState === "visible") triggerSync();
        };
        // periodic summary-only poll keeps desktop and mobile in sync without full downloads
        const interval = window.setInterval(() => {
            if (document.visibilityState === "visible") triggerSync();
        }, 15_000);

        window.addEventListener("focus", onFocus);
        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener("focus", onFocus);
            document.removeEventListener("visibilitychange", onVisibility);
            unsubAuth();
            unsubSync();
        };
    }, [refreshAuth]);

    const login = useCallback(async (input: { serverUrl: string; username: string; password: string }) => {
        const next = await loginToServer(input);
        setAuth(next);
        await ScriptApiClient.syncWithServer();
    }, []);

    const setupAdmin = useCallback(
        async (input: { serverUrl: string; username: string; displayName?: string; password: string }) => {
            const next = await setupServerAdmin(input);
            setAuth(next);
            await ScriptApiClient.syncWithServer();
        },
        []
    );

    const logout = useCallback(async () => {
        const next = await logoutFromServer(true);
        setAuth(next);
    }, []);

    const updateLocalName = useCallback((name: string) => {
        setAuth(setLocalWriterName(name));
    }, []);

    const isServerMode = isServerAuthenticated(auth);
    const displayName = isServerMode && auth.user ? auth.user.displayName || auth.user.username : auth.localName || "Writer";

    return (
        <AuthContext.Provider
            value={{
                auth,
                user: auth.user,
                isServerMode,
                displayName,
                syncStatus,
                isLoading,
                login,
                setupAdmin,
                logout,
                updateLocalName,
                refreshAuth
            }}
        >
            {children}
        </AuthContext.Provider>
    );
}
