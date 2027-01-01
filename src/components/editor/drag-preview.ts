import type { EditorView } from "@tiptap/pm/view";
import type { BlockSource } from "./block-reorder";
import { isList } from "./list-edit";

// Use a detached presentation tree. Never move a live node view, run an
// embed a second time, or copy editable surfaces and document identifiers.
export function showDragPreview(
  view: EditorView,
  source: BlockSource,
  layer: HTMLElement,
  picked?: BlockSource[],
) {
  const root = view.dom,
    owner = root.ownerDocument;
  const frame = owner.createElement("div");
  frame.className = "latent-editor latent-page-canvas";
  const surface = owner.createElement("div");
  surface.className = "ProseMirror";
  const font = getComputedStyle(root);
  Object.assign(surface.style, {
    font: font.font,
    lineHeight: font.lineHeight,
    fontFamily: font.fontFamily,
    fontSize: font.fontSize,
    letterSpacing: font.letterSpacing,
  });
  frame.append(surface);
  layer.inert = true;
  layer.append(frame);
  const doc = view.state.doc;
  let origin: DOMRect | undefined;
  let stacked = 0, anchorY: number | undefined;
  for (const span of picked ?? [source]) doc.nodesBetween(span.from, span.to, (node, pos, parent, index) => {
    if (pos < span.from || pos + node.nodeSize > span.to) return true;
    const el = view.nodeDOM(pos);
    if (!(el instanceof HTMLElement)) return false;
    const list = parent && isList(parent) && el.parentElement;
    const box = (list || el).getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (!rect.height) return false;
    if (!origin)
      origin = new DOMRect(box.left, rect.top, box.width, rect.height);
    const row = el.cloneNode(true) as HTMLElement;
    const entry = list ? (list.cloneNode(false) as HTMLElement) : row;
    if (list) {
      entry.append(row);
      if (entry instanceof HTMLOListElement)
        entry.start = (list as HTMLOListElement).start + index;
    }
    entry
      .querySelectorAll(
        "iframe,video,audio,object,embed,script,source,style,[data-table-grip],.latent-column-resize," +
          ".media-buttons,.latent-image-resize",
      )
      .forEach((n) => n.remove());
    for (const n of [entry, ...entry.querySelectorAll("*")]) {
      for (const key of [
        "id",
        "data-block-id",
        "contenteditable",
        "tabindex",
        "autofocus",
        "name",
        "for",
        "draggable",
      ])
        n.removeAttribute(key);
      if (n.classList.contains("x-post-card")) n.removeAttribute("data-selected");
      n.classList.remove(
        "latent-block-selected",
        "ProseMirror-selectednode",
        "latent-range-atom",
      );
    }
    // Close skipped gaps, keeping the row under the six dots under the pointer.
    if (picked && source.from >= span.from && source.from < span.to) anchorY = rect.top - stacked;
    Object.assign(entry.style, {
      position: "absolute",
      left: box.left - origin.x + "px",
      top: (picked ? stacked : rect.top - origin.y) + "px",
      width: box.width + "px",
      margin: "0",
      transform: "none",
    });
    stacked += rect.height + 4;
    surface.append(entry);
    return false;
  });
  if (origin && anchorY !== undefined) origin.y = anchorY;
  return origin;
}
