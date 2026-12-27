import type { Editor } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";

export const rowHandleKey = new PluginKey("documentRowHandle");

// Only the document column's ancestors count as empty space. In particular,
// sidebars, outline, previews and controls sit alongside the editable column.
export function inDocumentMargin(root: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element) || target === root || !target.contains(root)) return false;
  const page = root.closest(".document-root");
  return !!page && target.closest(".document-root") === page;
}

// Heading margins and gaps do not always have a ProseMirror position.
// Find the closer edge without scanning an entire long document per move.
export function nearestRowY(
  count: number, y: number, box: (index: number) => Pick<DOMRect, "top" | "bottom">,
) {
  let lo = 0;
  let hi = count;
  let above = -Infinity;
  let below = Infinity;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    let index = mid;
    let rect = box(index);
    // Skip invisible blocks and zero-height widget decorations.
    while (rect.top === rect.bottom && index > lo) rect = box(--index);
    if (rect.top === rect.bottom) {
      lo = mid + 1;
    } else if (rect.bottom <= y) {
      above = rect.bottom;
      lo = mid + 1;
    } else if (rect.top > y) {
      below = rect.top;
      hi = index;
    } else {
      return y;
    }
  }
  if (!Number.isFinite(above) || !Number.isFinite(below)) return y;
  return y - above < below - y ? above - 3 : below + 3;
}

// A probe at the outer edge of a list resolves to its parent item. Move the
// horizontal coordinate inside the nearest column, keeping the original row.
export function rowProbe(root: HTMLElement, x: number, y: number) {
  const rect = root.getBoundingClientRect();
  const edge = Math.max(rect.left + 4, Math.min(x, rect.right - 4));
  const hit = root.ownerDocument.elementFromPoint(edge, y);
  const column = hit?.closest(".latent-column");
  const bounds = column && root.contains(column) ? column.getBoundingClientRect() : rect;
  const clientY = hit === root
    ? nearestRowY(root.children.length, y, i => root.children[i].getBoundingClientRect())
    : y;
  return new MouseEvent("mousemove", {
    clientX: (bounds.left + bounds.right) / 2, clientY,
  });
}

export function followDocumentMargins(editor: Editor) {
  if (editor.isDestroyed) return;
  const view = editor.view;
  const root = view.dom;
  const page = root.closest<HTMLElement>(".document-root");
  if (!page) return;
  const scroller = page.closest<HTMLElement>(".workspace-main");
  let margin: MouseEvent | null = null;
  let tracking = false;

  const leave = (event: MouseEvent) => {
    if (!tracking || editor.isDestroyed) return;
    tracking = false;
    margin = null;
    const plugin = rowHandleKey.get(view.state);
    plugin?.props.handleDOMEvents?.mouseleave?.call(plugin, view, event);
  };
  const move = (event: MouseEvent) => {
    if (event.buttons || editor.isDestroyed || !editor.isEditable) return;
    const el = event.target;
    if (!(el instanceof Element)) return;
    const inside = root.contains(el);
    if ((inside && el !== root && !el.matches("li,ol,ul")) ||
        el.closest(".drag-handle, [data-table-grip]")) {
      margin = null;
      tracking = true;
      return;
    }
    if (!inside && !inDocumentMargin(root, el)) return leave(event);
    const first = root.firstElementChild;
    const last = root.lastElementChild;
    if (!first || !last || event.clientY < first.getBoundingClientRect().top ||
        event.clientY > last.getBoundingClientRect().bottom) {
      leave(event);
      return;
    }
    // Use the same Tiptap hit testing, nested rules, drag target and animation
    // frame as ordinary text hover, without dispatching events to the editor.
    tracking = true;
    margin = inside ? null : event;
    const plugin = rowHandleKey.get(view.state);
    plugin?.props.handleDOMEvents?.mousemove?.call(plugin, view, rowProbe(root, event.clientX, event.clientY));
  };
  const scroll = () => { if (margin) move(margin); };
  page.addEventListener("mousemove", move, { passive: true });
  page.addEventListener("mouseleave", leave);
  scroller?.addEventListener("scroll", scroll, { passive: true });
  return () => {
    page.removeEventListener("mousemove", move);
    page.removeEventListener("mouseleave", leave);
    scroller?.removeEventListener("scroll", scroll);
  };
}
