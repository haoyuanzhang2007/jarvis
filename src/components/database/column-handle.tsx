"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { clampWidth, DEFAULT_MAX_WIDTH, DEFAULT_MIN_WIDTH } from "@/lib/column-layout";
import { moveDivider } from "@/lib/fit-columns";
import { suppressDragClick } from "./use-pointer-move";

/** One delegated listener covers the header and the edges of virtual rows.
 * Resize the colgroup directly until release, then save one layout change. */
export function useColumnDrag(
  widths: number[], total: number, enabled: boolean[], commit: (next: number[]) => void,
) {
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  return (event: ReactPointerEvent<HTMLTableElement>) => {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof HTMLElement)) return;
    const handle = event.target;
    const grid = event.currentTarget;
    const index = Number(handle.dataset.dbResize);
    if (!enabled[index] || handle.closest("table") !== grid) return;
    const rtl = getComputedStyle(grid).direction === "rtl";
    const edge = handle.getBoundingClientRect();
    if (handle.tagName === "TD" && Math.abs(event.clientX - (rtl ? edge.left : edge.right)) > 5) return;
    event.preventDefault();
    event.stopPropagation();
    active.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    const x = event.clientX, pointer = event.pointerId;
    const cols = grid.querySelectorAll<HTMLElement>(":scope > colgroup > col");
    const ids = widths.map((_, i) => i).filter(i => enabled[i]);
    const sizes = ids.map(i => widths[i]);
    const position = ids.indexOf(index);
    const direction = rtl ? -1 : 1;
    const boundary = handle.tagName === "TD" ? (rtl ? edge.left : edge.right) : (edge.left + edge.right) / 2;
    const left = boundary - grid.getBoundingClientRect().left;
    let last = widths;
    let cancelled = false;
    const preview = (next: number[]) => {
      let size = total;
      next.forEach((width, i) => {
        if (width !== last[i]) cols[i].style.width = width + "px";
        size += width - widths[i];
      });
      if (size + "px" !== grid.style.width) grid.style.width = size + "px";
      grid.style.setProperty("--db-divider-x", (left + direction * (next[index] - widths[index])) + "px");
      last = next;
    };
    const move = (e: PointerEvent) => {
      if (pointer !== e.pointerId || cancelled) return;
      const next = widths.slice();
      moveDivider(sizes, position, direction * (e.clientX - x), DEFAULT_MIN_WIDTH, DEFAULT_MAX_WIDTH)
        .forEach((width, i) => { next[ids[i]] = width; });
      preview(next);
    };
    const cancel = () => controller.abort();
    signal.addEventListener("abort", () => {
      active.current = null;
      preview(widths);
      delete grid.dataset.resizing;
      grid.style.removeProperty("--db-divider-x");
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    }, { once: true });
    grid.dataset.resizing = "true";
    preview(widths);
    handle.setPointerCapture(pointer);
    const options = { capture: true, signal };
    handle.addEventListener("lostpointercapture", cancel, options);
    window.addEventListener("pointercancel", e => { if (e.pointerId === pointer) cancel(); }, options);
    window.addEventListener("blur", cancel, options);
    window.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      // Keep capture until release so Escape cannot turn the remaining
      // gesture into a click that opens the row behind the divider.
      cancelled = true;
      preview(widths);
      delete grid.dataset.resizing;
    }, options);
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", e => {
      if (e.pointerId !== pointer) return;
      move(e);
      const result = last;
      if (handle.tagName === "TD") suppressDragClick(grid);
      cancel();
      if (grid.isConnected && result[index] !== widths[index]) commit(result);
    }, options);
  };
}

export function ColumnHandle({ label, width, index, fit, commit }: {
  label: string;
  width: number;
  index: number;
  fit: () => number;
  commit: (width: number) => void;
}) {
  return <span role="separator" data-db-resize={index} tabIndex={0} aria-orientation="vertical" className="db-column-handle"
    aria-valuenow={width} aria-valuemin={DEFAULT_MIN_WIDTH} aria-valuemax={DEFAULT_MAX_WIDTH}
    title={label + " · Drag to resize, double-click to fit"} aria-label={label}
    onDoubleClick={event => { event.stopPropagation(); commit(clampWidth(fit())); }}
    onKeyDown={event => {
      if (event.key === "Enter") commit(clampWidth(fit()));
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const step = event.shiftKey ? 32 : 8;
        commit(clampWidth(width + (event.key === "ArrowLeft" ? -step : step)));
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }}
  />;
}
