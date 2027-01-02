import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const activeBlockPluginKey = new PluginKey<DecorationSet>("activeBlock");

function buildActiveBlockDecorations(state: EditorState): DecorationSet {
    // skip while dragging a range so toggling the highlight never fights active selection
    if (!state.selection.empty || state.selection.$from.depth < 1) {
        return DecorationSet.empty;
    }
    const pos = state.selection.$from.before(1);
    const node = state.selection.$from.node(1);
    return DecorationSet.create(state.doc, [Decoration.node(pos, pos + node.nodeSize, { class: "is-active-block" })]);
}

// managed as a prosemirror decoration instead of direct classList writes so DOMObserver never triggers readDOMChange mid-drag
export const ActiveBlock = Extension.create({
    name: "activeBlock",

    addProseMirrorPlugins() {
        return [
            new Plugin<DecorationSet>({
                key: activeBlockPluginKey,
                state: {
                    init: (_config, state) => buildActiveBlockDecorations(state),
                    apply: (tr, prev, _oldState, newState) => {
                        if (!tr.selectionSet && !tr.docChanged) return prev;
                        return buildActiveBlockDecorations(newState);
                    }
                },
                props: {
                    decorations(state) {
                        return activeBlockPluginKey.getState(state);
                    }
                }
            })
        ];
    }
});
