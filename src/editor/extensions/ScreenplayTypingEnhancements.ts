import { Extension, InputRule, markInputRule, markPasteRule } from "@tiptap/core";
import Italic from "@tiptap/extension-italic";
import type { Editor } from "@tiptap/react";

const starInputRegex = /(?:^|\s)(\*(?!\s+\*)((?:[^*]+))\*(?!\s+\*))$/;
const starPasteRegex = /(?:^|\s)(\*(?!\s+\*)((?:[^*]+))\*(?!\s+\*))/g;

// custom screenplay italic accepting only *italic* to avoid collision with _underlined_
export const ScreenplayItalic = Italic.extend({
    addInputRules() {
        return [
            markInputRule({
                find: starInputRegex,
                type: this.type
            })
        ];
    },
    addPasteRules() {
        return [
            markPasteRule({
                find: starPasteRegex,
                type: this.type
            })
        ];
    }
});

// toggle case per text node inside selection without flattening multi-block selections or stripping marks
export function toggleSelectionCase(editor: Editor): boolean {
    const { state, view } = editor;
    const { from, to, empty } = state.selection;
    if (empty) return false;

    const selectedText = state.doc.textBetween(from, to, " ");
    if (!selectedText) return false;
    const toLower = selectedText === selectedText.toUpperCase();

    const tr = state.tr;
    const replacements: Array<{ from: number; to: number; text: string; marks: any }> = [];

    state.doc.nodesBetween(from, to, (node, pos) => {
        if (!node.isText || !node.text) return;
        const start = Math.max(from, pos);
        const end = Math.min(to, pos + node.text.length);
        if (start >= end) return;
        const slice = node.text.slice(start - pos, end - pos);
        replacements.push({
            from: start,
            to: end,
            text: toLower ? slice.toLowerCase() : slice.toUpperCase(),
            marks: node.marks
        });
    });

    for (let i = replacements.length - 1; i >= 0; i--) {
        const rep = replacements[i]!;
        tr.replaceWith(rep.from, rep.to, state.schema.text(rep.text, rep.marks));
    }

    view.dispatch(tr);
    return true;
}

export const ScreenplayTypingEnhancements = Extension.create({
    name: "screenplayTypingEnhancements",

    addKeyboardShortcuts() {
        return {
            "Mod-Alt-u": () => toggleSelectionCase(this.editor),
            "Mod-Alt-U": () => toggleSelectionCase(this.editor)
        };
    },

    addInputRules() {
        const strikeMark = this.editor.schema.marks.strike;
        return [
            ...(strikeMark
                ? [
                      new InputRule({
                          find: /(?:^|\s)(~~(?!\s+~~)((?:[^~]+))~~(?!\s+~~))$/,
                          handler: ({ state, range, match }) => {
                              const capture = match[2];
                              if (!capture) return;
                              const start = range.from + match[0].indexOf("~~");
                              const end = range.to;
                              const tr = state.tr;
                              tr.replaceWith(start, end, state.schema.text(capture));
                              tr.addMark(start, start + capture.length, strikeMark.create());
                              tr.removeStoredMark(strikeMark);
                          }
                      })
                  ]
                : [])
        ];
    }
});
