"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Editor } from "@tiptap/react";
import { blankRange, lineBounds } from "./line-edit";
import { placeFloating } from "@/lib/floating";

/** Keep keyboard focus at the caret while exposing the active option in a
 * portal. Pass no input while the IME owns the arrow keys. */
export function useCaretListbox(
  input: HTMLElement | undefined,
  listId: string,
  optionId: string | undefined,
) {
  useLayoutEffect(() => {
    if (!input || !optionId) return;
    const attributes = {
      "aria-autocomplete": "list",
      "aria-controls": listId,
      "aria-activedescendant": optionId,
    };
    const revert = Object.entries(attributes).map(([name, value]) => {
      const previous = input.getAttribute(name);
      input.setAttribute(name, value);
      return () => {
        if (input.getAttribute(name) !== value) return;
        if (previous == null) input.removeAttribute(name);
        else input.setAttribute(name, previous);
      };
    });
    return () => revert.forEach(restore => restore());
  }, [input, listId, optionId]);
}

/** Anchor the command list at the slash while its input grows. The date completion follows the caret. */
export function useCaretMenu(
  editor: Editor,
  range: { from: number; to?: number; block?: boolean; center?: boolean; gap?: number } | null,
  close: () => void,
  menuWidth: number,
  menuHeight: number,
  followCaret: boolean | 'mention' | 'emoji' = false,
) {
  const panel = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ style: CSSProperties; above: boolean; input?: CSSProperties; hideHint?: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!range) { setPlacement(null); return; }
    let frame = 0;
    const position = () => {
      if (editor.isDestroyed) return;
      try {
        const anchor = range.block && editor.view.nodeDOM(range.from);
        const coords = anchor instanceof Element
          ? anchor.getBoundingClientRect() : editor.view.coordsAtPos(followCaret ? range.to ?? range.from : range.from);
        const viewport = { width: window.innerWidth, height: window.innerHeight };
        const scroller = editor.view.dom.closest("[data-row-id][role=complementary], main")?.getBoundingClientRect();
        const top = (scroller?.top ?? 0) + (followCaret && !editor.view.dom.closest(".db-peek") ? 44 : 0);
        const gap = range.gap??(followCaret==='emoji'?5:followCaret ? 11 : 6);
        const bottom = scroller?.bottom ?? viewport.height;
        // A resize, a scroll or a temporarily hidden window can move the
        // trigger out of view without invalidating the text or selection.
        if (coords.bottom < top || coords.top > bottom || viewport.width < 50 ||
            viewport.height < 50 || bottom <= top) {
          setPlacement(null);
          return;
        }
        const width = Math.min(menuWidth, viewport.width - 16);
        const height = Math.min(menuHeight, Math.max(
          1, coords.top - top - gap - 9, bottom - coords.bottom - gap - 9,
        ));
        const startRect=followCaret===true&&!range.block?editor.view.coordsAtPos(range.from,1):null;
        const left=startRect && Math.abs(startRect.top-coords.top)<4 ? startRect.left : coords.left;
        const placed = placeFloating({
          anchor: { top: coords.top - top, left: left - (followCaret === 'mention' ? 9 : followCaret === 'emoji' ? -4 : followCaret ? 8 : 0), width:range.center?coords.right-coords.left:2, height: coords.bottom - coords.top },
          size: { width, height },
          viewport: { width: viewport.width, height: bottom - top },
          preferred: "bottom", align:range.center?"center":"start", gap, padding: 8,
        });
        let input: CSSProperties | undefined;
        let hideHint = false;
        if (followCaret && range.to && range.to > range.from) {
          // Keep the slash hint out of ProseMirror's DOM, history and IME
          // composition. It can never leak into pasted or serialized text.
          const start = startRect ?? editor.view.coordsAtPos(range.from, 1);
          const caret = editor.state.doc.resolve(range.to);
          const font = getComputedStyle(editor.view.domAtPos(range.from).node.parentElement ?? editor.view.dom);
          if (Math.abs(start.top - coords.top) < 4 && coords.left >= start.left) {
            const width = Math.max(1, coords.left - start.left);
            input = {
              top: start.top - 4, left: start.left - 5, height: start.bottom - start.top + 8,
              paddingInlineStart: width + 5, paddingInlineEnd: 5,
              maxWidth: Math.max(1, (scroller?.right ?? viewport.width) - start.left - 8),
              fontSize: font.fontSize,
            };
            const { end } = lineBounds(caret.parent, caret.parentOffset);
            const hasSuffix = !blankRange(caret.parent, caret.parentOffset, end);
            if (followCaret === true) {
              // Keep the caret clear. Never squeeze a hint into the slash's
              // padding or paint it across the following word in a split pane.
              const right = Math.min(scroller?.right ?? viewport.width, viewport.width);
              hideHint = hasSuffix || right - coords.left < parseFloat(font.fontSize) * 7 + 16;
              if (!hideHint) input.paddingInlineStart = width + 9;
            } else if (followCaret === "mention") {
              const right = Math.min(scroller?.right ?? viewport.width, viewport.width);
              hideHint = hasSuffix || right - coords.left < parseFloat(font.fontSize) * 2 + 10;
            } else if (hasSuffix) input.width = width + 10;
          }
        }
        setPlacement({
          input,
          hideHint,
          above: placed.flipped,
          style: {
            width, maxHeight: height, left: placed.left,
            ...(placed.flipped ? { bottom: viewport.height - coords.top + gap } : { top: top + placed.top }),
          },
        });
      } catch { close(); }
    };
    const schedule = (event?: Event) => {
      if (event?.target instanceof Node && panel.current?.contains(event.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) close();
    };
    position();
    const observer = new ResizeObserver(() => schedule());
    observer.observe(editor.view.dom);
    // The new block can animate from zero to its final height while the
    // editor itself stays at min-height. Follow the actual anchor as well.
    if (range.block && !editor.isDestroyed && range.from <= editor.state.doc.content.size) {
      const anchor = editor.view.nodeDOM(range.from);
      if (anchor instanceof Element) observer.observe(anchor);
    }
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [editor, range, close, menuWidth, menuHeight, followCaret]);

  return { panel, placement };
}
