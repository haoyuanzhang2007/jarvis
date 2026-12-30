"use client";

import type { NodeViewProps } from "@tiptap/react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { revealPostEvent, shouldFoldPost } from "./folding";

function readChoice(key: string) {
  try {
    return !!key && localStorage.getItem(key) === "open";
  } catch {
    return false;
  }
}

/** Fold only presentation. Do not change document content, history, exports,
 * search, AI context or the positions of any block and comment anchors. */
export function usePostFold(
  { editor, node, getPos }: NodeViewProps,
  pageId: string,
  postId?: string,
) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const chat = node.type.name === "chatShare";
  const eligible =
    !!postId &&
    !node.attrs.quoted &&
    (chat || node.content.size >= 240 || node.childCount >= 7);
  const key =
    eligible && node.attrs.id
      ? "jarvis:x-post:" + pageId + ":" + node.attrs.id + ":" + postId
      : "";
  const closed = long && !expanded;

  useLayoutEffect(() => {
    const box = ref.current;
    const body = box?.firstElementChild;
    if (!eligible || !box || !body) {
      setLong(false);
      return;
    }
    setExpanded(readChoice(key));
    const measure = () => {
      const height = body.getBoundingClientRect().height;
      setLong(chat ? height > 480 : shouldFoldPost(height, window.innerHeight));
    };
    const reveal = () => setExpanded(true);
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    window.addEventListener("resize", measure);
    box.addEventListener(revealPostEvent, reveal);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      box.removeEventListener(revealPostEvent, reveal);
    };
  }, [chat, eligible, key]);

  useLayoutEffect(() => {
    if (!closed) return;
    // Keyboard navigation or find-and-replace must never edit invisible text.
    const revealSelection = () => {
      const box = ref.current;
      if (!box || editor.isDestroyed) return;
      const start = getPos();
      if (start == null) return;
      const { head } = editor.state.selection;
      if (head <= start || head >= start + node.nodeSize) return;
      const caret = editor.view.coordsAtPos(head);
      if (caret.bottom > box.getBoundingClientRect().bottom - 40)
        setExpanded(true);
    };
    const revealFocus = (event: FocusEvent) => {
      const box = ref.current;
      if (
        box &&
        event.target instanceof Element &&
        event.target.getBoundingClientRect().bottom >
          box.getBoundingClientRect().bottom - 40
      )
        setExpanded(true);
    };
    const box = ref.current;
    box?.addEventListener("focusin", revealFocus);
    editor.on("selectionUpdate", revealSelection);
    return () => {
      editor.off("selectionUpdate", revealSelection);
      box?.removeEventListener("focusin", revealFocus);
    };
  }, [closed, editor, getPos, node.nodeSize]);

  const toggle = () => {
    const card = ref.current?.closest<HTMLElement>(".x-post-card");
    if (!card) return;
    const scroller = card.closest("main,.db-peek");
    const top = (scroller?.getBoundingClientRect().top ?? 0) + 56;
    const returnToStart = !closed && card.getBoundingClientRect().top < top;
    if (key) {
      try {
        if (closed) localStorage.setItem(key, "open");
        else localStorage.removeItem(key);
      } catch {
        /* Reading works even with storage disabled. */
      }
    }
    if (!closed || chat) {
      // WebKit can keep typing into a contenteditable range when clicking
      // a button inside it. For chats that also reveals the initial speaker
      // heading on expand. Drop only a selection inside this post.
      control.current?.focus({ preventScroll: true });
      const selection = card.ownerDocument.getSelection();
      if (selection?.rangeCount && selection.getRangeAt(0).intersectsNode(card))
        selection.removeAllRanges();
    }
    setExpanded(closed);
    if (returnToStart)
      requestAnimationFrame(() => {
        if (card.isConnected)
          card.scrollIntoView({ block: "start", behavior: "instant" });
      });
  };
  return { id, ref, control, long, closed, toggle };
}
