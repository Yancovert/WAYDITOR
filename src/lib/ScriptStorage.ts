import type { ScriptDocument, Shelf } from "@/types/script";
import { deleteScriptViewState } from "./viewState";

export const SCRIPT_DOC_PREFIX = "wayditor_script_doc_";
export const LEGACY_SCRIPT_DOC_PREFIX = "stairway_script_doc_";
export const DRAFT_STORAGE_KEY = "wayditor_screenplay_draft_v1";
export const LEGACY_DRAFT_STORAGE_KEY = "stairway_screenplay_draft_v1";
export const STASH_STORAGE_KEY = "wayditor_screenplay_stash_v1";
export const LEGACY_STASH_STORAGE_KEY = "stairway_screenplay_stash_v1";
export const VERSIONS_STORAGE_KEY = "wayditor_screenplay_versions_v1";
export const LEGACY_VERSIONS_STORAGE_KEY = "stairway_screenplay_versions_v1";
export const BEATBOARD_PREFIX = "wayditor_beatboard_";
export const LEGACY_BEATBOARD_PREFIX = "stairway_beatboard_";

const STORAGE_KEY = "wayditor_screenplay_documents_v2";
const LEGACY_STORAGE_KEY = "stairway_screenplay_documents_v2";
const SHELVES_STORAGE_KEY = "wayditor_screenplay_shelves_v1";
const LEGACY_SHELVES_STORAGE_KEY = "stairway_screenplay_shelves_v1";
const PAGE_THEME_STORAGE_KEY = "wayditor_screenplay_page_theme";
const LEGACY_PAGE_THEME_STORAGE_KEY = "stairway_screenplay_page_theme";

const DUMMY_SCRIPT_IDS = new Set(["project-stairway-ep1", "project-stairway-exulans", "project-stairway-rebellions"]);
const DUMMY_SHELF_IDS = new Set(["shelf-main-series", "shelf-features", "shelf-shorts"]);

function getStorage(): Storage | null {
    if (typeof window !== "undefined") {
        const wStorage = (window as { localStorage?: Storage }).localStorage;
        if (wStorage) return wStorage;
    }
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

export function readMigratedStorage(key: string, legacyKey?: string): string | null {
    const storage = getStorage();
    if (!storage) return null;
    try {
        const direct = storage.getItem(key);
        if (direct !== null) return direct;
        if (!legacyKey) return null;
        const legacy = storage.getItem(legacyKey);
        if (legacy !== null) {
            storage.setItem(key, legacy);
            return legacy;
        }
        return null;
    } catch {
        return null;
    }
}

export function scriptDocStorageKey(scriptId?: string | null): string {
    return scriptId ? `${SCRIPT_DOC_PREFIX}${scriptId}` : DRAFT_STORAGE_KEY;
}

export function readScriptDocRaw(scriptId?: string | null): string | null {
    return readMigratedStorage(
        scriptDocStorageKey(scriptId),
        scriptId ? `${LEGACY_SCRIPT_DOC_PREFIX}${scriptId}` : LEGACY_DRAFT_STORAGE_KEY
    );
}

export function writeScriptDocRaw(scriptId: string | null | undefined, raw: string): void {
    const storage = getStorage();
    if (!storage) return;
    try {
        storage.setItem(scriptDocStorageKey(scriptId), raw);
    } catch {}
}

export function getStoredShelves(): Shelf[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = readMigratedStorage(SHELVES_STORAGE_KEY, LEGACY_SHELVES_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((s) => s && !DUMMY_SHELF_IDS.has(s.id));
    } catch {
        return [];
    }
}

export function saveStoredShelves(shelves: Shelf[]): void {
    if (typeof window === "undefined") return;
    try {
        localStorage.setItem(SHELVES_STORAGE_KEY, JSON.stringify(shelves));
    } catch {}
}

export function getStoredScripts(): ScriptDocument[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = readMigratedStorage(STORAGE_KEY, LEGACY_STORAGE_KEY);
        const parsed: ScriptDocument[] = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter((s) => s && s.id && !DUMMY_SCRIPT_IDS.has(s.id))
            .map((s) => ({
                ...s,
                author: s.author === "Creative Division" ? "" : s.author,
                scope: s.scope === "server" || (s.scope as string) === "studio" ? "server" : "local"
            }));
    } catch {
        return [];
    }
}

export function saveStoredScripts(scripts: ScriptDocument[]): void {
    if (typeof window === "undefined") return;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(scripts));
    } catch {}
}

export function updateScript(id: string, updates: Partial<ScriptDocument>): void {
    const scripts = getStoredScripts();
    const exists = scripts.some((s) => s.id === id);
    const updated = exists
        ? scripts.map((s) => (s.id === id ? { ...s, ...updates, lastModified: Date.now() } : s))
        : [
              {
                  id,
                  title: updates.title || "Untitled Screenplay",
                  author: updates.author || "",
                  lastModified: Date.now(),
                  shelfId: updates.shelfId || null,
                  category: "mine" as const,
                  scope: updates.scope || ("local" as const),
                  wordCount: updates.wordCount || 0,
                  sceneCount: updates.sceneCount || 0,
                  ...updates
              },
              ...scripts
          ];
    saveStoredScripts(updated);
}

export function deleteScript(id: string): void {
    saveStoredScripts(getStoredScripts().filter((s) => s.id !== id));
    if (typeof window !== "undefined") {
        try {
            localStorage.removeItem(`${SCRIPT_DOC_PREFIX}${id}`);
            localStorage.removeItem(`${LEGACY_SCRIPT_DOC_PREFIX}${id}`);
            deleteScriptViewState(id);
        } catch {}
    }
}

export type PageTheme = "dark" | "light";

export function getStoredPageTheme(): PageTheme {
    if (typeof window === "undefined") return "dark";
    const val = readMigratedStorage(PAGE_THEME_STORAGE_KEY, LEGACY_PAGE_THEME_KEY_COMPAT);
    return val === "light" ? "light" : "dark";
}

const LEGACY_PAGE_THEME_KEY_COMPAT = LEGACY_PAGE_THEME_STORAGE_KEY;

export function setStoredPageTheme(theme: PageTheme): void {
    if (typeof window === "undefined") return;
    try {
        localStorage.setItem(PAGE_THEME_STORAGE_KEY, theme);
    } catch {}
}
