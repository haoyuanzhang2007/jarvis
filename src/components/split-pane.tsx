"use client";

import { createContext, useLayoutEffect, useRef, useState } from "react";
import { desktopLabel } from "@/lib/desktop-locale";

// Only the focused pane may provide row selection to the assistant. The same
// database can be open twice with different views and selections.
export const ActiveDocument = createContext(true);
export const RowDock = createContext<((visible: boolean) => void) | null>(null);

const SPLIT_KEY = "latent:side-peek-width";
const clamp = (value: number) => Math.min(74, Math.max(26, value));

/** A real separator shared by document and database side peeks. */
export function useSplitPane(locale: string) {
  const outer = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(50);
  const drag = useRef<number | null>(null);
  const stage = useRef<HTMLElement | null>(null);
  const releaseStage = () => {
    if (stage.current) delete stage.current.dataset.splitResizing;
    stage.current = null;
  };
  useLayoutEffect(() => releaseStage, []);
  const latest = useRef(width);
  const resize = (value: number) => {
    const next = clamp(value);
    latest.current = next;
    setWidth(next);
    try { localStorage.setItem(SPLIT_KEY, String(next)); } catch { /* Session only. */ }
  };

  useLayoutEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SPLIT_KEY));
      if (saved >= 26 && saved <= 74) { latest.current = saved; setWidth(saved); }
    } catch { /* The half-width default still works. */ }
  }, []);
  const handle = (
    <div className="document-peek-handle" role="separator" aria-orientation="vertical"
      aria-label={desktopLabel(locale, "Resize side peek")} aria-valuenow={Math.round(width)} aria-valuemin={26} aria-valuemax={74}
      tabIndex={0} onDoubleClick={() => resize(50)} onKeyDown={event => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home") {
          event.preventDefault();
          resize(event.key === "Home" ? 50 : width + (event.key === "ArrowLeft" ? 3 : -3));
        }
      }} onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        drag.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        outer.current?.setAttribute("data-resizing","true");
        stage.current = event.currentTarget.closest<HTMLElement>(".workspace-stage");
        if (stage.current) stage.current.dataset.splitResizing = "true";
      }} onPointerMove={event => {
        const parent = stage.current;
        if (drag.current !== event.pointerId || !parent) return;
        const rect = parent.getBoundingClientRect();
        const rtl = getComputedStyle(parent).direction === "rtl";
        const distance = rtl ? event.clientX - rect.left : rect.right - event.clientX;
        latest.current = clamp(100 * distance / rect.width);
        setWidth(latest.current);
      }} onLostPointerCapture={() => {
        if (drag.current === null) return;
        drag.current = null;
        outer.current?.removeAttribute("data-resizing");
        releaseStage();
        resize(latest.current);
      }}/>
  );
  return { outer, width, handle };
}
