import type {
    AddScreenplayCollaboratorDto,
    BeatColumnDto,
    CreateScreenplayDto,
    CreateScreenplayShelfDto,
    CreateScreenplayVersionDto,
    ScreenplayCollaboratorDto,
    ScreenplayDto,
    ScreenplayEventDto,
    ScreenplayScope,
    ScreenplayShelfDto,
    ScreenplaySummaryDto,
    ScreenplayVersionDto,
    UpdateScreenplayDto
} from "@/contracts/screenplay";

import { loadSyncConfig, syncHeaders } from "@/lib/sync";

const BEATBOARD_PREFIX = "stairway_beatboard_";

function readLocalBeatBoard(scriptId: string): BeatColumnDto[] | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = window.localStorage.getItem(`${BEATBOARD_PREFIX}${scriptId}`);
        if (!raw) return null;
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

// hard isolation: personal scripts live in a separate device-only store key
// and never emit sync events or hit remote endpoints
const STORE_KEY = "wayditor_store_v1";
const PERSONAL_KEY = "wayditor_personal_store_v1";
const LOCAL_USER = { id: "local-writer", username: "Lemniscate55", avatarUrl: null };

interface LocalStore {
    scripts: ScreenplayDto[];
    versions: Record<string, ScreenplayVersionDto[]>;
    shelves: ScreenplayShelfDto[];
}

function emptyStore(): LocalStore {
    return { scripts: [], versions: {}, shelves: [] };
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

let memoryStore: LocalStore | null = null;
const eventListeners = new Map<string, Set<(event: ScreenplayEventDto) => void>>();

function emitEvent(event: ScreenplayEventDto, scope: ScreenplayScope = "local") {
    // never broadcast personal scripts over collaboration/sync channels
    if (scope === "local") return;
    const listeners = eventListeners.get(event.scriptId);
    if (!listeners) return;
    for (const listener of listeners) {
        listener(event);
    }
}

async function readStore(): Promise<LocalStore> {
    if (memoryStore) return memoryStore;
    try {
        if (hasTauri()) {
            const raw = await tauriInvoke<string | null>("wayditor_load_store");
            if (raw) {
                const parsed = JSON.parse(raw) as Partial<LocalStore>;
                memoryStore = {
                    scripts: Array.isArray(parsed.scripts)
                        ? parsed.scripts.map((s) => ({ ...s, scope: s.scope ?? "local" }))
                        : [],
                    versions: parsed.versions && typeof parsed.versions === "object" ? parsed.versions : {},
                    shelves: Array.isArray(parsed.shelves) ? parsed.shelves : []
                };
                return memoryStore;
            }
        } else if (typeof window !== "undefined") {
            const studioRaw = window.localStorage.getItem(STORE_KEY);
            const personalRaw = window.localStorage.getItem(PERSONAL_KEY);
            const studioParsed = studioRaw ? (JSON.parse(studioRaw) as Partial<LocalStore>) : {};
            const personalParsed = personalRaw ? (JSON.parse(personalRaw) as Partial<LocalStore>) : {};
            const mergedScripts: ScreenplayDto[] = [
                ...(Array.isArray(studioParsed.scripts)
                    ? studioParsed.scripts.map((s) => ({ ...s, scope: s.scope ?? ("studio" as const) }))
                    : []),
                ...(Array.isArray(personalParsed.scripts)
                    ? personalParsed.scripts.map((s) => ({ ...s, scope: "local" as const }))
                    : [])
            ];
            memoryStore = {
                scripts: mergedScripts,
                versions: {
                    ...(studioParsed.versions && typeof studioParsed.versions === "object" ? studioParsed.versions : {}),
                    ...(personalParsed.versions && typeof personalParsed.versions === "object" ? personalParsed.versions : {})
                },
                shelves: Array.isArray(studioParsed.shelves)
                    ? studioParsed.shelves
                    : Array.isArray(personalParsed.shelves)
                      ? personalParsed.shelves
                      : []
            };
            return memoryStore;
        }
    } catch {
        // fall through to clean empty store if local file was corrupted
    }
    memoryStore = emptyStore();
    return memoryStore;
}

async function writeStore(store: LocalStore): Promise<void> {
    memoryStore = store;
    if (hasTauri()) {
        await tauriInvoke("wayditor_save_store", { payload: JSON.stringify(store) });
        return;
    }
    if (typeof window !== "undefined") {
        const personalIds = new Set(store.scripts.filter((s) => (s.scope ?? "local") === "local").map((s) => s.id));
        const personalStore: LocalStore = {
            scripts: store.scripts.filter((s) => personalIds.has(s.id)),
            versions: Object.fromEntries(Object.entries(store.versions).filter(([id]) => personalIds.has(id))),
            shelves: store.shelves
        };
        const studioStore: LocalStore = {
            scripts: store.scripts.filter((s) => !personalIds.has(s.id)),
            versions: Object.fromEntries(Object.entries(store.versions).filter(([id]) => !personalIds.has(id))),
            shelves: store.shelves
        };
        window.localStorage.setItem(PERSONAL_KEY, JSON.stringify(personalStore));
        window.localStorage.setItem(STORE_KEY, JSON.stringify(studioStore));
    }
}

function toSummary(s: ScreenplayDto): ScreenplaySummaryDto {
    return {
        id: s.id,
        ownerId: s.ownerId,
        owner: s.owner,
        title: s.title,
        shelfId: s.shelfId,
        category: s.category,
        scope: s.scope ?? "local",
        wordCount: s.wordCount,
        sceneCount: s.sceneCount,
        userRole: s.userRole ?? "owner",
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
    };
}

function defaultContent(): Record<string, any> {
    return {
        type: "doc",
        content: [{ type: "sceneHeading", content: [] }]
    };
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
        const store = await readStore();
        return [...store.scripts]
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            .map(toSummary);
    },

    async getScript(id: string): Promise<ScreenplayDto> {
        const store = await readStore();
        const found = store.scripts.find((s) => s.id === id);
        if (!found) throw new Error(`Script not found: ${id}`);
        return structuredClone(found);
    },

    async createScript(input: CreateScreenplayDto): Promise<ScreenplayDto> {
        const store = await readStore();
        const now = new Date().toISOString();
        const scope: ScreenplayScope = input.scope ?? "local";
        const created: ScreenplayDto = {
            id: makeId(),
            ownerId: LOCAL_USER.id,
            owner: LOCAL_USER,
            title: (input.title || "Untitled Screenplay").trim(),
            content: input.content ?? defaultContent(),
            titlePage: input.titlePage ?? null,
            shelfId: input.shelfId ?? null,
            category: input.category ?? null,
            scope,
            wordCount: input.wordCount ?? 0,
            sceneCount: input.sceneCount ?? 1,
            userRole: "owner",
            collaborators: [],
            createdAt: now,
            updatedAt: now
        };
        store.scripts.push(created);
        store.versions[created.id] = [];
        await writeStore(store);
        return structuredClone(created);
    },

    async updateScript(id: string, input: UpdateScreenplayDto): Promise<ScreenplayDto> {
        const store = await readStore();
        const idx = store.scripts.findIndex((s) => s.id === id);
        if (idx === -1) throw new Error(`Script not found: ${id}`);
        const prev = store.scripts[idx]!;
        const now = new Date().toISOString();
        const nextScope: ScreenplayScope = input.scope ?? prev.scope ?? "local";
        const updated: ScreenplayDto = {
            ...prev,
            title: input.title !== undefined ? input.title.trim() || prev.title : prev.title,
            content: input.content !== undefined ? input.content : prev.content,
            titlePage: input.titlePage !== undefined ? input.titlePage : prev.titlePage,
            shelfId: input.shelfId !== undefined ? input.shelfId : prev.shelfId,
            category: input.category !== undefined ? input.category : prev.category,
            scope: nextScope,
            wordCount: input.wordCount !== undefined ? input.wordCount : prev.wordCount,
            sceneCount: input.sceneCount !== undefined ? input.sceneCount : prev.sceneCount,
            updatedAt: now
        };
        store.scripts[idx] = updated;
        await writeStore(store);
        emitEvent(
            {
                type: "script.updated",
                scriptId: id,
                userId: LOCAL_USER.id,
                updatedAt: now,
                title: updated.title,
                wordCount: updated.wordCount,
                sceneCount: updated.sceneCount
            },
            nextScope
        );
        return structuredClone(updated);
    },

    async deleteScript(id: string): Promise<void> {
        const store = await readStore();
        store.scripts = store.scripts.filter((s) => s.id !== id);
        store.versions = Object.fromEntries(Object.entries(store.versions).filter(([key]) => key !== id));
        await writeStore(store);
    },

    async duplicateScript(id: string, targetScope?: ScreenplayScope): Promise<ScreenplayDto> {
        const store = await readStore();
        const source = store.scripts.find((s) => s.id === id);
        if (!source) throw new Error(`Script not found: ${id}`);
        return this.createScript({
            title: `${source.title} (Copy)`,
            content: structuredClone(source.content),
            titlePage: source.titlePage ? structuredClone(source.titlePage) : null,
            shelfId: source.shelfId,
            category: source.category,
            scope: targetScope ?? source.scope ?? "local",
            wordCount: source.wordCount,
            sceneCount: source.sceneCount
        });
    },

    // explicit one-way copy into local-only personal storage
    async saveLocalCopy(id: string): Promise<ScreenplayDto> {
        return this.duplicateScript(id, "local");
    },

    // explicit one-way promotion into synced scope
    async moveScriptToStudio(id: string): Promise<ScreenplayDto> {
        const updated = await this.updateScript(id, { scope: "studio" });
        void this.pushScriptIfSynced(updated);
        return updated;
    },

    async pushScriptIfSynced(script: ScreenplayDto): Promise<void> {
        if ((script.scope ?? "local") !== "studio") return;
        const cfg = loadSyncConfig();
        if (!cfg.enabled || !cfg.url) return;
        const beatBoard = script.beatBoard ?? readLocalBeatBoard(script.id);
        await fetch(`${cfg.url}/api/scripts`, {
            method: "POST",
            headers: syncHeaders(cfg),
            body: JSON.stringify(beatBoard !== null ? { ...script, beatBoard } : script)
        }).catch(() => undefined);
    },

    async syncBeatBoardIfSynced(scriptId: string | undefined, columns: BeatColumnDto[]): Promise<void> {
        if (!scriptId) return;
        const store = await readStore();
        const idx = store.scripts.findIndex((s) => s.id === scriptId);
        if (idx === -1) return;
        const script = store.scripts[idx]!;
        if ((script.scope ?? "local") !== "studio") return;
        const now = new Date().toISOString();
        const updated: ScreenplayDto = { ...script, beatBoard: columns, updatedAt: now };
        store.scripts[idx] = updated;
        await writeStore(store);
        void this.pushScriptIfSynced(updated);
    },

    async syncWithServer(): Promise<number> {
        const cfg = loadSyncConfig();
        if (!cfg.enabled || !cfg.url) throw new Error("No sync server configured.");
        const store = await readStore();
        const headers = syncHeaders(cfg);

        // sync shelves so folder organization matches on phone and desktop
        const remoteShelvesRes = await fetch(`${cfg.url}/api/shelves`, { headers });
        if (remoteShelvesRes.ok) {
            const remoteShelves = (await remoteShelvesRes.json()) as ScreenplayShelfDto[];
            const remoteShelfIds = new Set(remoteShelves.map((sh) => sh.id));
            const localShelfIds = new Set(store.shelves.map((sh) => sh.id));
            for (const sh of store.shelves) {
                if (!remoteShelfIds.has(sh.id)) {
                    await fetch(`${cfg.url}/api/shelves`, {
                        method: "POST",
                        headers,
                        body: JSON.stringify(sh)
                    }).catch(() => undefined);
                }
            }
            for (const sh of remoteShelves) {
                if (!localShelfIds.has(sh.id)) {
                    store.shelves.push(sh);
                }
            }
        }

        const remoteRes = await fetch(`${cfg.url}/api/scripts?full=1`, { headers });
        if (!remoteRes.ok) throw new Error(`Sync fetch failed (HTTP ${remoteRes.status}).`);
        const remoteScripts = (await remoteRes.json()) as ScreenplayDto[];
        const remoteMap = new Map(remoteScripts.map((s) => [s.id, s]));

        let syncedCount = 0;
        // only push/merge scripts marked synced; personal local scripts never leave device
        for (let i = 0; i < store.scripts.length; i++) {
            const local = store.scripts[i]!;
            if ((local.scope ?? "local") !== "studio") continue;
            const remote = remoteMap.get(local.id);
            const localBoard = readLocalBeatBoard(local.id) ?? local.beatBoard ?? null;
            if (!remote || new Date(local.updatedAt).getTime() >= new Date(remote.updatedAt).getTime()) {
                const payload = localBoard !== null ? { ...local, beatBoard: localBoard } : local;
                const pushRes = await fetch(`${cfg.url}/api/scripts`, {
                    method: "POST",
                    headers,
                    body: JSON.stringify(payload)
                });
                if (!pushRes.ok) throw new Error(`Push failed for "${local.title}" (HTTP ${pushRes.status}).`);
                if ((!localBoard || localBoard.length === 0) && Array.isArray(remote?.beatBoard) && remote.beatBoard.length > 0) {
                    writeLocalBeatBoard(local.id, remote.beatBoard);
                    store.scripts[i] = { ...local, beatBoard: remote.beatBoard };
                }
                syncedCount++;
            } else {
                store.scripts[i] = { ...remote, scope: "studio" };
                if (Array.isArray(remote.beatBoard)) {
                    writeLocalBeatBoard(remote.id, remote.beatBoard);
                }
                syncedCount++;
            }
            remoteMap.delete(local.id);
        }

        // pull new remote scripts and their beat boards that do not exist locally
        for (const remote of remoteMap.values()) {
            store.scripts.push({ ...remote, scope: "studio" });
            store.versions[remote.id] = store.versions[remote.id] ?? [];
            if (Array.isArray(remote.beatBoard)) {
                writeLocalBeatBoard(remote.id, remote.beatBoard);
            }
            syncedCount++;
        }

        await writeStore(store);
        return syncedCount;
    },

    async listVersions(scriptId: string): Promise<ScreenplayVersionDto[]> {
        const store = await readStore();
        return structuredClone(store.versions[scriptId] ?? []);
    },

    async createVersion(scriptId: string, input: CreateScreenplayVersionDto): Promise<ScreenplayVersionDto> {
        const store = await readStore();
        const script = store.scripts.find((s) => s.id === scriptId);
        const now = new Date().toISOString();
        const version: ScreenplayVersionDto = {
            id: makeId(),
            screenplayId: scriptId,
            userId: LOCAL_USER.id,
            user: LOCAL_USER,
            name: input.name.trim() || `Snapshot ${new Date().toLocaleString()}`,
            content: structuredClone(input.content),
            wordCount: input.wordCount ?? 0,
            sceneCount: input.sceneCount ?? 0,
            createdAt: now
        };
        const list = store.versions[scriptId] ?? [];
        list.unshift(version);
        store.versions[scriptId] = list;
        await writeStore(store);
        emitEvent(
            {
                type: "script.version_created",
                scriptId,
                versionId: version.id,
                name: version.name,
                userId: LOCAL_USER.id,
                occurredAt: now
            },
            script?.scope ?? "local"
        );
        return structuredClone(version);
    },

    async restoreVersion(scriptId: string, versionId: string): Promise<ScreenplayDto> {
        const store = await readStore();
        const versions = store.versions[scriptId] ?? [];
        const version = versions.find((v) => v.id === versionId);
        if (!version) throw new Error(`Version not found: ${versionId}`);
        return this.updateScript(scriptId, {
            content: structuredClone(version.content),
            wordCount: version.wordCount,
            sceneCount: version.sceneCount
        });
    },

    async listShelves(): Promise<ScreenplayShelfDto[]> {
        const store = await readStore();
        return structuredClone(store.shelves);
    },

    async createShelf(input: CreateScreenplayShelfDto): Promise<ScreenplayShelfDto> {
        const store = await readStore();
        const shelf: ScreenplayShelfDto = {
            id: makeId(),
            userId: LOCAL_USER.id,
            name: input.name.trim(),
            createdAt: new Date().toISOString()
        };
        store.shelves.push(shelf);
        await writeStore(store);
        return structuredClone(shelf);
    },

    async deleteShelf(id: string): Promise<void> {
        const store = await readStore();
        store.shelves = store.shelves.filter((sh) => sh.id !== id);
        store.scripts = store.scripts.map((s) => (s.shelfId === id ? { ...s, shelfId: null } : s));
        await writeStore(store);
    },

    async addCollaborator(scriptId: string, input: AddScreenplayCollaboratorDto): Promise<ScreenplayCollaboratorDto> {
        return {
            id: makeId(),
            screenplayId: scriptId,
            userId: input.userId,
            role: input.role ?? "editor",
            invitedBy: LOCAL_USER.id,
            createdAt: new Date().toISOString()
        };
    },

    async removeCollaborator(): Promise<void> {
        return;
    }
};
