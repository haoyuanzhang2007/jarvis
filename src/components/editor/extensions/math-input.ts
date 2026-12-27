"use client";

import { equationSpacePlugin } from "../equation-space";
import { Extension } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import { Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { MAX_TEX_SOURCE, pastedLatex } from "@/lib/full-latex";

const BLOCK = /^\$\$([\s\S]+)\$\$$/;
const INLINE =
  /(?<![\\$])\$(?!\s)([^$\n]{1,4096}?)\$(?!\$)|\\\(([^\n]{1,4096}?)\\\)/g;

function inlineMatches(text: string) {
  const matches: { start: number; end: number; latex: string }[] = [];
  for (const match of text.matchAll(INLINE)) {
    const latex = (match[1] ?? match[2]).trim();
    if (
      !latex ||
      (match[1] && (/^\d+(?:[,.]\d+)?\s/.test(latex) || /\s$/.test(match[1])))
    )
      continue;
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      latex,
    });
  }
  return matches;
}

/** Keep typing after the new formula. A node selection at this point makes
 * the next keystroke silently replace a successfully saved equation. */
export function continueAfterMath(tr: Transaction, at: number) {
  if (
    at < 0 ||
    at >= tr.doc.content.size ||
    tr.doc.nodeAt(at)?.type.name !== "blockMath"
  )
    return tr;
  const next = at + 1;
  const $next = tr.doc.resolve(next);
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  if (
    !$next.nodeAfter &&
    paragraph &&
    $next.parent.canReplaceWith($next.index(), $next.index(), paragraph)
  ) {
    tr.insert(next, paragraph.create());
  }
  if (tr.doc.nodeAt(next)?.isTextblock)
    tr.setSelection(TextSelection.create(tr.doc, next + 1));
  return tr;
}

/** Handle plain TeX before generic HTML paste cleanup. The clipboard may
 * contain both the editor's HTML decoration and the original .tex source. */
export function pasteEquation(view: EditorView, text: string) {
  const { state } = view;
  const { selection, schema } = state;
  if (
    !view.editable ||
    view.composing ||
    selection.$from.parent.type.spec.code ||
    !schema.nodes.blockMath ||
    !text ||
    text.length > MAX_TEX_SOURCE + 120
  )
    return false;
  const source = pastedLatex(text) ?? BLOCK.exec(text.trim())?.[1].trim();
  if (!source || source.length > MAX_TEX_SOURCE) return false;
  const tr = state.tr.replaceSelectionWith(
    schema.nodes.blockMath.create({ latex: source }),
  );
  if (!tr.docChanged) return false;
  const at = tr.mapping.map(selection.from, -1);
  const after = tr.mapping.map(selection.to, 1);
  let position: number | undefined;
  tr.doc.nodesBetween(at, after, (node, pos) => {
    if (node.type.name === "blockMath" && node.attrs.latex === source)
      position = pos;
  });
  if (position === undefined) return false;
  view.dispatch(
    continueAfterMath(tr, position)
      .setMeta("paste", true)
      .setMeta("uiEvent", "paste")
      .scrollIntoView(),
  );
  return true;
}

/** Keep ⌘→ / ⌘← at the line edge. ProseMirror normally selects the
 * adjacent atom there even with Command held, replacing it when typing. */
export function atMathBoundary(view: EditorView, event: KeyboardEvent) {
  if (
    !event.metaKey ||
    event.altKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.isComposing ||
    (event.key !== "ArrowRight" && event.key !== "ArrowLeft")
  )
    return false;
  const { empty, $head } = view.state.selection;
  if (!empty || !$head.parent.isTextblock || !$head.depth) return false;
  const right = event.key === "ArrowRight";
  if ($head.parentOffset !== (right ? $head.parent.content.size : 0))
    return false;
  const edge = view.state.doc.resolve(right ? $head.after() : $head.before());
  return (right ? edge.nodeAfter : edge.nodeBefore)?.type.name === "blockMath";
}

export const MathAutoDetect = Extension.create({
  name: "mathAutoDetect",
  addProseMirrorPlugins() {
    const plain = new WeakSet<import("@tiptap/pm/model").Node>();
    return [
      equationSpacePlugin(),
      new Plugin({
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((transaction) => transaction.docChanged))
            return null;
          const { schema } = newState;
          if (!schema.nodes.inlineMath || !schema.nodes.blockMath) return null;
          const matches: {
            from: number;
            to: number;
            latex: string;
            block: boolean;
          }[] = [];
          newState.doc.descendants((node, pos, parent, index) => {
            if (!node.isTextblock) return true;
            if (plain.has(node) || node.type.spec.code) return false;
            plain.add(node);
            // Offsets in textContent skip atoms such as existing inline
            // equations, breaks and mentions. Always use document offsets.
            if (
              node.childCount === 1 &&
              node.firstChild?.isText &&
              !node.firstChild.marks.some((m) => m.type.spec.code)
            ) {
              const text = node.firstChild.text ?? "";
              const source =
                BLOCK.exec(text)?.[1].trim() ??
                (/^\\\[/.test(text) ? pastedLatex(text) : null);
              if (
                source &&
                source.length <= MAX_TEX_SOURCE &&
                parent?.canReplaceWith(index, index + 1, schema.nodes.blockMath)
              ) {
                matches.push({
                  from: pos,
                  to: pos + node.nodeSize,
                  latex: source,
                  block: true,
                });
                return false;
              }
            }
            node.forEach((child, offset) => {
              if (!child.isText || child.marks.some((m) => m.type.spec.code))
                return;
              const text = child.text ?? "";
              if (!text.includes("$") && !text.includes("\\(")) return;
              for (const match of inlineMatches(text)) {
                const base = pos + 1 + offset;
                matches.push({
                  from: base + match.start,
                  to: base + match.end,
                  latex: match.latex,
                  block: false,
                });
              }
            });
            return false;
          });
          if (!matches.length) return null;
          const tr = newState.tr;
          for (const match of matches.reverse()) {
            const node = match.block
              ? schema.nodes.blockMath
              : schema.nodes.inlineMath;
            const cursor = tr.selection.from;
            tr.replaceWith(
              match.from,
              match.to,
              node.create({ latex: match.latex }),
            );
            if (match.block && cursor > match.from && cursor < match.to)
              continueAfterMath(tr, match.from);
          }
          return tr;
        },
        props: {
          handleKeyDown: atMathBoundary,
          handlePaste(view, event) {
            const { schema, selection } = view.state;
            const text = event.clipboardData?.getData("text/plain") ?? "";
            if (
              !view.editable ||
              view.composing ||
              selection.$from.parent.type.spec.code ||
              !text
            )
              return false;
            if (pasteEquation(view, text)) return true;
            if (
              !schema.nodes.inlineMath ||
              text.includes("\n") ||
              text.length > MAX_TEX_SOURCE
            )
              return false;
            const matches = inlineMatches(text);
            if (!matches.length) return false;
            const content = [];
            let last = 0;
            for (const match of matches) {
              if (match.start > last)
                content.push(schema.text(text.slice(last, match.start)));
              content.push(
                schema.nodes.inlineMath.create({ latex: match.latex }),
              );
              last = match.end;
            }
            if (last < text.length) content.push(schema.text(text.slice(last)));
            view.dispatch(
              view.state.tr
                .replaceSelection(new Slice(Fragment.fromArray(content), 0, 0))
                .setMeta("uiEvent", "paste")
                .setMeta("paste", true)
                .scrollIntoView(),
            );
            return true;
          },
        },
      }),
    ];
  },
});
