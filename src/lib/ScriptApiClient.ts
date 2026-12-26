import {
    authHeaders,
    isServerAuthenticated,
    loadAuthState,
    saveAuthState,
    subscribeAuthState,
    type WayditorAuthState
} from "@/lib/auth";
import {
    BEATBOARD_PREFIX,
    LEGACY_BEATBOARD_PREFIX,
    readMigratedStorage
} from "@/lib/ScriptStorage";
import {
    normalizeScreenplayScope,
    type BeatColumnDto,
    type CreateScreenplayDto,
    type CreateScreenplayShelfDto,
    type CreateScreenplayVersionDto,
    type ScreenplayDto,
    type ScreenplayEventDto,
    type ScreenplayScope,
    type ScreenplayShelfDto,
    type ScreenplaySummaryDto,
    type ScreenplayVersionDto,
    type UpdateScreenplayDto
} from "@/contracts/screenplay";

export interface SyncStatusSnapshot {
    phase: "local" | "idle" | "syncing" | "error" | "expired";
    pendingCount: number;
    conflictCount: number;
    dataRevision: number;
    lastSyncedAt: string | null;
    message: string;
}

interface LocalStore {
    scripts: ScreenplayDto[];
    versions: Record<string, ScreenplayVersionDto[]>;
    shelves: ScreenplayShelfDto[];
}

interface ServerCache extends LocalStore {
    cacheKey: string;
    baseUpdatedAt: Record<string, string>;
    pendingScriptPushes: string[];
    pendingScriptDeletes: string[];
    pendingVersionPushes: Record<string, string[]>;
    dirtyShelfIds: string[];
    pendingShelfDeletes: string[];
    lastSyncedAt: string | null;
}

interface CombinedStorage {
    version: 2;
    personal: LocalStore;
    serverCache: ServerCache;
    migratedLegacy: boolean;
}

const PERSONAL_KEY = "wayditor_personal_store_v1";
const LEGACY_STORE_KEY = "wayditor_store_v1";
const SERVER_CACHE_KEY = "wayditor_server_cache_v1";

function emptyLocalStore(): LocalStore {
    return { scripts: [], versions: {}, shelves: [] };
}

function emptyServerCache(cacheKey = ""): ServerCache {
    return {
        cacheKey,
        scripts: [],
        versions: {},
        shelves: [],
        baseUpdatedAt: {},
        pendingScriptPushes: [],
        pendingScriptDeletes: [],
        pendingVersionPushes: {},
        dirtyShelfIds: [],
        pendingShelfDeletes: [],
        lastSyncedAt: null
    };
}

function seedBaseUpdatedAt(
    scripts: ScreenplayDto[],
    pendingScriptPushes: string[],
    rawBase: unknown
): Record<string, string> {
    const out: Record<string, string> = {};
    if (rawBase && typeof rawBase === "object") {
        for (const [k, v] of Object.entries(rawBase as Record<string, unknown>)) {
            if (typeof v === "string" && v) out[k] = v;
        }
    }
    const dirty = new Set(pendingScriptPushes);
    // seed clean legacy entries from their last synced updatedAt; leave dirty ones unset so first sync checks conflicts
    for (const s of scripts) {
        if (!out[s.id] && !dirty.has(s.id) && s.updatedAt) {
            out[s.id] = s.updatedAt;
        }
    }
    return out;
}

function hasPendingServerChanges(cache: ServerCache): boolean {
    return (
        cache.pendingScriptPushes.length > 0 ||
        cache.pendingScriptDeletes.length > 0 ||
        Object.values(cache.pendingVersionPushes).some((list) => list.length > 0) ||
        cache.dirtyShelfIds.length > 0 ||
        cache.pendingShelfDeletes.length > 0
    );
}

function scriptPayloadEquals(a: ScreenplayDto, b: ScreenplayDto): boolean {
    return (
        a.title === b.title &&
        JSON.stringify(a.content) === JSON.stringify(b.content) &&
        JSON.stringify(a.titlePage ?? null) === JSON.stringify(b.titlePage ?? null) &&
        JSON.stringify(a.beatBoard ?? null) === JSON.stringify(b.beatBoard ?? null) &&
        (a.shelfId ?? null) === (b.shelfId ?? null) &&
        (a.category ?? null) === (b.category ?? null)
    );
}

function makeId(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function hasTauri(): boolean {
    return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
}

export function currentWriterSummary(auth: WayditorAuthState = loadAuthState()) {
    if (isServerAuthenticated(auth) && auth.user) {
        return {
            id: auth.user.id,
            username: auth.user.displayName || auth.user.username,
            avatarUrl: null
        };
    }
    return {
        id: "local",
        username: auth.localName || "Writer",
        avatarUrl: null
    };
}

function serverCacheKey(auth: WayditorAuthState): string {
    if (!isServerAuthenticated(auth) || !auth.user) return "";
    return `${auth.serverUrl}::${auth.user.id}`;
}

function readLocalBeatBoard(scriptId: string): BeatColumnDto[] | null {
    const raw = readMigratedStorage(`${BEATBOARD_PREFIX}${scriptId}`, `${LEGACY_BEATBOARD_PREFIX}${scriptId}`);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as BeatColumnDto[]) : null;
    } catch {
        return null;
    }
}

function writeLocalBeatBoard(scriptId: string, board: BeatColumnDto[] | null | undefined): void {
    if (typeof window === "undefined" || !Array.isArray(board)) return;
    try {
        window.localStorage.setItem(`${BEATBOARD_PREFIX}${scriptId}`, JSON.stringify(board));
    } catch {}
}

let memorySnapshot: CombinedStorage | null = null;
const eventListeners = new Map<string, Set<(event: ScreenplayEventDto) => void>>();
const syncStatusListeners = new Set<(status: SyncStatusSnapshot) => void>();
let currentSyncStatus: SyncStatusSnapshot = {
    phase: "local",
    pendingCount: 0,
    conflictCount: 0,
    dataRevision: 0,
    lastSyncedAt: null,
    message: "Local mode"
};
let syncDataRevision = 0;
let lastConflictCount = 0;
let backgroundFlushTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<number> | null = null;
let needsFollowupSync = false;
// monotonic per-script rev prevents an in-flight sync from clobbering newer local edits
const localScriptRevs = new Map<string, number>();

function bumpScriptRev(id: string): number {
    const next = (localScriptRevs.get(id) ?? 0) + 1;
    localScriptRevs.set(id, next);
    return next;
}

function setSyncStatus(next: SyncStatusSnapshot): void {
    currentSyncStatus = next;
    for (const listener of syncStatusListeners) {
        listener(next);
    }
}

export function getSyncStatus(): SyncStatusSnapshot {
    return currentSyncStatus;
}

export function subscribeSyncStatus(listener: (status: SyncStatusSnapshot) => void): () => void {
    syncStatusListeners.add(listener);
    listener(currentSyncStatus);
    return () => {
        syncStatusListeners.delete(listener);
    };
}

function computeStatusSnapshot(auth: WayditorAuthState, cache: ServerCache, overrides?: Partial<SyncStatusSnapshot>): SyncStatusSnapshot {
    if (!isServerAuthenticated(auth)) {
        return {
            phase: "local",
            pendingCount: hasPendingServerChanges(cache) ? cache.pendingScriptPushes.length : 0,
            conflictCount: 0,
            dataRevision: syncDataRevision,
            lastSyncedAt: null,
            message: "Local only",
            ...overrides
        };
    }
    const pendingCount =
        cache.pendingScriptPushes.length +
        cache.pendingScriptDeletes.length +
        cache.dirtyShelfIds.length +
        cache.pendingShelfDeletes.length;
    return {
        phase: "idle",
        pendingCount,
        conflictCount: lastConflictCount,
        dataRevision: syncDataRevision,
        lastSyncedAt: cache.lastSyncedAt,
        message: pendingCount > 0 ? `${pendingCount} pending change(s)` : "Synced",
        ...overrides
    };
}

function emitEvent(event: ScreenplayEventDto, scope: ScreenplayScope = "local") {
    if (scope === "local") return;
    const listeners = eventListeners.get(event.scriptId);
    if (!listeners) return;
    for (const listener of listeners) {
        listener(event);
    }
}

function normalizeScript(raw: any, forcedScope?: ScreenplayScope): ScreenplayDto {
    const scope = forcedScope ?? normalizeScreenplayScope(raw?.scope);
    const ownerUsername = raw?.owner?.username === "Lemniscate55" ? "Writer" : raw?.owner?.username || "Writer";
    const ownerId = raw?.ownerId === "local-writer" ? "local" : raw?.ownerId || "local";
    return {
        id: String(raw.id),
        ownerId,
        owner: { id: ownerId, username: ownerUsername, avatarUrl: raw?.owner?.avatarUrl ?? null },
        title: String(raw.title || "Untitled Screenplay"),
        content: raw.content ?? defaultContent(),
        titlePage: raw.titlePage ?? null,
        beatBoard: raw.beatBoard ?? null,
        shelfId: raw.shelfId ?? null,
        category: raw.category ?? null,
        scope,
        wordCount: Number(raw.wordCount || 0),
        sceneCount: Number(raw.sceneCount || 0),
        createdAt: raw.createdAt || new Date().toISOString(),
        updatedAt: raw.updatedAt || new Date().toISOString()
    };
}

function mergeVersionsRecord(a: Record<string, ScreenplayVersionDto[]>, b: Record<string, ScreenplayVersionDto[]>) {
    const out: Record<string, ScreenplayVersionDto[]> = { ...a };
    for (const [sid, list] of Object.entries(b)) {
        if (!Array.isArray(list)) continue;
        const existing = out[sid] ?? [];
        const seen = new Set(existing.map((v) => v.id));
        out[sid] = [...existing, ...list.filter((v) => !seen.has(v.id))];
    }
    return out;
}

function parseCombinedFromLegacyBlob(parsed: any, auth: WayditorAuthState): CombinedStorage {
    if (parsed && parsed.version === 2 && parsed.personal) {
        const personal: LocalStore = {
            scripts: Array.isArray(parsed.personal.scripts) ? parsed.personal.scripts.map((s: any) => normalizeScript(s, "local")) : [],
            versions: parsed.personal.versions && typeof parsed.personal.versions === "object" ? parsed.personal.versions : {},
            shelves: Array.isArray(parsed.personal.shelves) ? parsed.personal.shelves : []
        };
        const expectedKey = serverCacheKey(auth);
        const rawCache = parsed.serverCache || {};
        const cacheMatches = !expectedKey || !rawCache.cacheKey || rawCache.cacheKey === expectedKey;
        const parsedScripts = cacheMatches && Array.isArray(rawCache.scripts) ? rawCache.scripts.map((s: any) => normalizeScript(s, "server")) : [];
        const parsedPushes = cacheMatches && Array.isArray(rawCache.pendingScriptPushes) ? rawCache.pendingScriptPushes : [];
        const serverCache: ServerCache = cacheMatches
            ? {
                  cacheKey: expectedKey || String(rawCache.cacheKey || ""),
                  scripts: parsedScripts,
                  versions: rawCache.versions && typeof rawCache.versions === "object" ? rawCache.versions : {},
                  shelves: Array.isArray(rawCache.shelves) ? rawCache.shelves : [],
                  baseUpdatedAt: seedBaseUpdatedAt(parsedScripts, parsedPushes, rawCache.baseUpdatedAt),
                  pendingScriptPushes: parsedPushes,
                  pendingScriptDeletes: Array.isArray(rawCache.pendingScriptDeletes) ? rawCache.pendingScriptDeletes : [],
                  pendingVersionPushes:
                      rawCache.pendingVersionPushes && typeof rawCache.pendingVersionPushes === "object"
                          ? rawCache.pendingVersionPushes
                          : {},
                  dirtyShelfIds: Array.isArray(rawCache.dirtyShelfIds) ? rawCache.dirtyShelfIds : [],
                  pendingShelfDeletes: Array.isArray(rawCache.pendingShelfDeletes) ? rawCache.pendingShelfDeletes : [],
                  lastSyncedAt: rawCache.lastSyncedAt || null
              }
            : emptyServerCache(expectedKey);
        return { version: 2, personal, serverCache, migratedLegacy: true };
    }

    // upgrade v1 flat store safely by preserving all prior local drafts under Personal
    const oldScripts = Array.isArray(parsed?.scripts) ? parsed.scripts.map((s: any) => normalizeScript(s, "local")) : [];
    const oldShelves = Array.isArray(parsed?.shelves) ? parsed.shelves : [];
    const oldVersions = parsed?.versions && typeof parsed.versions === "object" ? parsed.versions : {};
    return {
        version: 2,
        personal: { scripts: oldScripts, versions: oldVersions, shelves: oldShelves },
        serverCache: emptyServerCache(serverCacheKey(auth)),
        migratedLegacy: true
    };
}

async function readStorage(): Promise<CombinedStorage> {
    const auth = loadAuthState();
    const expectedKey = serverCacheKey(auth);

    if (memorySnapshot) {
        if (expectedKey && memorySnapshot.serverCache.cacheKey && memorySnapshot.serverCache.cacheKey !== expectedKey) {
            memorySnapshot.serverCache = emptyServerCache(expectedKey);
        } else if (expectedKey && !memorySnapshot.serverCache.cacheKey) {
            memorySnapshot.serverCache.cacheKey = expectedKey;
        }
        return memorySnapshot;
    }

    try {
        if (hasTauri()) {
            const raw = await tauriInvoke<string | null>("wayditor_load_store");
            if (raw) {
                memorySnapshot = parseCombinedFromLegacyBlob(JSON.parse(raw), auth);
                return memorySnapshot;
            }
        } else if (typeof window !== "undefined") {
            const personalRaw = window.localStorage.getItem(PERSONAL_KEY);
            const legacyRaw = window.localStorage.getItem(LEGACY_STORE_KEY);
            const cacheRaw = window.localStorage.getItem(SERVER_CACHE_KEY);

            const personalParsed = personalRaw ? (JSON.parse(personalRaw) as Partial<LocalStore>) : {};
            const legacyParsed = legacyRaw ? (JSON.parse(legacyRaw) as Partial<LocalStore>) : {};
            const cacheParsed = cacheRaw ? (JSON.parse(cacheRaw) as Partial<ServerCache>) : {};

            // fold any orphaned v0.1.4 unauthenticated scripts safely into local personal storage once
            const personalScripts: ScreenplayDto[] = Array.isArray(personalParsed.scripts)
                ? personalParsed.scripts.map((s) => normalizeScript(s, "local"))
                : [];
            const seenPersonalIds = new Set(personalScripts.map((s) => s.id));
            if (Array.isArray(legacyParsed.scripts)) {
                for (const s of legacyParsed.scripts) {
                    if (s?.id && !seenPersonalIds.has(s.id)) {
                        seenPersonalIds.add(s.id);
                        personalScripts.push(normalizeScript(s, "local"));
                    }
                }
            }

            const personalShelves: ScreenplayShelfDto[] = Array.isArray(personalParsed.shelves)
                ? personalParsed.shelves
                : Array.isArray(legacyParsed.shelves)
                  ? legacyParsed.shelves
                  : [];

            const cacheValid = !expectedKey || !cacheParsed.cacheKey || cacheParsed.cacheKey === expectedKey;
            const parsedCacheScripts =
                cacheValid && Array.isArray(cacheParsed.scripts) ? cacheParsed.scripts.map((s) => normalizeScript(s, "server")) : [];
            const parsedCachePushes = cacheValid && Array.isArray(cacheParsed.pendingScriptPushes) ? cacheParsed.pendingScriptPushes : [];
            const serverCache: ServerCache = cacheValid
                ? {
                      cacheKey: expectedKey || String(cacheParsed.cacheKey || ""),
                      scripts: parsedCacheScripts,
                      versions: cacheParsed.versions && typeof cacheParsed.versions === "object" ? cacheParsed.versions : {},
                      shelves: Array.isArray(cacheParsed.shelves) ? cacheParsed.shelves : [],
                      baseUpdatedAt: seedBaseUpdatedAt(parsedCacheScripts, parsedCachePushes, cacheParsed.baseUpdatedAt),
                      pendingScriptPushes: parsedCachePushes,
                      pendingScriptDeletes: Array.isArray(cacheParsed.pendingScriptDeletes) ? cacheParsed.pendingScriptDeletes : [],
                      pendingVersionPushes:
                          cacheParsed.pendingVersionPushes && typeof cacheParsed.pendingVersionPushes === "object"
                              ? cacheParsed.pendingVersionPushes
                              : {},
                      dirtyShelfIds: Array.isArray(cacheParsed.dirtyShelfIds) ? cacheParsed.dirtyShelfIds : [],
                      pendingShelfDeletes: Array.isArray(cacheParsed.pendingShelfDeletes) ? cacheParsed.pendingShelfDeletes : [],
                      lastSyncedAt: cacheParsed.lastSyncedAt || null
                  }
                : emptyServerCache(expectedKey);

            memorySnapshot = {
                version: 2,
                personal: {
                    scripts: personalScripts,
                    versions: mergeVersionsRecord(
                        personalParsed.versions && typeof personalParsed.versions === "object" ? personalParsed.versions : {},
                        legacyParsed.versions && typeof legacyParsed.versions === "object" ? legacyParsed.versions : {}
                    ),
                    shelves: personalShelves
                },
                serverCache,
                migratedLegacy: Boolean(legacyRaw)
            };
            if (legacyRaw) {
                window.localStorage.setItem(PERSONAL_KEY, JSON.stringify(memorySnapshot.personal));
                window.localStorage.removeItem(LEGACY_STORE_KEY);
            }
            return memorySnapshot;
        }
    } catch {
        // fall through to clean empty store if local JSON was corrupted
    }

    memorySnapshot = {
        version: 2,
        personal: emptyLocalStore(),
        serverCache: emptyServerCache(expectedKey),
        migratedLegacy: true
    };
    return memorySnapshot;
}

async function writeStorage(snap: CombinedStorage): Promise<void> {
    memorySnapshot = snap;
    const auth = loadAuthState();
    setSyncStatus(computeStatusSnapshot(auth, snap.serverCache));

    if (hasTauri()) {
        await tauriInvoke("wayditor_save_store", { payload: JSON.stringify(snap) });
        return;
    }
    if (typeof window !== "undefined") {
        window.localStorage.setItem(PERSONAL_KEY, JSON.stringify(snap.personal));
        window.localStorage.setItem(SERVER_CACHE_KEY, JSON.stringify(snap.serverCache));
    }
}

export function resetMemoryCache(): void {
    memorySnapshot = null;
}

function defaultContent(): Record<string, any> {
    return {
        type: "doc",
        content: [{ type: "sceneHeading", content: [] }]
    };
}

function toSummary(s: ScreenplayDto): ScreenplaySummaryDto {
    return {
        id: s.id,
        ownerId: s.ownerId,
        owner: s.owner,
        title: s.title,
        shelfId: s.shelfId,
        category: s.category,
        scope: normalizeScreenplayScope(s.scope),
        wordCount: s.wordCount,
        sceneCount: s.sceneCount,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
    };
}

function markSessionExpired(message = "Session expired - sign in again"): void {
    const cur = loadAuthState();
    saveAuthState({ ...cur, mode: "local", token: "", user: null });
    const pendingCount = memorySnapshot ? memorySnapshot.serverCache.pendingScriptPushes.length : 0;
    setSyncStatus({
        phase: "expired",
        pendingCount,
        conflictCount: lastConflictCount,
        dataRevision: syncDataRevision,
        lastSyncedAt: null,
        message: pendingCount > 0 ? `${message} (${pendingCount} unsynced kept locally)` : message
    });
}

async function authedFetch(auth: WayditorAuthState, path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(authHeaders(auth.token));
    if (init.headers) {
        new Headers(init.headers).forEach((value, key) => {
            headers.set(key, value);
        });
    }
    const res = await fetch(`${auth.serverUrl}${path}`, {
        ...init,
        headers
    });
    if (res.status === 401 || res.status === 403) {
        if (res.status === 401) markSessionExpired();
        throw new Error(res.status === 401 ? "Session expired - sign in again." : "Account disabled or forbidden.");
    }
    return res;
}

function addUnique(list: string[], id: string): string[] {
    return list.includes(id) ? list : [...list, id];
}

function scheduleBackgroundSync(delayMs = 1500): void {
    if (typeof window === "undefined") return;
    const auth = loadAuthState();
    if (!isServerAuthenticated(auth)) return;
    if (syncInFlight) {
        needsFollowupSync = true;
        if (delayMs > 0) return;
    }
    if (backgroundFlushTimer) clearTimeout(backgroundFlushTimer);
    if (delayMs <= 0) {
        backgroundFlushTimer = null;
        void ScriptApiClient.syncWithServer().catch(() => {});
        return;
    }
    backgroundFlushTimer = setTimeout(() => {
        backgroundFlushTimer = null;
        void ScriptApiClient.syncWithServer().catch(() => {});
    }, delayMs);
}

// preserve pending offline edits on 401/sign-out so re-authenticating never drops queued work
subscribeAuthState((auth) => {
    if (memorySnapshot) {
        const expectedKey = serverCacheKey(auth);
        if (!expectedKey) {
            if (!hasPendingServerChanges(memorySnapshot.serverCache)) {
                memorySnapshot.serverCache = emptyServerCache("");
                if (typeof window !== "undefined" && !hasTauri()) {
                    try {
                        window.localStorage.removeItem(SERVER_CACHE_KEY);
                    } catch {}
                }
            }
            setSyncStatus(computeStatusSnapshot(auth, memorySnapshot.serverCache));
        } else if (memorySnapshot.serverCache.cacheKey && memorySnapshot.serverCache.cacheKey !== expectedKey) {
            memorySnapshot.serverCache = emptyServerCache(expectedKey);
            setSyncStatus(computeStatusSnapshot(auth, memorySnapshot.serverCache));
        } else {
            if (!memorySnapshot.serverCache.cacheKey) {
                memorySnapshot.serverCache.cacheKey = expectedKey;
            }
            setSyncStatus(computeStatusSnapshot(auth, memorySnapshot.serverCache));
        }
    } else {
        setSyncStatus({
            phase: isServerAuthenticated(auth) ? "idle" : "local",
            pendingCount: 0,
            conflictCount: lastConflictCount,
            dataRevision: syncDataRevision,
            lastSyncedAt: null,
            message: isServerAuthenticated(auth) ? "Connected" : "Local only"
        });
    }
});

if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
        if (isServerAuthenticated()) {
            void ScriptApiClient.syncWithServer().catch(() => {});
        }
    });
}

export function subscribeToScriptEvents(scriptId: string, onEvent: (event: ScreenplayEventDto) => void): () => void {
    let listeners = eventListeners.get(scriptId);
    if (!listeners) {
        listeners = new Set();
        eventListeners.set(scriptId, listeners);
    }
    listeners.add(onEvent);
    return () => {
        const set = eventListeners.get(scriptId);
        if (!set) return;
        set.delete(onEvent);
        if (set.size === 0) eventListeners.delete(scriptId);
    };
}

export const ScriptApiClient = {
    async listScripts(): Promise<ScreenplaySummaryDto[]> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const combined = isServerAuthenticated(auth)
            ? [...snap.serverCache.scripts, ...snap.personal.scripts]
            : [...snap.personal.scripts];
        return combined
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            .map(toSummary);
    },

    async getScript(id: string): Promise<ScreenplayDto> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const inServer = isServerAuthenticated(auth) ? snap.serverCache.scripts.find((s) => s.id === id) : undefined;
        const found = inServer || snap.personal.scripts.find((s) => s.id === id);
        if (found) return structuredClone(found);

        // fallback fetch direct from server if opening deep link before sync finishes
        if (isServerAuthenticated(auth)) {
            const res = await authedFetch(auth, `/api/scripts/${encodeURIComponent(id)}`);
            if (res.ok) {
                const remote = normalizeScript(await res.json(), "server");
                snap.serverCache.scripts.push(remote);
                snap.serverCache.baseUpdatedAt[remote.id] = remote.updatedAt;
                await writeStorage(snap);
                return structuredClone(remote);
            }
        }
        throw new Error(`Script not found: ${id}`);
    },

    async createScript(input: CreateScreenplayDto): Promise<ScreenplayDto> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const now = new Date().toISOString();
        const requestedScope = normalizeScreenplayScope(input.scope);
        const targetScope: ScreenplayScope = requestedScope === "server" && isServerAuthenticated(auth) ? "server" : "local";
        const owner = currentWriterSummary(auth);

        const created: ScreenplayDto = {
            id: makeId(),
            ownerId: owner.id,
            owner,
            title: (input.title || "Untitled Screenplay").trim() || "Untitled Screenplay",
            content: input.content ?? defaultContent(),
            titlePage: input.titlePage ?? null,
            beatBoard: input.beatBoard ?? null,
            shelfId: input.shelfId ?? null,
            category: input.category ?? null,
            scope: targetScope,
            wordCount: input.wordCount ?? 0,
            sceneCount: input.sceneCount ?? 1,
            createdAt: now,
            updatedAt: now
        };

        if (targetScope === "server") {
            snap.serverCache.scripts.push(created);
            snap.serverCache.versions[created.id] = [];
            snap.serverCache.pendingScriptPushes = addUnique(snap.serverCache.pendingScriptPushes, created.id);
            await writeStorage(snap);
            scheduleBackgroundSync();
        } else {
            snap.personal.scripts.push(created);
            snap.personal.versions[created.id] = [];
            await writeStorage(snap);
        }
        return structuredClone(created);
    },

    async updateScript(id: string, input: UpdateScreenplayDto, options?: { immediate?: boolean }): Promise<ScreenplayDto> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const now = new Date().toISOString();

        const serverIdx = snap.serverCache.scripts.findIndex((s) => s.id === id);
        const personalIdx = snap.personal.scripts.findIndex((s) => s.id === id);

        if (serverIdx === -1 && personalIdx === -1) {
            throw new Error(`Script not found: ${id}`);
        }

        const isCurrentlyServer = serverIdx !== -1;
        const prev = isCurrentlyServer ? snap.serverCache.scripts[serverIdx]! : snap.personal.scripts[personalIdx]!;
        const nextScope: ScreenplayScope = input.scope ? normalizeScreenplayScope(input.scope) : prev.scope ?? "local";
        const finalScope: ScreenplayScope = nextScope === "server" && !isServerAuthenticated(auth) ? "local" : nextScope;

        const updated: ScreenplayDto = {
            ...prev,
            title: input.title !== undefined ? input.title.trim() || prev.title : prev.title,
            content: input.content !== undefined ? input.content : prev.content,
            titlePage: input.titlePage !== undefined ? input.titlePage : prev.titlePage,
            beatBoard: input.beatBoard !== undefined ? input.beatBoard : prev.beatBoard ?? null,
            shelfId: input.shelfId !== undefined ? input.shelfId : prev.shelfId,
            category: input.category !== undefined ? input.category : prev.category,
            scope: finalScope,
            wordCount: input.wordCount !== undefined ? input.wordCount : prev.wordCount,
            sceneCount: input.sceneCount !== undefined ? input.sceneCount : prev.sceneCount,
            updatedAt: now
        };

        if (isCurrentlyServer && finalScope === "server") {
            if (!snap.serverCache.baseUpdatedAt[id] && !snap.serverCache.pendingScriptPushes.includes(id) && prev.updatedAt) {
                snap.serverCache.baseUpdatedAt[id] = prev.updatedAt;
            }
            snap.serverCache.scripts[serverIdx] = updated;
            snap.serverCache.pendingScriptPushes = addUnique(snap.serverCache.pendingScriptPushes, id);
        } else if (!isCurrentlyServer && finalScope === "local") {
            snap.personal.scripts[personalIdx] = updated;
        } else if (!isCurrentlyServer && finalScope === "server") {
            // promoted from local to server space
            snap.personal.scripts.splice(personalIdx, 1);
            const movedVersions = snap.personal.versions[id] ?? [];
            Reflect.deleteProperty(snap.personal.versions, id);
            snap.serverCache.scripts.push(updated);
            snap.serverCache.versions[id] = [...(snap.serverCache.versions[id] ?? []), ...movedVersions];
            if (movedVersions.length > 0) {
                const existingPending = snap.serverCache.pendingVersionPushes[id] ?? [];
                let nextPending = existingPending;
                for (const v of movedVersions) nextPending = addUnique(nextPending, v.id);
                snap.serverCache.pendingVersionPushes[id] = nextPending;
            }
            snap.serverCache.pendingScriptPushes = addUnique(snap.serverCache.pendingScriptPushes, id);
        } else {
            // moved from server back to local only
            snap.serverCache.scripts.splice(serverIdx, 1);
            const movedVersions = snap.serverCache.versions[id] ?? [];
            Reflect.deleteProperty(snap.serverCache.versions, id);
            Reflect.deleteProperty(snap.serverCache.baseUpdatedAt, id);
            snap.personal.scripts.push({ ...updated, ownerId: "local" });
            snap.personal.versions[id] = [...(snap.personal.versions[id] ?? []), ...movedVersions];
            snap.serverCache.pendingScriptPushes = snap.serverCache.pendingScriptPushes.filter((pid) => pid !== id);
            snap.serverCache.pendingScriptDeletes = addUnique(snap.serverCache.pendingScriptDeletes, id);
        }
        bumpScriptRev(id);

        await writeStorage(snap);
        if (finalScope === "server" || (isCurrentlyServer && finalScope === "local")) {
            scheduleBackgroundSync(options?.immediate ? 0 : 1500);
        }
        emitEvent(
            {
                type: "script.updated",
                scriptId: id,
                userId: updated.ownerId,
                source: "local",
                updatedAt: now,
                title: updated.title,
                wordCount: updated.wordCount,
                sceneCount: updated.sceneCount
            },
            finalScope
        );
        return structuredClone(updated);
    },

    async deleteScript(id: string): Promise<void> {
        const snap = await readStorage();
        const wasServer = snap.serverCache.scripts.some((s) => s.id === id);
        snap.serverCache.scripts = snap.serverCache.scripts.filter((s) => s.id !== id);
        Reflect.deleteProperty(snap.serverCache.versions, id);
        Reflect.deleteProperty(snap.serverCache.baseUpdatedAt, id);
        Reflect.deleteProperty(snap.serverCache.pendingVersionPushes, id);
        snap.serverCache.pendingScriptPushes = snap.serverCache.pendingScriptPushes.filter((pid) => pid !== id);
        if (wasServer) {
            snap.serverCache.pendingScriptDeletes = addUnique(snap.serverCache.pendingScriptDeletes, id);
        }

        snap.personal.scripts = snap.personal.scripts.filter((s) => s.id !== id);
        Reflect.deleteProperty(snap.personal.versions, id);
        await writeStorage(snap);
        if (wasServer) scheduleBackgroundSync();
    },

    async duplicateScript(id: string, targetScope?: ScreenplayScope): Promise<ScreenplayDto> {
        const source = await this.getScript(id);
        return this.createScript({
            title: `${source.title} (Copy)`,
            content: structuredClone(source.content),
            titlePage: source.titlePage ? structuredClone(source.titlePage) : null,
            beatBoard: source.beatBoard ? structuredClone(source.beatBoard) : null,
            shelfId: source.shelfId,
            category: source.category,
            scope: targetScope ?? source.scope ?? "local",
            wordCount: source.wordCount,
            sceneCount: source.sceneCount
        });
    },

    async saveLocalCopy(id: string): Promise<ScreenplayDto> {
        return this.duplicateScript(id, "local");
    },

    // push or copy a local personal script into the signed-in account's server space
    async syncLocalScriptToServer(id: string, options: { move?: boolean } = {}): Promise<ScreenplayDto> {
        const auth = loadAuthState();
        if (!isServerAuthenticated(auth)) {
            throw new Error("Sign in to Server Mode first.");
        }
        const snap = await readStorage();
        const localScript = snap.personal.scripts.find((s) => s.id === id);
        if (!localScript) {
            throw new Error("Local script not found.");
        }

        // ensure any personal shelf referenced by this script exists in server cache too
        if (localScript.shelfId && !snap.serverCache.shelves.some((sh) => sh.id === localScript.shelfId)) {
            const localShelf = snap.personal.shelves.find((sh) => sh.id === localScript.shelfId);
            if (localShelf) {
                snap.serverCache.shelves.push({
                    ...localShelf,
                    userId: auth.user!.id
                });
                await writeStorage(snap);
            }
        }

        let target: ScreenplayDto;
        if (options.move === false) {
            const localBoard = readLocalBeatBoard(id) ?? localScript.beatBoard ?? null;
            target = await this.createScript({
                title: localScript.title,
                content: structuredClone(localScript.content),
                titlePage: localScript.titlePage ? structuredClone(localScript.titlePage) : null,
                beatBoard: localBoard ? structuredClone(localBoard) : null,
                shelfId: localScript.shelfId,
                category: localScript.category,
                scope: "server",
                wordCount: localScript.wordCount,
                sceneCount: localScript.sceneCount
            });
            if (Array.isArray(localBoard)) writeLocalBeatBoard(target.id, localBoard);
        } else {
            target = await this.updateScript(id, { scope: "server" });
        }
        await this.syncWithServer();
        return target;
    },

    async syncAllLocalToServer(options: { move?: boolean } = {}): Promise<number> {
        const auth = loadAuthState();
        if (!isServerAuthenticated(auth)) {
            throw new Error("Sign in to Server Mode first.");
        }
        const snap = await readStorage();
        const ids = snap.personal.scripts.map((s) => s.id);
        let movedCount = 0;
        for (const id of ids) {
            await this.syncLocalScriptToServer(id, options);
            movedCount++;
        }
        return movedCount;
    },

    async syncBeatBoardIfSynced(scriptId: string | undefined, columns: BeatColumnDto[]): Promise<void> {
        if (!scriptId) return;
        const snap = await readStorage();
        const idx = snap.serverCache.scripts.findIndex((s) => s.id === scriptId);
        if (idx === -1) return;
        const now = new Date().toISOString();
        snap.serverCache.scripts[idx] = { ...snap.serverCache.scripts[idx]!, beatBoard: columns, updatedAt: now };
        snap.serverCache.pendingScriptPushes = addUnique(snap.serverCache.pendingScriptPushes, scriptId);
        bumpScriptRev(scriptId);
        await writeStorage(snap);
        scheduleBackgroundSync();
    },

    hasPendingPush(id: string): boolean {
        if (!memorySnapshot) return false;
        return memorySnapshot.serverCache.pendingScriptPushes.includes(id);
    },

    async syncWithServer(): Promise<number> {
        if (syncInFlight) return syncInFlight;
        syncInFlight = this._runSync().finally(() => {
            syncInFlight = null;
            if (needsFollowupSync) {
                needsFollowupSync = false;
                scheduleBackgroundSync(300);
            }
        });
        return syncInFlight;
    },

    async _flushVersionQueue(auth: WayditorAuthState, cache: ServerCache, scriptId: string): Promise<void> {
        const queuedVerIds = cache.pendingVersionPushes[scriptId] ?? [];
        if (queuedVerIds.length === 0) return;
        const queuedSet = new Set(queuedVerIds);
        const sentVerIds = new Set<string>();
        const remainingVerIds = new Set<string>(queuedVerIds);
        for (const v of cache.versions[scriptId] ?? []) {
            if (!queuedSet.has(v.id)) continue;
            const vRes = await authedFetch(auth, `/api/scripts/${encodeURIComponent(scriptId)}/versions`, {
                method: "POST",
                body: JSON.stringify(v)
            }).catch(() => null);
            if (vRes?.ok) {
                sentVerIds.add(v.id);
                remainingVerIds.delete(v.id);
            }
        }
        const liveQueued = cache.pendingVersionPushes[scriptId] ?? [];
        const nextQueued = liveQueued.filter((vid) => remainingVerIds.has(vid) || !sentVerIds.has(vid));
        if (nextQueued.length > 0) {
            cache.pendingVersionPushes[scriptId] = nextQueued;
        } else {
            Reflect.deleteProperty(cache.pendingVersionPushes, scriptId);
        }
    },

    async _fetchRemoteScript(auth: WayditorAuthState, id: string): Promise<ScreenplayDto | null> {
        const res = await authedFetch(auth, `/api/scripts/${encodeURIComponent(id)}`);
        if (res.status === 404) return null;
        if (!res.ok) {
            throw new Error(`Fetch failed for script ${id} (HTTP ${res.status}).`);
        }
        return normalizeScript(await res.json(), "server");
    },

    async _preserveConflict(
        auth: WayditorAuthState,
        cache: ServerCache,
        local: ScreenplayDto,
        remote: ScreenplayDto,
        editedDuringSync: boolean
    ): Promise<void> {
        const owner = currentWriterSummary(auth);
        const now = new Date().toISOString();
        const backupLabel = `Conflict backup (local ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
        const backupVersion: ScreenplayVersionDto = {
            id: makeId(),
            screenplayId: local.id,
            userId: owner.id,
            user: owner,
            name: backupLabel,
            content: structuredClone(local.content),
            wordCount: local.wordCount,
            sceneCount: local.sceneCount,
            createdAt: now
        };
        const existingVers = cache.versions[local.id] ?? [];
        existingVers.unshift(backupVersion);
        cache.versions[local.id] = existingVers;
        cache.pendingVersionPushes[local.id] = addUnique(cache.pendingVersionPushes[local.id] ?? [], backupVersion.id);
        await this._flushVersionQueue(auth, cache, local.id);

        cache.baseUpdatedAt[remote.id] = remote.updatedAt;
        if (!editedDuringSync) {
            const liveIdx = cache.scripts.findIndex((s) => s.id === local.id);
            if (liveIdx !== -1) cache.scripts[liveIdx] = remote;
            if (Array.isArray(remote.beatBoard)) {
                writeLocalBeatBoard(remote.id, remote.beatBoard);
            }
            emitEvent(
                {
                    type: "script.updated",
                    scriptId: remote.id,
                    userId: remote.ownerId,
                    source: "remote",
                    updatedAt: remote.updatedAt,
                    title: remote.title,
                    content: remote.content,
                    titlePage: remote.titlePage,
                    wordCount: remote.wordCount,
                    sceneCount: remote.sceneCount
                },
                "server"
            );
        }
        emitEvent(
            {
                type: "script.version_created",
                scriptId: local.id,
                versionId: backupVersion.id,
                name: backupVersion.name,
                userId: owner.id,
                source: "remote",
                occurredAt: now
            },
            "server"
        );
    },

    async _runSync(): Promise<number> {
        const auth = loadAuthState();
        if (!isServerAuthenticated(auth)) {
            throw new Error("Sign in to a server account first.");
        }
        if (backgroundFlushTimer) {
            clearTimeout(backgroundFlushTimer);
            backgroundFlushTimer = null;
        }
        const snap = await readStorage();
        const cache = snap.serverCache;
        setSyncStatus(computeStatusSnapshot(auth, cache, { phase: "syncing", message: "Syncing..." }));

        try {
            let changedRemote = false;
            let conflictCount = 0;

            // 1. flush pending deletions before pulling so deleted items don't resurrect
            const remainingDelScripts: string[] = [];
            for (const sid of cache.pendingScriptDeletes) {
                const res = await authedFetch(auth, `/api/scripts/${encodeURIComponent(sid)}`, { method: "DELETE" });
                if (!res.ok && res.status !== 404) {
                    remainingDelScripts.push(sid);
                }
            }
            cache.pendingScriptDeletes = remainingDelScripts;

            const remainingDelShelves: string[] = [];
            for (const shId of cache.pendingShelfDeletes) {
                const res = await authedFetch(auth, `/api/shelves/${encodeURIComponent(shId)}`, { method: "DELETE" });
                if (!res.ok && res.status !== 404) {
                    remainingDelShelves.push(shId);
                }
            }
            cache.pendingShelfDeletes = remainingDelShelves;

            // 2. sync shelves for this user
            const remoteShelvesRes = await authedFetch(auth, "/api/shelves");
            if (!remoteShelvesRes.ok) {
                throw new Error(`Shelf sync failed (HTTP ${remoteShelvesRes.status}).`);
            }
            const remoteShelves = (await remoteShelvesRes.json()) as ScreenplayShelfDto[];
            const prevShelfJson = JSON.stringify(cache.shelves);
            const deletedShelfSet = new Set(cache.pendingShelfDeletes);
            const dirtyShelfSet = new Set(cache.dirtyShelfIds);
            const mergedShelvesMap = new Map<string, ScreenplayShelfDto>();
            const remainingDirtyShelves: string[] = [];
            for (const sh of remoteShelves) {
                if (!deletedShelfSet.has(sh.id)) mergedShelvesMap.set(sh.id, sh);
            }
            for (const sh of cache.shelves) {
                if (deletedShelfSet.has(sh.id)) continue;
                const needsPush = dirtyShelfSet.has(sh.id) || !mergedShelvesMap.has(sh.id);
                if (!needsPush) continue;
                const pushRes = await authedFetch(auth, "/api/shelves", {
                    method: "POST",
                    body: JSON.stringify(sh)
                });
                if (pushRes.ok) {
                    const savedSh = (await pushRes.json()) as ScreenplayShelfDto;
                    mergedShelvesMap.set(savedSh.id, savedSh);
                } else {
                    mergedShelvesMap.set(sh.id, sh);
                    remainingDirtyShelves.push(sh.id);
                }
            }
            cache.shelves = Array.from(mergedShelvesMap.values());
            cache.dirtyShelfIds = remainingDirtyShelves;
            if (JSON.stringify(cache.shelves) !== prevShelfJson) changedRemote = true;

            // 3. fetch lightweight summaries first so unchanged megascripts are skipped
            const remoteRes = await authedFetch(auth, "/api/scripts?full=0");
            if (!remoteRes.ok) {
                throw new Error(`Sync fetch failed (HTTP ${remoteRes.status}).`);
            }
            const remoteSummaries = (await remoteRes.json()) as ScreenplaySummaryDto[];
            const remoteMap = new Map(remoteSummaries.map((s) => [s.id, s]));
            const dirtySet = new Set(cache.pendingScriptPushes);
            const remainingPushes: string[] = [];
            const clearedPushIds = new Set<string>();
            const localSnapshot = [...cache.scripts];
            let syncedCount = 0;

            for (const local of localSnapshot) {
                const snapRev = localScriptRevs.get(local.id) ?? 0;
                const remoteSummary = remoteMap.get(local.id);
                const localBoard = readLocalBeatBoard(local.id) ?? local.beatBoard ?? null;
                const localPayload = localBoard !== null ? { ...local, beatBoard: localBoard } : local;
                const isDirty = dirtySet.has(local.id);
                const baseUpdatedAt = cache.baseUpdatedAt[local.id] || "";

                if (!remoteSummary) {
                    const bodyStr = JSON.stringify(localPayload);
                    const pushRes = await authedFetch(auth, "/api/scripts", {
                        method: "POST",
                        body: bodyStr,
                        keepalive: bodyStr.length < 60_000
                    });
                    if (!pushRes.ok) {
                        remainingPushes.push(local.id);
                        throw new Error(`Push failed for "${local.title}" (HTTP ${pushRes.status}).`);
                    }
                    const saved = normalizeScript(await pushRes.json(), "server");
                    cache.baseUpdatedAt[local.id] = saved.updatedAt;
                    await this._flushVersionQueue(auth, cache, local.id);
                    const liveIdx = cache.scripts.findIndex((s) => s.id === local.id);
                    const editedDuringSync = (localScriptRevs.get(local.id) ?? 0) !== snapRev;
                    if (editedDuringSync) {
                        remainingPushes.push(local.id);
                        needsFollowupSync = true;
                    } else if (liveIdx !== -1) {
                        cache.scripts[liveIdx] = saved;
                        clearedPushIds.add(local.id);
                        if (Array.isArray(saved.beatBoard)) writeLocalBeatBoard(saved.id, saved.beatBoard);
                    } else {
                        clearedPushIds.add(local.id);
                    }
                    syncedCount++;
                } else if (!isDirty) {
                    const metaChanged =
                        remoteSummary.updatedAt !== local.updatedAt ||
                        remoteSummary.title !== local.title ||
                        (remoteSummary.shelfId ?? null) !== (local.shelfId ?? null) ||
                        (remoteSummary.category ?? null) !== (local.category ?? null);
                    if (metaChanged) {
                        const remote = await this._fetchRemoteScript(auth, local.id);
                        const liveIdx = cache.scripts.findIndex((s) => s.id === local.id);
                        const editedDuringSync =
                            (localScriptRevs.get(local.id) ?? 0) !== snapRev || cache.pendingScriptPushes.includes(local.id);
                        if (remote && !editedDuringSync && liveIdx !== -1) {
                            cache.scripts[liveIdx] = remote;
                            cache.baseUpdatedAt[remote.id] = remote.updatedAt;
                            if (Array.isArray(remote.beatBoard)) writeLocalBeatBoard(remote.id, remote.beatBoard);
                            changedRemote = true;
                            emitEvent(
                                {
                                    type: "script.updated",
                                    scriptId: remote.id,
                                    userId: remote.ownerId,
                                    source: "remote",
                                    updatedAt: remote.updatedAt,
                                    title: remote.title,
                                    content: remote.content,
                                    titlePage: remote.titlePage,
                                    wordCount: remote.wordCount,
                                    sceneCount: remote.sceneCount
                                },
                                "server"
                            );
                        }
                    } else {
                        cache.baseUpdatedAt[local.id] = remoteSummary.updatedAt;
                    }
                    await this._flushVersionQueue(auth, cache, local.id);
                    syncedCount++;
                } else {
                    const remote = await this._fetchRemoteScript(auth, local.id);
                    const editedDuringSync = (localScriptRevs.get(local.id) ?? 0) !== snapRev;

                    if (remote && scriptPayloadEquals(localPayload, remote)) {
                        cache.baseUpdatedAt[remote.id] = remote.updatedAt;
                        await this._flushVersionQueue(auth, cache, local.id);
                        if (editedDuringSync) {
                            remainingPushes.push(local.id);
                            needsFollowupSync = true;
                        } else {
                            const liveIdx = cache.scripts.findIndex((s) => s.id === local.id);
                            if (liveIdx !== -1) cache.scripts[liveIdx] = remote;
                            clearedPushIds.add(local.id);
                        }
                    } else if (remote && (!baseUpdatedAt || remote.updatedAt !== baseUpdatedAt)) {
                        // another device updated this script (or legacy dirty entry has no base): preserve local in version history and adopt remote
                        await this._preserveConflict(auth, cache, localPayload, remote, editedDuringSync);
                        conflictCount++;
                        changedRemote = true;
                        if (editedDuringSync) {
                            remainingPushes.push(local.id);
                            needsFollowupSync = true;
                        } else {
                            clearedPushIds.add(local.id);
                        }
                    } else {
                        const bodyObj = baseUpdatedAt ? { ...localPayload, expectedUpdatedAt: baseUpdatedAt } : localPayload;
                        const bodyStr = JSON.stringify(bodyObj);
                        const pushRes = await authedFetch(auth, "/api/scripts", {
                            method: "POST",
                            body: bodyStr,
                            keepalive: bodyStr.length < 60_000
                        });
                        if (pushRes.status === 409) {
                            const errBody = (await pushRes.json().catch(() => null)) as { serverScript?: unknown } | null;
                            const conflictRemote = errBody?.serverScript
                                ? normalizeScript(errBody.serverScript, "server")
                                : await this._fetchRemoteScript(auth, local.id);
                            if (conflictRemote) {
                                const stillEdited = (localScriptRevs.get(local.id) ?? 0) !== snapRev;
                                await this._preserveConflict(auth, cache, localPayload, conflictRemote, stillEdited);
                                conflictCount++;
                                changedRemote = true;
                                if (stillEdited) {
                                    remainingPushes.push(local.id);
                                    needsFollowupSync = true;
                                } else {
                                    clearedPushIds.add(local.id);
                                }
                            } else {
                                remainingPushes.push(local.id);
                            }
                        } else if (!pushRes.ok) {
                            remainingPushes.push(local.id);
                            throw new Error(`Push failed for "${local.title}" (HTTP ${pushRes.status}).`);
                        } else {
                            const saved = normalizeScript(await pushRes.json(), "server");
                            // always advance baseUpdatedAt to server's new timestamp so a followup edit does not self-conflict
                            cache.baseUpdatedAt[local.id] = saved.updatedAt;
                            await this._flushVersionQueue(auth, cache, local.id);
                            const liveIdx = cache.scripts.findIndex((s) => s.id === local.id);
                            const postEdited = (localScriptRevs.get(local.id) ?? 0) !== snapRev;
                            if (postEdited) {
                                remainingPushes.push(local.id);
                                needsFollowupSync = true;
                            } else if (liveIdx !== -1) {
                                cache.scripts[liveIdx] = saved;
                                clearedPushIds.add(local.id);
                                if (Array.isArray(saved.beatBoard)) writeLocalBeatBoard(saved.id, saved.beatBoard);
                            } else {
                                clearedPushIds.add(local.id);
                            }
                        }
                    }
                    syncedCount++;
                }
                remoteMap.delete(local.id);
            }

            // 4. pull remaining scripts belonging to this account that aren't cached locally yet
            const deletedScriptSet = new Set(cache.pendingScriptDeletes);
            for (const remoteSummary of remoteMap.values()) {
                if (deletedScriptSet.has(remoteSummary.id)) continue;
                if (!cache.scripts.some((s) => s.id === remoteSummary.id)) {
                    const remote = await this._fetchRemoteScript(auth, remoteSummary.id);
                    if (!remote) continue;
                    if (!cache.scripts.some((s) => s.id === remote.id)) {
                        cache.scripts.push(remote);
                        cache.baseUpdatedAt[remote.id] = remote.updatedAt;
                        cache.versions[remote.id] = cache.versions[remote.id] ?? [];
                        if (Array.isArray(remote.beatBoard)) writeLocalBeatBoard(remote.id, remote.beatBoard);
                        changedRemote = true;
                        syncedCount++;
                    }
                }
            }

            // only clear ids that were cleanly pushed without newer edits arriving mid-sync
            cache.pendingScriptPushes = cache.pendingScriptPushes.filter(
                (id) => remainingPushes.includes(id) || !clearedPushIds.has(id)
            );
            for (const id of remainingPushes) {
                if (!cache.pendingScriptPushes.includes(id)) {
                    cache.pendingScriptPushes.push(id);
                }
            }
            cache.lastSyncedAt = new Date().toISOString();
            if (changedRemote || conflictCount > 0) syncDataRevision += 1;
            lastConflictCount = conflictCount;
            await writeStorage(snap);
            setSyncStatus(
                computeStatusSnapshot(auth, cache, {
                    phase: "idle",
                    conflictCount,
                    dataRevision: syncDataRevision,
                    message:
                        conflictCount > 0
                            ? `Conflict preserved in Version History (${conflictCount})`
                            : cache.pendingScriptPushes.length > 0
                              ? `${cache.pendingScriptPushes.length} pending change(s)`
                              : "Synced"
                })
            );
            return syncedCount;
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Sync failed.";
            const latestAuth = loadAuthState();
            if (isServerAuthenticated(latestAuth)) {
                setSyncStatus(computeStatusSnapshot(latestAuth, cache, { phase: "error", message: msg }));
            }
            throw err;
        }
    },

    async listVersions(scriptId: string): Promise<ScreenplayVersionDto[]> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const isServerScript = snap.serverCache.scripts.some((s) => s.id === scriptId);
        if (isServerScript && isServerAuthenticated(auth)) {
            try {
                const res = await authedFetch(auth, `/api/scripts/${encodeURIComponent(scriptId)}/versions`);
                if (res.ok) {
                    const remoteVersions = (await res.json()) as ScreenplayVersionDto[];
                    snap.serverCache.versions[scriptId] = remoteVersions;
                    await writeStorage(snap);
                    return structuredClone(remoteVersions);
                }
            } catch {}
            return structuredClone(snap.serverCache.versions[scriptId] ?? []);
        }
        return structuredClone(snap.personal.versions[scriptId] ?? snap.serverCache.versions[scriptId] ?? []);
    },

    async createVersion(scriptId: string, input: CreateScreenplayVersionDto): Promise<ScreenplayVersionDto> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const owner = currentWriterSummary(auth);
        const now = new Date().toISOString();
        const version: ScreenplayVersionDto = {
            id: makeId(),
            screenplayId: scriptId,
            userId: owner.id,
            user: owner,
            name: input.name.trim() || `Snapshot ${new Date().toLocaleString()}`,
            content: structuredClone(input.content),
            wordCount: input.wordCount ?? 0,
            sceneCount: input.sceneCount ?? 0,
            createdAt: now
        };
        const isServerScript = snap.serverCache.scripts.some((s) => s.id === scriptId);
        if (isServerScript) {
            const list = snap.serverCache.versions[scriptId] ?? [];
            list.unshift(version);
            snap.serverCache.versions[scriptId] = list;
            await writeStorage(snap);
            if (isServerAuthenticated(auth)) {
                const vRes = await authedFetch(auth, `/api/scripts/${encodeURIComponent(scriptId)}/versions`, {
                    method: "POST",
                    body: JSON.stringify(version)
                }).catch(() => null);
                if (!vRes?.ok) {
                    snap.serverCache.pendingVersionPushes[scriptId] = addUnique(
                        snap.serverCache.pendingVersionPushes[scriptId] ?? [],
                        version.id
                    );
                    await writeStorage(snap);
                }
            } else {
                snap.serverCache.pendingVersionPushes[scriptId] = addUnique(
                    snap.serverCache.pendingVersionPushes[scriptId] ?? [],
                    version.id
                );
                await writeStorage(snap);
            }
            emitEvent(
                {
                    type: "script.version_created",
                    scriptId,
                    versionId: version.id,
                    name: version.name,
                    userId: owner.id,
                    occurredAt: now
                },
                "server"
            );
        } else {
            const list = snap.personal.versions[scriptId] ?? [];
            list.unshift(version);
            snap.personal.versions[scriptId] = list;
            await writeStorage(snap);
        }
        return structuredClone(version);
    },

    async restoreVersion(scriptId: string, versionId: string): Promise<ScreenplayDto> {
        const snap = await readStorage();
        const versions = snap.serverCache.versions[scriptId] ?? snap.personal.versions[scriptId] ?? [];
        const version = versions.find((v) => v.id === versionId);
        if (!version) throw new Error(`Version not found: ${versionId}`);
        return this.updateScript(scriptId, {
            content: structuredClone(version.content),
            wordCount: version.wordCount,
            sceneCount: version.sceneCount
        });
    },

    async listShelves(): Promise<ScreenplayShelfDto[]> {
        const auth = loadAuthState();
        const snap = await readStorage();
        if (!isServerAuthenticated(auth)) {
            return structuredClone(snap.personal.shelves);
        }
        const byId = new Map<string, ScreenplayShelfDto>();
        for (const sh of snap.serverCache.shelves) byId.set(sh.id, sh);
        for (const sh of snap.personal.shelves) {
            if (!byId.has(sh.id)) byId.set(sh.id, sh);
        }
        return structuredClone(Array.from(byId.values()));
    },

    async createShelf(input: CreateScreenplayShelfDto): Promise<ScreenplayShelfDto> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const name = input.name.trim() || "Untitled Shelf";
        const owner = currentWriterSummary(auth);
        const shelf: ScreenplayShelfDto = {
            id: makeId(),
            userId: owner.id,
            name,
            createdAt: new Date().toISOString()
        };
        if (isServerAuthenticated(auth)) {
            snap.serverCache.shelves.push(shelf);
            snap.serverCache.dirtyShelfIds = addUnique(snap.serverCache.dirtyShelfIds, shelf.id);
            await writeStorage(snap);
            scheduleBackgroundSync();
        } else {
            snap.personal.shelves.push(shelf);
            await writeStorage(snap);
        }
        return structuredClone(shelf);
    },

    async renameShelf(id: string, name: string): Promise<void> {
        const clean = name.trim();
        if (!clean) return;
        const auth = loadAuthState();
        const snap = await readStorage();
        let touchedServer = false;
        snap.serverCache.shelves = snap.serverCache.shelves.map((sh) => {
            if (sh.id === id) {
                touchedServer = true;
                return { ...sh, name: clean };
            }
            return sh;
        });
        if (touchedServer) {
            snap.serverCache.dirtyShelfIds = addUnique(snap.serverCache.dirtyShelfIds, id);
        }
        snap.personal.shelves = snap.personal.shelves.map((sh) => (sh.id === id ? { ...sh, name: clean } : sh));
        await writeStorage(snap);
        if (touchedServer && isServerAuthenticated(auth)) {
            const res = await authedFetch(auth, `/api/shelves/${encodeURIComponent(id)}`, {
                method: "PATCH",
                body: JSON.stringify({ name: clean })
            }).catch(() => null);
            if (res?.ok) {
                snap.serverCache.dirtyShelfIds = snap.serverCache.dirtyShelfIds.filter((sid) => sid !== id);
                await writeStorage(snap);
            }
        }
    },

    async deleteShelf(id: string): Promise<void> {
        const auth = loadAuthState();
        const snap = await readStorage();
        const wasServer = snap.serverCache.shelves.some((sh) => sh.id === id);
        snap.serverCache.shelves = snap.serverCache.shelves.filter((sh) => sh.id !== id);
        snap.serverCache.scripts = snap.serverCache.scripts.map((s) => (s.shelfId === id ? { ...s, shelfId: null } : s));
        if (wasServer) {
            snap.serverCache.pendingShelfDeletes = addUnique(snap.serverCache.pendingShelfDeletes, id);
        }
        snap.personal.shelves = snap.personal.shelves.filter((sh) => sh.id !== id);
        snap.personal.scripts = snap.personal.scripts.map((s) => (s.shelfId === id ? { ...s, shelfId: null } : s));
        await writeStorage(snap);
        if (wasServer && isServerAuthenticated(auth)) scheduleBackgroundSync();
    }
};
