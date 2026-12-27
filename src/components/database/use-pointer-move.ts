"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointer } from "react";

type Move = {
  /** Bounding box and visual snapshot for a card, row or header. */
  item: HTMLElement;
  scope: HTMLElement;
  hideGhost?: boolean;
  start: () => void;
  update: (over: Element | null, point: { x: number; y: number }, drop: boolean) => void;
  finish: () => void;
};

export function scrollStep(position: number, min: number, max: number) {
  const band = Math.min(40, (max - min) / 3);
  if (band < 4 || position < min - 4 || position > max + 4) return 0;
  const edge = position < min + band ? position - min - band : position > max - band ? position - max + band : 0;
  return Math.round(12 * Math.max(-1, Math.min(1, edge / band)));
}

function scrollParents(item: HTMLElement) {
  const parents: HTMLElement[] = [];
  for (let el = item.parentElement; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY + style.overflowX)) parents.push(el);
  }
  return parents;
}

function scrollAt(parents: HTMLElement[], x: number, y: number) {
  let horizontal = false;
  let vertical = false;
  for (const node of parents) {
    if (!node.isConnected) continue;
    const r = node.getBoundingClientRect();
    if (x < r.left - 4 || x > r.right + 4 || y < r.top - 4 || y > r.bottom + 4) continue;
    if (!horizontal && node.scrollWidth > node.clientWidth) {
      const before = node.scrollLeft;
      const dx = scrollStep(x, r.left, r.right);
      if (dx) node.scrollLeft += dx;
      horizontal = before !== node.scrollLeft;
    }
    if (!vertical && node.scrollHeight > node.clientHeight) {
      const before = node.scrollTop;
      const dy = scrollStep(y, r.top, r.bottom);
      if (dy) node.scrollTop += dy;
      vertical = before !== node.scrollTop;
    }
  }
  return horizontal || vertical;
}

export function suppressDragClick(scope: HTMLElement) {
  // The final pointer-up can generate a click on the captured card.
  const clear = () => {
    window.removeEventListener("click", suppress, true);
    window.removeEventListener("pointerdown", clear, true);
  };
  const suppress = (e: MouseEvent) => {
    if (e.detail && scope.contains(e.target as Node)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    clear();
  };
  window.addEventListener("click", suppress, true);
  window.addEventListener("pointerdown", clear, true);
  window.setTimeout(clear, 300);
}

/** Local pointer drags never put workspace content on the operating system
 * pasteboard. A click stays a normal link/button until movement passes 4px. */
export function usePointerMove() {
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []);
  return useCallback((event: ReactPointer<HTMLElement>, move: Move) => {
    if (!event.isPrimary || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
    stop.current?.();
    const { item, scope } = move;
    const { pointerId, clientX: x0, clientY: y0, currentTarget: handle } = event;
    const body = document.body;
    let previous: string | undefined;
    let ghost: HTMLElement | null = null;
    let x = x0, y = y0, frame = 0;
    let parents: HTMLElement[] = [];
    const prevent = (e: Event) => e.preventDefault();
    const update = (drop: boolean) => {
      const target = document.elementFromPoint(x, y);
      move.update(target && scope.contains(target) ? target : null, { x, y }, drop);
    };
    const scroll = () => {
      if (!ghost) return;
      if (scrollAt(parents, x, y)) update(false);
      frame = requestAnimationFrame(scroll);
    };
    const start = () => {
      const r = item.getBoundingClientRect();
      ghost = item.cloneNode(true) as HTMLElement;
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      if (move.hideGhost) ghost.style.visibility = "hidden";
      ghost.removeAttribute("id");
      ghost.removeAttribute("data-flip-id");
      ghost.querySelectorAll("[id], [data-flip-id]").forEach(el => {
        el.removeAttribute("id");
        el.removeAttribute("data-flip-id");
      });
      ghost.classList.add("db-drag-ghost");
      Object.assign(ghost.style, {
        left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px",
      });
      parents = scrollParents(item);
      previous = body.dataset.dragging;
      body.dataset.dragging = "1";
      body.dataset.arranging = "true";
      body.append(ghost);
      if (handle.isConnected && handle.hasPointerCapture && !handle.hasPointerCapture(pointerId)) {
        try { handle.setPointerCapture(pointerId); } catch { /* Window listeners still track this gesture. */ }
      }
      move.start();
      frame = requestAnimationFrame(scroll);
    };
    const track = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX; y = e.clientY;
      if (!ghost && Math.hypot(x - x0, y - y0) < 4) return;
      if (!item.isConnected) { cancel(); return; }
      if (!ghost) start();
      e.preventDefault();
      if (ghost) (ghost as HTMLElement).style.transform = `translate3d(${x - x0}px, ${y - y0}px, 0)`;
      update(false);
    };
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", cancel);
      item.removeEventListener("dragstart", prevent);
      item.removeEventListener("selectstart", prevent);
      stop.current = undefined;
      if (!ghost) return;
      cancelAnimationFrame(frame);
      ghost.remove();
      ghost = null;
      if (previous === undefined) delete body.dataset.dragging;
      else body.dataset.dragging = previous;
      delete body.dataset.arranging;
      suppressDragClick(scope);
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      try { if (commit && scope.isConnected) update(true); } finally { move.finish(); }
    };
    const cancel = () => end(false);
    const release = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX; y = e.clientY;
      end(true);
    };
    const key = (e: KeyboardEvent) => {
      if (ghost && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    item.addEventListener("dragstart", prevent);
    item.addEventListener("selectstart", prevent);
    window.addEventListener("pointermove", track, { capture: true, passive: false });
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    stop.current = cancel;
  }, []);
}

/** A grip can be a child of the actual item (list rows, property names). */
export function useSlotMove(
  container: React.RefObject<HTMLElement | null>, selector: string, ids: string[],
  move: (from: string, to: string) => void,
) {
  const begin = usePointerMove();
  const [drag, setDrag] = useState("");
  const [over, setOver] = useState("");
  const grab = (event: ReactPointer<HTMLElement>, id: string) => {
    const item = event.currentTarget.closest<HTMLElement>(selector);
    if (!item || !ids.includes(id) || !container.current || !container.current.contains(event.target as Node)) return;
    begin(event, {
      item, scope: container.current,
      start: () => setDrag(id),
      finish: () => { setDrag(""); setOver(""); },
      update: (target, _point, commit) => {
        const el = target?.closest<HTMLElement>(selector);
        const to = el?.dataset.flipId ?? el?.dataset.dbColumn ?? "";
        const candidate = to !== id && ids.includes(to) ? to : "";
        if (commit && candidate) move(id, candidate);
        else setOver(candidate);
      },
    });
  };
  return { drag, over, grab };
}
