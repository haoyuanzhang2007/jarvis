import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { FindBlock, FindMatch } from "@/lib/find-in-page";

/**
 * Positions are relative to this exact immutable document. Adjacent runs of
 * differently formatted text belong together. An inline mention, hard break,
 * equation or image must never get swallowed by a replacement.
 */
export function searchableBlocks(doc: PMNode): FindBlock[] {
  const blocks: FindBlock[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let last: FindBlock | undefined;
    node.forEach((child, offset) => {
      if (!child.isText) {
        last = undefined;
        return;
      }
      if (!last) {
        last = { id: String(pos + 1 + offset), text: "" };
        blocks.push(last);
      }
      last.text += child.text;
    });
    return false;
  });
  return blocks;
}

type FindMeta = { doc: PMNode; matches: readonly FindMatch[]; current: number };
export const findHighlightsKey = new PluginKey<DecorationSet>("pageFind");

function range(match: FindMatch) {
  const base = Number(match.blockId);
  return { from: base + match.start, to: base + match.end };
}

export function decorateMatches(doc: PMNode, meta: FindMeta) {
  if (meta.doc !== doc || !meta.matches.length) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  for (const [index, match] of meta.matches.entries()) {
    const { from, to } = range(match);
    const active = index === meta.current;
    decorations.push(Decoration.inline(from, to, {
      class: active ? "find-match is-current" : "find-match",
      "data-find": String(index),
    }));
    if (!active) continue;
    // Temporarily open the active result's enclosing toggles. Nothing is
    // persisted to the node attributes or to the user's folding preferences.
    const $from = doc.resolve(from);
    for (let depth = 1; depth <= $from.depth; ++depth) {
      if (["toggle", "xPost", "chatShare"].includes($from.node(depth).type.name)) {
        decorations.push(Decoration.node($from.before(depth), $from.after(depth), { "data-find-open": "" }, { reveal: true }));
      }
    }
  }
  return DecorationSet.create(doc, decorations);
}

export const FindHighlights = Extension.create({
  name: "pageFind",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: findHighlightsKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, previous) {
          const meta = tr.getMeta(findHighlightsKey) as FindMeta | undefined;
          if (meta) return decorateMatches(tr.doc, meta);
          return tr.docChanged ? DecorationSet.empty : previous;
        },
      },
      props: { decorations: state => findHighlightsKey.getState(state) },
    })];
  },
});

/** One undoable transaction, applied backwards so earlier offsets stay valid. */
export function replaceMatches(state: EditorState, source: PMNode, matches: readonly FindMatch[], text: string) {
  if (state.doc !== source || !matches.length) return null;
  const tr = state.tr;
  for (let i = matches.length - 1; i >= 0; --i) {
    const { from, to } = range(matches[i]);
    if (source.textBetween(from, to) !== text) tr.insertText(text, from, to);
  }
  return tr.docChanged ? tr : null;
}

