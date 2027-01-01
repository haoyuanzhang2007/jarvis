import { crossedDragThreshold, onBlockPress, type DragPoint } from "./block-pointer";
import { Selection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/core";
import type { BlockRange } from "@/lib/block-selection";
import { inDocumentMargin } from "./block-gutter";
import { MarqueeRows, documentRows } from "./marquee-rows";
import { bindRowPicks, paintRows } from "./row-selection";

// The reference motion is 18 CSS px/frame at 60 Hz. Integrate elapsed time
// so a 120 Hz trackpad display doesn't scroll past twice as many rows.
// Ignore time spent away from the edge or with the window suspended.
export function edgeScroll(scroller: HTMLElement | null) {
  let last: number | undefined;
  return (x: number, y: number, now: number) => {
    if (!scroller) return false;
    const b = scroller.getBoundingClientRect();
    const speed = x < b.left || x > b.right ? 0 :
      Math.min(18, Math.max(0, y - b.bottom + 44)) -
      Math.min(18, Math.max(0, b.top + 44 - y));
    if (!speed) {
      last = undefined;
      return false;
    }
    const frames = last === undefined ? 1 : Math.min(2, Math.max(0, now - last) * 0.06);
    last = now;
    const before = scroller.scrollTop;
    scroller.scrollTop += Math.sign(speed) * Math.max(1, Math.abs(speed) * frames);
    if (before !== scroller.scrollTop) return true;
    last = undefined;
    return false;
  };
}

type Bounds = { top: number; bottom: number };

// Row intervals are open at their edges. Merely touching the next row must
// never include it in a subsequent delete. Return [first, end) in doc order.
export function intersectingRows(rows: Bounds[], top: number, bottom: number) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (rows[i].bottom <= top) lo = i + 1;
    else hi = i;
  }
  const first = lo;
  hi = rows.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (rows[i].top < bottom) lo = i + 1;
    else hi = i;
  }
  return [first, lo] as const;
}

export function blockMarquee(
  editor: Editor,
  paint: (range: BlockRange | null) => void,
  blank: (event: MouseEvent) => void,
  materialize: () => boolean,
) {
  const view = editor.view,
    root = view.dom,
    page = root.closest<HTMLElement>(".document-root");
  if (!page) return;
  const owner = root.ownerDocument,
    scroll = page.closest<HTMLElement>(".workspace-main");
  let stop: (() => void) | undefined;
  const down = (event: PointerEvent, early?: DragPoint) => {
    if (
      !editor.isEditable ||
      view.composing ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.pointerType === "touch" ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const target = event.target;
    if (target !== root && !inDocumentMargin(root, target)) return;
    const rect = root.getBoundingClientRect(),
      sx = event.clientX,
      sy = event.clientY;
    if (sy < rect.top || sy > rect.bottom || !(target instanceof HTMLElement))
      return;
    stop?.();
    const clear = () => {
      const previous = view.state.selection;
      if (previous instanceof MarqueeRows) {
        view.dispatch(
          view.state.tr
            .setSelection(Selection.near(previous.$from))
            .setMeta("addToHistory", false),
        );
      } else paint(null);
    };
    const initial = scroll?.scrollTop ?? 0;
    let x = sx,
      y = sy,
      raf = 0,
      active = false;
    const events = new AbortController(),
      opts = { capture: true, signal: events.signal };
    const overlay = owner.createElement("div");
    overlay.className = "block-marquee";
    overlay.setAttribute("aria-hidden", "true");
    const box = owner.createElement("div");
    overlay.append(box);
    let doc = view.state.doc;
    const autoScroll = edgeScroll(scroll);
    const rows: (Bounds & { from: number; to: number; left: number; right: number })[] = [];
    let column = rect, dirty = true;
    const resize = new ResizeObserver(() => {
      dirty = true;
      schedule();
    });
    function measure(dy: number) {
      column = root.getBoundingClientRect();
      rows.length = 0;
      for (const r of documentRows(doc)) {
        const node = view.nodeDOM(r.from);
        if (!(node instanceof HTMLElement)) continue;
        const b = node.getBoundingClientRect();
        if (!b.height) continue;
        // Match the settled paint, including a narrow grid's actual width
        // and the small inset around a bookmark, not the full scroll pane.
        const table = node.matches(".tableWrapper") && node.querySelector(":scope > table");
        const card = node.matches(".node-bookmark") && node.querySelector(".latent-bookmark");
        const inner = table || card;
        const frame = inner ? inner.getBoundingClientRect() : b;
        const pad = card ? 6 : 0;
        rows.push({
          ...r, top: frame.top + dy - pad, bottom: frame.bottom + dy + pad,
          left: table ? b.left : column.left - 6,
          right: table ? Math.min(b.right, b.left + frame.width) : column.right + 6,
        });
      }
      dirty = false;
    }
    const fills = new Map<number, HTMLElement>();
    let first = -1,
      last = -1;
    function end() {
      events.abort();
      resize.disconnect();
      stop = undefined;
      cancelAnimationFrame(raf);
      if (
        target instanceof HTMLElement &&
        target.hasPointerCapture(event.pointerId)
      )
        target.releasePointerCapture(event.pointerId);
      overlay.remove();
      if (active) delete owner.body.dataset.marquee;
    }
    function draw(final = false) {
      raf = 0;
      if (editor.isDestroyed || !editor.isEditable || doc !== view.state.doc)
        return end();
      const dy = (scroll?.scrollTop ?? 0) - initial;
      const left = Math.min(sx, x),
        right = Math.max(sx, x),
        top = Math.min(sy, y + dy),
        bottom = Math.max(sy, y + dy);
      const bounds = scroll?.getBoundingClientRect();
      const changed = dirty;
      if (dirty) measure(dy);
      box.style.cssText =
        "left:" +
        left +
        "px;top:" +
        top +
        "px;width:" +
        (right - left) +
        "px;height:" +
        (bottom - top) +
        "px";
      overlay.style.transform = "translateY(" + -dy + "px)";
      if (bounds)
        overlay.style.clipPath =
          "inset(" +
          (bounds.top + dy) +
          "px 0 " +
          (innerHeight - bounds.bottom - dy) +
          "px 0)";
      const [start, limit] = right > column.left && left < column.right
        ? intersectingRows(rows, top, bottom)
        : [0, 0];
      first = start === limit ? -1 : start;
      last = limit - 1;
      if (final) return;
      // Keep the complete logical range, but only mount visible paint.
      const [vStart, vEnd] = intersectingRows(
        rows, (bounds?.top ?? 0) + dy, (bounds?.bottom ?? innerHeight) + dy,
      );
      const from = Math.max(start, vStart), to = Math.min(limit, vEnd);
      for (let i = from; i < to; i++) {
        const r = rows[i];
        const current = fills.get(i);
        if (current && !changed) continue;
        const fill = current ?? owner.createElement("div");
        Object.assign(fill.style, {
          left: r.left + "px", top: r.top + "px",
          width: r.right - r.left + "px", height: r.bottom - r.top + "px",
        });
        if (!current) {
          overlay.append(fill);
          fills.set(i, fill);
        }
      }
      for (const [i, el] of fills)
        if (i < from || i >= to) {
          el.remove();
          fills.delete(i);
        }
    }
    function update(time: number) {
      const more = autoScroll(x, y, time);
      draw();
      if (more && !events.signal.aborted) raf = requestAnimationFrame(update);
    }
    function schedule() {
      if (active && !raf) raf = requestAnimationFrame(update);
    }
    stop = end;
    event.preventDefault();
    const activate = () => {
      if (!materialize() || editor.isDestroyed || !editor.isEditable) return false;
      doc = view.state.doc;
      active = true;
      return true;
    };
    owner.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId !== event.pointerId) return;
        x = e.clientX;
        y = e.clientY;
        if (!active) {
          if (!crossedDragThreshold(event, e)) return;
          if (!activate()) return end();
          resize.observe(root);
          if (scroll) resize.observe(scroll);
          owner.body.dataset.marquee = "1";
          owner.body.append(overlay);
        }
        schedule();
      },
      opts,
    );
    const up = (e: DragPoint) => {
      if (e.pointerId !== event.pointerId) return;
      if (editor.isDestroyed || !editor.isEditable || view.state.doc !== doc)
        return end();
      if (!active && crossedDragThreshold(event, e) && !activate()) return end();
      if (!active) {
        end();
        if (
          target === root &&
          sy >=
            (root.lastElementChild?.getBoundingClientRect().bottom ??
              rect.top)
        )
          blank(event);
        else {
          clear();
          view.focus();
        }
        return;
      }
      x = e.clientX;
      y = e.clientY;
      draw(true);
      end();
      if (first < 0) {
        clear();
        return;
      }
      const reverse = y + (scroll?.scrollTop ?? 0) - initial < sy;
      paintRows(view, paint, rows[reverse ? last : first], rows[reverse ? first : last]);
      view.focus();
    };
    if (early) return up(early);
    target.setPointerCapture(event.pointerId);
    owner.addEventListener("pointerup", up, opts);
    owner.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          end();
        }
      },
      opts,
    );
    const cancelPointer = (e: PointerEvent) => {
      if (e.pointerId === event.pointerId) end();
    };
    target.addEventListener("lostpointercapture", cancelPointer, opts);
    owner.addEventListener("pointercancel", cancelPointer, opts);
    scroll?.addEventListener("scroll", schedule, opts);
    window.addEventListener("blur", end, opts);
  };
  const unbind = onBlockPress(page, down);
  const unpick = bindRowPicks(view, paint, materialize);
  return () => {
    stop?.();
    unpick();
    unbind();
  };
}
