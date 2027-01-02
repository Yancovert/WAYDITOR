export const VIEW_STATE_PREFIX = "wayditor_script_view_v1_";

export interface ScriptViewState {
    scrollTop: number;
    isPageView?: boolean;
    cursorPos: number;
    blockIndex?: number;
    blockOffset?: number;
    updatedAt: number;
}

function getStorage(): Storage | null {
    if (typeof window !== "undefined") {
        const wStorage = (window as { localStorage?: Storage }).localStorage;
        if (wStorage) return wStorage;
    }
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

export function scriptViewStateKey(scriptId?: string | null): string {
    return `${VIEW_STATE_PREFIX}${scriptId || "draft"}`;
}

export function loadScriptViewState(scriptId?: string | null): ScriptViewState | null {
    const storage = getStorage();
    if (!storage) return null;
    try {
        const raw = storage.getItem(scriptViewStateKey(scriptId));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<ScriptViewState>;
        if (typeof parsed !== "object" || parsed === null) return null;
        const scrollTop = typeof parsed.scrollTop === "number" && Number.isFinite(parsed.scrollTop) && parsed.scrollTop >= 0 ? parsed.scrollTop : 0;
        const cursorPos = typeof parsed.cursorPos === "number" && Number.isFinite(parsed.cursorPos) && parsed.cursorPos >= 0 ? Math.floor(parsed.cursorPos) : 1;
        const blockIndex =
            typeof parsed.blockIndex === "number" && Number.isInteger(parsed.blockIndex) && parsed.blockIndex >= 0 ? parsed.blockIndex : undefined;
        const blockOffset =
            typeof parsed.blockOffset === "number" && Number.isInteger(parsed.blockOffset) && parsed.blockOffset >= 0 ? parsed.blockOffset : undefined;
        const isPageView = typeof parsed.isPageView === "boolean" ? parsed.isPageView : undefined;
        const updatedAt = typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : Date.now();
        return { scrollTop, isPageView, cursorPos, blockIndex, blockOffset, updatedAt };
    } catch {
        return null;
    }
}

export function saveScriptViewState(scriptId: string | null | undefined, state: ScriptViewState): void {
    const storage = getStorage();
    if (!storage) return;
    try {
        const clean: ScriptViewState = {
            scrollTop: Number.isFinite(state.scrollTop) && state.scrollTop >= 0 ? Math.round(state.scrollTop) : 0,
            cursorPos: Number.isFinite(state.cursorPos) && state.cursorPos >= 0 ? Math.floor(state.cursorPos) : 1,
            updatedAt: state.updatedAt || Date.now(),
            ...(typeof state.isPageView === "boolean" ? { isPageView: state.isPageView } : {}),
            ...(typeof state.blockIndex === "number" && state.blockIndex >= 0 ? { blockIndex: state.blockIndex } : {}),
            ...(typeof state.blockOffset === "number" && state.blockOffset >= 0 ? { blockOffset: state.blockOffset } : {})
        };
        storage.setItem(scriptViewStateKey(scriptId), JSON.stringify(clean));
    } catch {}
}

export function deleteScriptViewState(scriptId?: string | null): void {
    const storage = getStorage();
    if (!storage) return;
    try {
        storage.removeItem(scriptViewStateKey(scriptId));
    } catch {}
}

interface MinimalDoc {
    childCount: number;
    content: { size: number };
    child: (index: number) => { content: { size: number }; nodeSize: number; isTextblock: boolean };
}

// prefer blockIndex + blockOffset so minor edits on another device don't drift the caret to a different scene
export function resolveResumeCursorPos(doc: MinimalDoc, saved: Pick<ScriptViewState, "cursorPos" | "blockIndex" | "blockOffset">): number {
    const maxPos = Math.max(0, doc.content.size);
    if (doc.childCount === 0 || maxPos === 0) return 0;

    if (typeof saved.blockIndex === "number" && saved.blockIndex >= 0 && saved.blockIndex < doc.childCount) {
        let blockStart = 0;
        for (let i = 0; i < saved.blockIndex; i++) {
            blockStart += doc.child(i).nodeSize;
        }
        const target = doc.child(saved.blockIndex);
        if (target.isTextblock) {
            const innerOffset = Math.min(Math.max(0, saved.blockOffset ?? 0), target.content.size);
            return Math.min(maxPos, blockStart + 1 + innerOffset);
        }
        return Math.min(maxPos, blockStart);
    }

    return Math.min(Math.max(1, saved.cursorPos), maxPos);
}
