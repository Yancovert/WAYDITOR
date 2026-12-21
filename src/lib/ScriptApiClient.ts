import type {
    AddScreenplayCollaboratorDto,
    CreateScreenplayDto,
    CreateScreenplayShelfDto,
    CreateScreenplayVersionDto,
    ScreenplayCollaboratorDto,
    ScreenplayDto,
    ScreenplayEventDto,
    ScreenplayShelfDto,
    ScreenplaySummaryDto,
    ScreenplayVersionDto,
    UpdateScreenplayDto
} from "@/contracts/screenplay";

const STORE_KEY = "wayditor_store_v1";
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

function emitEvent(event: ScreenplayEventDto) {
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
                    scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
                    versions: parsed.versions && typeof parsed.versions === "object" ? parsed.versions : {},
                    shelves: Array.isArray(parsed.shelves) ? parsed.shelves : []
                };
                return memoryStore;
            }
        } else if (typeof window !== "undefined") {
            const raw = window.localStorage.getItem(STORE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw) as Partial<LocalStore>;
                memoryStore = {
                    scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
                    versions: parsed.versions && typeof parsed.versions === "object" ? parsed.versions : {},
                    shelves: Array.isArray(parsed.shelves) ? parsed.shelves : []
                };
                return memoryStore;
            }
        }
    } catch {
        // fall through to clean empty store if local file was corrupted
    }
    memoryStore = emptyStore();
    return memoryStore;
}

async function writeStore(store: LocalStore): Promise<void> {
    memoryStore = store;
    const serialized = JSON.stringify(store);
    if (hasTauri()) {
        await tauriInvoke("wayditor_save_store", { payload: serialized });
        return;
    }
    if (typeof window !== "undefined") {
        window.localStorage.setItem(STORE_KEY, serialized);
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

export function subscribeToScriptEvents(
    scriptId: string,
    onEvent: (event: ScreenplayEventDto) => void
): () => void {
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
        const created: ScreenplayDto = {
            id: makeId(),
            ownerId: LOCAL_USER.id,
            owner: LOCAL_USER,
            title: (input.title || "Untitled Screenplay").trim(),
            content: input.content ?? defaultContent(),
            titlePage: input.titlePage ?? null,
            shelfId: input.shelfId ?? null,
            category: input.category ?? null,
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
        const updated: ScreenplayDto = {
            ...prev,
            title: input.title !== undefined ? input.title.trim() || prev.title : prev.title,
            content: input.content !== undefined ? input.content : prev.content,
            titlePage: input.titlePage !== undefined ? input.titlePage : prev.titlePage,
            shelfId: input.shelfId !== undefined ? input.shelfId : prev.shelfId,
            category: input.category !== undefined ? input.category : prev.category,
            wordCount: input.wordCount !== undefined ? input.wordCount : prev.wordCount,
            sceneCount: input.sceneCount !== undefined ? input.sceneCount : prev.sceneCount,
            updatedAt: now
        };
        store.scripts[idx] = updated;
        await writeStore(store);
        emitEvent({
            type: "script.updated",
            scriptId: id,
            userId: LOCAL_USER.id,
            updatedAt: now,
            title: updated.title,
            wordCount: updated.wordCount,
            sceneCount: updated.sceneCount
        });
        return structuredClone(updated);
    },

    async deleteScript(id: string): Promise<void> {
        const store = await readStore();
        store.scripts = store.scripts.filter((s) => s.id !== id);
        store.versions = Object.fromEntries(Object.entries(store.versions).filter(([key]) => key !== id));
        await writeStore(store);
    },

    async duplicateScript(id: string): Promise<ScreenplayDto> {
        const store = await readStore();
        const source = store.scripts.find((s) => s.id === id);
        if (!source) throw new Error(`Script not found: ${id}`);
        return this.createScript({
            title: `${source.title} (Copy)`,
            content: structuredClone(source.content),
            titlePage: source.titlePage ? structuredClone(source.titlePage) : null,
            shelfId: source.shelfId,
            category: source.category,
            wordCount: source.wordCount,
            sceneCount: source.sceneCount
        });
    },

    async listVersions(scriptId: string): Promise<ScreenplayVersionDto[]> {
        const store = await readStore();
        return structuredClone(store.versions[scriptId] ?? []);
    },

    async createVersion(scriptId: string, input: CreateScreenplayVersionDto): Promise<ScreenplayVersionDto> {
        const store = await readStore();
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
        emitEvent({
            type: "script.version_created",
            scriptId,
            versionId: version.id,
            name: version.name,
            userId: LOCAL_USER.id,
            occurredAt: now
        });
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

    // kept as no-op signatures so editor/dashboard stay drop-in portable to stairway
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
