import { crossedDragThreshold, onBlockPress, type DragPoint } from "./block-pointer";
import type { Editor } from "@tiptap/core";
import { showDragPreview } from "./drag-preview";
import { MarqueeRows, moveMarquee } from "./marquee-rows";
import { acceptsPickedDrop } from "./picked-rows";
import { edgeScroll } from "./block-marquee";
import { ListSelection } from "./list-selection";
import type { EditorView } from "@tiptap/pm/view";
import { dropZone } from "@/lib/drag-indent";
import {
  acceptsBlockDrop,
  blockMove,
  blockSource,
  insertionIndex,
  type BlockTarget,
} from "./block-reorder";

type Guide = {
  target: BlockTarget;
  shade?: DOMRect;
  left: number;
  top: number;
  width: number;
  height: number;
};
function landing(
  view: EditorView,
  rows: number[],
  x: number,
  y: number,
  startX: number,
  multi: boolean,
): Guide | null {
  const root = view.dom,
    doc = view.state.doc;
  const bounds = root.getBoundingClientRect();
  const under = root.ownerDocument.elementFromPoint(x, y);
  if (
    !under ||
    !root.closest(".document-root")?.contains(under) ||
    !(
      root.contains(under) ||
      under.contains(root) ||
      under.closest(".drag-handle")
    ) ||
    x < bounds.left - 100 ||
    x > bounds.right + 55 ||
    y < bounds.top - 32 ||
    !rows.length
  )
    return null;
  const rect = (pos: number) => {
    const el = view.nodeDOM(pos);
    return el instanceof Element ? el.getBoundingClientRect() : null;
  };
  const gap = insertionIndex(rows.length, y, (i) => rect(rows[i]) ?? bounds);
  const upper = gap ? rect(rows[gap - 1]) : null,
    lower = gap < rows.length ? rect(rows[gap]) : null;
  const above = !!upper && (!lower || y - upper.bottom <= lower.top - y);
  const box = above ? upper : lower;
  if (!box) return null;
  const row = rows[above ? gap - 1 : gap];
  const horizontal = (
    r: DOMRect,
    bottom: boolean,
    target: BlockTarget,
    indent = 0,
  ) => ({
    target,
    shade: indent > 0 ? r : undefined,
    left: r.left + indent - 6,
    top: (bottom ? r.bottom : r.top) - 2,
    width: r.width - indent + 12,
    height: 4,
  });
  const empty = under.closest(".latent-toggle-empty");
  if (empty) {
    const panel = empty
      .closest(".latent-toggle")
      ?.querySelector("[data-node-view-content-react]");
    if (panel)
      return horizontal(empty.getBoundingClientRect(), true, {
        at: view.posAtDOM(panel, panel.childNodes.length),
      });
  }
  if (y > box.top + 3 && y < box.bottom - 3) {
    const node = doc.nodeAt(row)!;
    const side =
      x >= bounds.right - 20
        ? "right"
        : x >= bounds.left - 19 && x < bounds.left - 5
          ? "left"
          : null;
    if (side && Math.abs(x - startX) > 14 && node.type.name !== "columns") {
      return {
        target: { at: row, side },
        left: (side === "left" ? box.left : box.right) - 1.5,
        top: box.top,
        width: 3,
        height: box.height,
      };
    }
    // Probe inside a list even when the pointer stays on the grip rail.
    const hit = view.posAtCoords({
      left:
        x < box.left && node.type.name !== "columns"
          ? box.left + box.width / 2
          : Math.max(box.left + 5, Math.min(x, box.right - 5)),
      top: y,
    });
    if (hit && hit.pos > row && hit.pos < row + node.nodeSize &&
        !["xPost", "chatShare", "table"].includes(node.type.name)) {
      const p = doc.resolve(hit.pos);
      for (let d = p.depth; d > 0; d--) {
        const parent = p.node(d);
        const name = parent.type.name;
        if (parent.type.spec.tableRole) break;
        if (name === "listItem" || name === "taskItem") {
          const r = rect(p.before(d));
          if (!r) break;
          const zone =
            multi ||
            (x < bounds.left + 18 && x >= startX - 18) ||
            Math.abs(y - r.top - r.height / 2) > Math.min(6, r.height / 4)
              ? "align"
              : dropZone(x, startX);
          const after = zone !== "align" || y > r.top + r.height / 2;
          return horizontal(
            r,
            after,
            {
              at: after ? p.after(d) : p.before(d),
              list: { pos: hit.pos, zone },
            },
            zone === "indent" ? 24 : zone === "outdent" ? -24 : 0,
          );
        }
        if (
          name === "toggle" &&
          (!parent.attrs.open || (parent.attrs.titleFirst && p.index(d) === 0))
        )
          break;
        if (
          !["column", "tabPanel", "toggle", "blockquote", "callout"].includes(
            name,
          )
        )
          continue;
        const pos = p.posAtIndex(p.index(d), d);
        const child = parent.maybeChild(p.index(d));
        const r = child ? rect(pos) : rect(p.before(d));
        if (!r) break;
        const after = !child || y > r.top + r.height / 2;
        return horizontal(r, after, {
          at: pos + (after && child ? child.nodeSize : 0),
        });
      }
    }
  }
  return horizontal(box, above, { at: rows[gap] ?? doc.content.size });
}

type GripOptions = {
  position: () => number | null;
  selected: () => string[];
  begin: () => void;
  end: () => void;
  moved: (range?: { from: number; to: number }) => void;
};

// WKWebView's native file-drop delegate can consume HTML dragover/drop.
// Own only the six-dot button, leaving file drops and text selection alone.
export function handleDrags(editor: Editor, options: GripOptions) {
  const view = editor.view,
    root = view.dom,
    host = root.parentElement;
  if (!host) return;
  const owner = root.ownerDocument,
    scroller = root.closest<HTMLElement>(".workspace-main");
  let cancel: (() => void) | undefined;
  let releaseGuard: AbortController | undefined;
  let settling: AbortController | undefined;
  let leaving: HTMLElement | undefined;
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
  function clearLeaving() {
    leaving?.remove();
    leaving = undefined;
  }
  function fadeGuide(line: HTMLElement) {
    clearLeaving();
    if (!line.isConnected || !motion.matches) return;
    // A new destination may arrive halfway through the previous fade-in.
    // Start the departure at the actual opacity instead of flashing to 100%.
    const alpha = getComputedStyle(line).opacity;
    if (Number(alpha) <= 0) return;
    const old = line.cloneNode(false) as HTMLElement;
    old.style.opacity = alpha;
    old.removeAttribute("data-block-drop-guide");
    old.dataset.blockDropOld = "";
    const remove = () => { if (leaving === old) clearLeaving(); };
    old.addEventListener("animationend", remove, { once: true });
    old.addEventListener("animationcancel", remove, { once: true });
    owner.body.append(old);
    leaving = old;
  }
  function selectDrop(span: Parameters<GripOptions["moved"]>[0]) {
    options.moved(span);
    view.focus();
    const { doc, selection } = view.state;
    if (!span || selection.visible) return;
    // Mounting a rich node view can make WebKit report the first editable
    // child as the new anchor. Restore only this drop, before the next paint.
    // Never override the user's next action or resolve a range in another doc.
    settling?.abort();
    const guard = (settling = new AbortController());
    for (const type of ["pointerdown", "keydown", "beforeinput", "compositionstart", "focusout"])
      owner.addEventListener(type, () => guard.abort(), { capture: true, signal: guard.signal });
    requestAnimationFrame(() => {
      if (guard.signal.aborted) return;
      guard.abort();
      if (editor.isDestroyed || !editor.isEditable || view.composing ||
          view.state.doc !== doc || !view.hasFocus()) return;
      const current = view.state.selection;
      if (current.visible && !current.empty && current.from < span.to && current.to > span.from)
        options.moved(span);
    });
  }
  const down = (event: PointerEvent, early?: DragPoint) => {
    const grip =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(".latent-drag-handle")
        : null;
    if (
      !grip ||
      !host.contains(grip) ||
      root.contains(grip) ||
      event.button !== 0 ||
      !event.isPrimary ||
      !editor.isEditable
    )
      return;
    cancel?.();
    const position = options.position(),
      doc = view.state.doc;
    const selection = view.state.selection;
    const row =
      position === null ? null : blockSource(doc, position, options.selected());
    const group =
      row &&
      (selection instanceof MarqueeRows ? selection.includes(row.from)
        : selection instanceof ListSelection && row.from >= selection.from && row.from < selection.to)
        ? selection
        : null;
    const picked = group instanceof MarqueeRows ? group.picked : undefined;
    const source = group && !picked ? { from: group.from, to: group.to } : row;
    if (!source) return;
    const accepts = (target: BlockTarget, copy: boolean) => picked
      ? acceptsPickedDrop(doc, picked, target) : acceptsBlockDrop(source, target, copy);
    const multi = !!picked || source.to - source.from !== doc.nodeAt(source.from)?.nodeSize;
    event.preventDefault();
    const wrapper = grip.closest<HTMLElement>(".drag-handle");
    const native = wrapper?.draggable;
    const cursor = grip.style.cursor;
    if (wrapper) wrapper.draggable = false;
    const events = new AbortController(),
      listen = { capture: true, signal: events.signal };
    const line = owner.createElement("div"),
      preview = owner.createElement("div");
    line.setAttribute("aria-hidden", "true");
    preview.setAttribute("aria-hidden", "true");
    preview.dataset.blockDragPreview = "";
    line.dataset.blockDropGuide = "";
    clearLeaving();
    let guideKey = "";
    const hideGuide = () => {
      line.remove();
      guideKey = "";
      clearLeaving();
    };
    let dx = 0,
      dy = 0;
    let active = false,
      copying = event.altKey,
      frame = 0,
      x = event.clientX,
      y = event.clientY;
    const rows: number[] = [];
    const autoScroll = edgeScroll(scroller);
    const setCopy = (next: boolean) => {
      copying = next;
      if (!active) return;
      grip.style.cursor = copying ? "copy" : "grabbing";
      preview.toggleAttribute("data-copy", copying);
      if (!frame) frame = requestAnimationFrame(update);
    };
    const finish = (cancelledByKey = false, dropped = false) => {
      if (events.signal.aborted) return;
      cancel = undefined;
      events.abort();
      cancelAnimationFrame(frame);
      if (wrapper) wrapper.draggable = !!native;
      grip.style.cursor = cursor;
      if (grip.hasPointerCapture(event.pointerId))
        grip.releasePointerCapture(event.pointerId);
      if (dropped) {
        fadeGuide(line);
        line.remove();
      } else hideGuide();
      preview.remove();
      if (active) options.end();
      if (active || cancelledByKey) {
        // WebKit can deliver a click to the grip when the mouse is released
        // long after Escape. End the guard on the next press, not a timer.
        const guard = (releaseGuard = new AbortController());
        const next = { capture: true, signal: guard.signal };
        owner.addEventListener("pointerdown", () => guard.abort(), next);
        owner.addEventListener(
          "click",
          (e) => {
            if (!e.detail || !e.composedPath().includes(grip)) return;
            guard.abort();
            e.preventDefault();
            e.stopImmediatePropagation();
          },
          next,
        );
      }
    };
    function update(time: number) {
      frame = 0;
      if (editor.isDestroyed || !editor.isEditable || view.state.doc !== doc)
        return finish();
      if (autoScroll(x, y, time)) frame = requestAnimationFrame(update);
      preview.style.transform =
        "translate3d(" +
        Math.round(x + dx) +
        "px," +
        Math.round(y + dy) +
        "px,0)";
      const g = landing(view, rows, x, y, event.clientX, multi);
      if (!g || !accepts(g.target, copying))
        return hideGuide();
      const key = [g.target.at, g.target.side, g.target.list?.zone].join("/");
      if (key !== guideKey) {
        fadeGuide(line);
        guideKey = key;
        line.remove();
        line.replaceChildren();
        if (g.shade) {
          const fill = owner.createElement("div");
          Object.assign(fill.style, {
            left: g.shade.left - g.left - 6 + "px",
            top: g.shade.top - g.top + "px",
            width: g.shade.width + 12 + "px",
            height: g.shade.height + "px",
          });
          line.append(fill);
        }
      }
      Object.assign(line.style, {
        left: g.left + "px",
        top: g.top + "px",
        width: g.width + "px",
        height: g.height + "px",
      });
      if (!line.isConnected) owner.body.append(line);
    }
    const indexRows = () => doc.forEach((_, pos) => rows.push(pos));
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!active) {
        if (!crossedDragThreshold(event, e)) return;
        active = true;
        indexRows();
        const anchor = showDragPreview(view, source, preview, picked);
        if (!anchor) return finish();
        dx = anchor.left - event.clientX;
        dy = anchor.top - event.clientY;
        preview.style.transform =
          "translate3d(" +
          Math.round(x + dx) +
          "px," +
          Math.round(y + dy) +
          "px,0)";
        owner.body.append(preview);
        options.begin();
      }
      setCopy(e.altKey);
    };
    cancel = finish;
    owner.addEventListener(
      "dragstart",
      (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      listen,
    );
    owner.addEventListener("pointermove", move, listen);
    const up = (e: DragPoint) => {
      if (e.pointerId !== event.pointerId) return;
      let dropped = false;
      try {
        if (
          editor.isDestroyed ||
          !editor.isEditable ||
          view.state.doc !== doc
        )
          return;
        if (!active) {
          if (!crossedDragThreshold(event, e)) return;
          // No intermediate frame. Index destinations, skip mounting a
          // preview, and still suppress the synthesized click on the grip.
          active = true;
          indexRows();
          options.begin();
        }
        const guide = landing(
          view,
          rows,
          e.clientX,
          e.clientY,
          event.clientX,
          multi,
        );
        if (!guide || !accepts(guide.target, e.altKey))
          return;
        const boxed =
          group instanceof MarqueeRows
            ? group
            : guide?.target.list &&
                !doc.resolve(source.from).depth &&
                guide.target.list.zone === "align"
              ? MarqueeRows.between(doc, source.from, source.to)
              : null;
        const tr = boxed
          ? moveMarquee(view.state, boxed, guide.target, e.altKey)
          : blockMove(view.state, source, guide.target, e.altKey);
        if (tr?.docChanged) {
          view.dispatch(tr);
          dropped = true;
          selectDrop(tr.getMeta("jarvis:drop-range"));
        }
      } finally {
        finish(false, dropped);
      }
    };
    if (early) return up(early);
    owner.addEventListener("pointerup", up, listen);
    owner.addEventListener(
      "pointercancel",
      (e) => {
        if (e.pointerId === event.pointerId) finish();
      },
      listen,
    );
    owner.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Alt") setCopy(true);
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(true);
        }
      },
      listen,
    );
    owner.addEventListener(
      "keyup",
      (e) => {
        if (e.key === "Alt") setCopy(false);
      },
      listen,
    );
    window.addEventListener("blur", () => finish(), { signal: events.signal });
    const refresh = () => {
      if (!active) return;
      clearLeaving();
      if (!frame) frame = requestAnimationFrame(update);
    };
    scroller?.addEventListener("scroll", refresh, { signal: events.signal });
    window.addEventListener("resize", refresh, { signal: events.signal });
    grip.addEventListener("lostpointercapture", e => {
      if (e.pointerId === event.pointerId) finish();
    }, listen);
    if (grip.isConnected) grip.setPointerCapture(event.pointerId);
  };
  const unbind = onBlockPress(host, down);
  return () => {
    cancel?.();
    releaseGuard?.abort();
    settling?.abort();
    clearLeaving();
    unbind();
  };
}
