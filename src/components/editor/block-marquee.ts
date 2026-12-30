import { Selection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/core";
import type { BlockRange } from "@/lib/block-selection";
import { inDocumentMargin } from "./block-gutter";
import { MarqueeRows, documentRows } from "./marquee-rows";

export function scrollEdge(scroller: HTMLElement | null, x: number, y: number) {
  if (!scroller) return false;
  const b = scroller.getBoundingClientRect();
  if (x < b.left || x > b.right) return false;
  const before = scroller.scrollTop;
  const speed =
    Math.min(18, Math.max(0, y - b.bottom + 44)) -
    Math.min(18, Math.max(0, b.top + 44 - y));
  if (speed) scroller.scrollTop += speed;
  return before !== scroller.scrollTop;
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
  const down = (event: PointerEvent) => {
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
    const rows: {
      from: number;
      to: number;
      top: number;
      bottom: number;
      left: number;
      right: number;
    }[] = [];
    const fills = new Map<number, HTMLElement>();
    let first = -1,
      last = -1;
    function end() {
      events.abort();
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
    function draw() {
      raf = 0;
      if (editor.isDestroyed || !editor.isEditable || doc !== view.state.doc)
        return end();
      const dy = (scroll?.scrollTop ?? 0) - initial;
      const left = Math.min(sx, x),
        right = Math.max(sx, x),
        top = Math.min(sy, y + dy),
        bottom = Math.max(sy, y + dy);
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
      const bounds = scroll?.getBoundingClientRect();
      if (bounds)
        overlay.style.clipPath =
          "inset(" +
          (bounds.top + dy) +
          "px 0 " +
          (innerHeight - bounds.bottom - dy) +
          "px 0)";
      first = last = -1;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (
          r.top >= bottom ||
          r.bottom <= top ||
          right <= r.left ||
          left >= r.right
        )
          continue;
        if (first < 0) first = i;
        last = i;
        if (fills.has(i)) continue;
        const fill = owner.createElement("div");
        fill.style.cssText =
          "left:" +
          (r.left - 6) +
          "px;top:" +
          r.top +
          "px;width:" +
          (r.right - r.left + 12) +
          "px;height:" +
          (r.bottom - r.top) +
          "px";
        overlay.append(fill);
        fills.set(i, fill);
      }
      for (const [i, el] of fills)
        if (i < first || i > last) {
          el.remove();
          fills.delete(i);
        }
    }
    function update() {
      const more = scrollEdge(scroll, x, y);
      draw();
      if (more && !events.signal.aborted) raf = requestAnimationFrame(update);
    }
    function schedule() {
      if (active && !raf) raf = requestAnimationFrame(update);
    }
    stop = end;
    event.preventDefault();
    target.setPointerCapture(event.pointerId);
    owner.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId !== event.pointerId) return;
        x = e.clientX;
        y = e.clientY;
        if (!active) {
          if (Math.hypot(x - sx, y - sy) < 4) return;
          if (!materialize()) return end();
          if (editor.isDestroyed || !editor.isEditable) return end();
          doc = view.state.doc;
          const column = root.getBoundingClientRect();
          const delta = (scroll?.scrollTop ?? 0) - initial;
          for (const r of documentRows(doc)) {
            const node = view.nodeDOM(r.from);
            if (!(node instanceof HTMLElement)) continue;
            const b = node.getBoundingClientRect();
            if (!b.height) continue;
            rows.push({
              ...r,
              top: b.top + delta,
              bottom: b.bottom + delta,
              left: column.left,
              right: column.right,
            });
          }
          active = true;
          owner.body.dataset.marquee = "1";
          owner.body.append(overlay);
        }
        schedule();
      },
      opts,
    );
    owner.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId !== event.pointerId) return;
        if (editor.isDestroyed || !editor.isEditable || view.state.doc !== doc)
          return end();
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
        draw();
        end();
        if (first < 0) {
          clear();
          return;
        }
        const a = doc.resolve(rows[first].from),
          b = doc.resolve(rows[last].to);
        if (
          !a.depth &&
          !b.depth &&
          a.nodeAfter?.attrs.id &&
          b.nodeBefore?.attrs.id
        ) {
          const [anchorId, headId] = [
            a.nodeAfter.attrs.id,
            b.nodeBefore.attrs.id,
          ];
          paint(
            y + (scroll?.scrollTop ?? 0) - initial < sy
              ? { anchorId: headId, headId: anchorId }
              : { anchorId, headId },
          );
        } else {
          const selection = MarqueeRows.between(doc, a.pos, b.pos);
          view.dispatch(
            view.state.tr
              .setSelection(selection)
              .setMeta("addToHistory", false),
          );
        }
        view.focus();
      },
      opts,
    );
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
    target.addEventListener("lostpointercapture", end, opts);
    owner.addEventListener("pointercancel", end, opts);
    scroll?.addEventListener("scroll", schedule, opts);
    window.addEventListener("blur", end, opts);
  };
  page.addEventListener("pointerdown", down, true);
  return () => {
    stop?.();
    page.removeEventListener("pointerdown", down, true);
  };
}
