import { getChangedRanges } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import type { Node as PMNode, Slice } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { textLinkAt, textLinks } from "@/lib/text-links";

/** Keep Tiptap's domain, email and IP policies. A sentence misidentified as
 * one long URL should stay plain text, with only the address decorated. */
export const editorLinkOptions = {
  openOnClick: false,
  autolink: true,
  defaultProtocol: "https",
  HTMLAttributes: { ...Link.options.HTMLAttributes, tabindex: "0" },
  shouldAutoLink(value: string) {
    if (!Link.options.shouldAutoLink(value)) return false;
    if (!/^(https?:\/\/|www\.)/i.test(value)) return true;
    return textLinkAt(value, 0)?.end === value.length;
  },
};

// Browsers serialize a bare origin with a trailing slash in text/html,
// even when the visible text/plain URL has none. Keep distinct web paths,
// query strings, fragments and non-web schemes distinct.
function sameDestination(target: unknown, href: string | null) {
  if (target === href) return true;
  if (!href || typeof target !== "string" ||
      !/^https?:\/\//i.test(href) || !/^https?:\/\//i.test(target)) return false;
  try {
    return new URL(target).href === new URL(href).href;
  } catch {
    return false;
  }
}

/** A clipboard's plain text is the visible label, which can itself look
 * like a URL. Only use the single-URL shortcut for an equivalent, unstyled
 * link. A formatted label and an explicit destination belong together. */
export function preserveClipboardMarks(slice: Slice, href: string | null) {
  let keep = false;
  slice.content.descendants(node => {
    if (node.isText && node.marks.some(mark =>
      mark.type.name === "link" ? !sameDestination(mark.attrs.href, href) : !!href
    )) keep = true;
    return !keep;
  });
  return keep;
}

/** A decoration makes old, unmarked URLs clickable without adding a mark
 * to the document, firing autosave or polluting undo and collaboration. */
function linksInBlock(block: PMNode, pos: number, result: Decoration[]) {
  if (block.type.spec.code || !block.content.size) return;
  const text = block.textBetween(0, block.content.size, "", "\ufffc");
  const { code, link } = block.type.schema.marks;
  for (const { start, end, href } of textLinks(text)) {
    if ((link && block.rangeHasMark(start, end, link)) ||
        (code && block.rangeHasMark(start, end, code))) continue;
    result.push(Decoration.inline(pos + 1 + start, pos + 1 + end, {
      nodeName: "a", href, target: "_blank", rel: "noopener noreferrer", "data-text-url": "", tabindex: "0",
    }, { href }));
  }
}

function collect(doc: PMNode) {
  const links: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    linksInBlock(node, pos, links);
    return false;
  });
  return DecorationSet.create(doc, links);
}

export const textLinkKey = new PluginKey<DecorationSet>("jarvis-text-links");

export function plainTextLinks() {
  return new Plugin<DecorationSet>({
    key: textLinkKey,
    state: {
      init: (_, state) => collect(state.doc),
      apply(tr, previous) {
        if (!tr.docChanged) return previous;
        // Avoid quadratic range simplification on bulk imports.
        if (tr.steps.length > 64) return collect(tr.doc);
        const mapped = previous.map(tr.mapping, tr.doc);
        const updated: Decoration[] = [];
        const stale: Decoration[] = [];
        const seen = new Set<number>();
        for (const { newRange: { from, to } } of getChangedRanges(tr)) {
          tr.doc.nodesBetween(from, to, (node, pos) => {
            if (!node.isTextblock) return;
            if (seen.has(pos)) return false;
            seen.add(pos);
            stale.push(...mapped.find(pos + 1, pos + 1 + node.content.size));
            linksInBlock(node, pos, updated);
            return false;
          });
        }
        return mapped.remove(stale).add(tr.doc, updated);
      },
    },
    props: {
      decorations: state => textLinkKey.getState(state),
      handleDOMEvents: {
        keydown(view, event) {
          // When navigating with Tab, a focused anchor owns Enter. When the
          // caret is editing its text the target is the editor itself.
          const link = event.target;
          if (!(link instanceof HTMLAnchorElement) || !link.href ||
              link.ownerDocument.activeElement !== link || view.composing || event.isComposing ||
              event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return false;
          if (event.key === "Tab") return true; // let the browser move focus
          if (event.key !== "Enter" || event.shiftKey) return false;
          event.preventDefault();
          if (!event.repeat) link.click();
          return true;
        },
      },
    },
  });
}
