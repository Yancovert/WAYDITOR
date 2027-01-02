import { describe, it, expect, beforeEach } from "vitest";
import { loadScriptViewState, saveScriptViewState, deleteScriptViewState, resolveResumeCursorPos, scriptViewStateKey } from "./viewState";

class MemoryStorage {
    private data = new Map<string, string>();
    getItem(key: string) {
        return this.data.get(key) ?? null;
    }
    setItem(key: string, value: string) {
        this.data.set(key, value);
    }
    removeItem(key: string) {
        this.data.delete(key);
    }
}

describe("viewState persistence and resume cursor resolution", () => {
    beforeEach(() => {
        (globalThis as any).localStorage = new MemoryStorage();
    });

    it("round-trips view mode, scrollTop, and cursor anchors per script id", () => {
        saveScriptViewState("s1", {
            scrollTop: 1420.4,
            isPageView: false,
            cursorPos: 45,
            blockIndex: 3,
            blockOffset: 7,
            updatedAt: 100
        });
        saveScriptViewState("s2", {
            scrollTop: 300,
            isPageView: true,
            cursorPos: 12,
            updatedAt: 200
        });

        expect(loadScriptViewState("s1")).toEqual({
            scrollTop: 1420,
            isPageView: false,
            cursorPos: 45,
            blockIndex: 3,
            blockOffset: 7,
            updatedAt: 100
        });
        expect(loadScriptViewState("s2")?.scrollTop).toBe(300);
        expect(loadScriptViewState("s2")?.isPageView).toBe(true);

        deleteScriptViewState("s1");
        expect(loadScriptViewState("s1")).toBeNull();
        expect((globalThis as any).localStorage.getItem(scriptViewStateKey("s2"))).not.toBeNull();
    });

    it("resolves blockIndex/blockOffset first and clamps when doc shrinks", () => {
        const blocks = [
            { nodeSize: 10, content: { size: 8 }, isTextblock: true },
            { nodeSize: 14, content: { size: 12 }, isTextblock: true },
            { nodeSize: 8, content: { size: 6 }, isTextblock: true }
        ];
        const doc = {
            childCount: blocks.length,
            content: { size: 32 },
            child: (i: number) => blocks[i]!
        };

        // block 1 starts at 10, content starts at 11, offset 5 -> 16
        expect(resolveResumeCursorPos(doc, { cursorPos: 99, blockIndex: 1, blockOffset: 5 })).toBe(16);
        // clamp inner offset inside block 2 (size 6) -> 10 + 14 + 1 + 6 = 31
        expect(resolveResumeCursorPos(doc, { cursorPos: 1, blockIndex: 2, blockOffset: 40 })).toBe(31);
        // out-of-range blockIndex falls back to clamped cursorPos
        expect(resolveResumeCursorPos(doc, { cursorPos: 50, blockIndex: 9, blockOffset: 2 })).toBe(32);
    });
});
