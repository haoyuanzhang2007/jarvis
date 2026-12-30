"use client";

import { MATERIALIZE_BLOCK_EVENT } from "@/lib/editor-events";
import { EASE } from "@/lib/design-tokens";
import { useEffect } from "react";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
import { parseBlockDeepLink } from "@/lib/deep-links";
import { toggleHeadingPluginKey } from "./extensions/custom-blocks";
import { revealPostAt } from "@/components/x-post/folding";
import { forEachAddressableBlock } from "./extensions/block-ids";

export function revealBlock(view: EditorView, blockId: string, commentId?:string) {
  if (view.isDestroyed || !blockId) return false;
  let position = -1;
  let reveal = blockId;
  forEachAddressableBlock(view.state.doc, (node, offset, parentId) => {
    if (position < 0 && node.attrs.id === blockId) {
      position = offset;
      reveal = parentId || blockId;
    }
  });
  if (position < 0) return false;
  if (toggleHeadingPluginKey.getState(view.state)?.collapsed.size) {
    view.dispatch(view.state.tr.setMeta(toggleHeadingPluginKey, { reveal })
      .setMeta("addToHistory", false));
  }
  const target = view.nodeDOM(position);
  if (target instanceof HTMLElement && target.matches("template,[data-run]")) {
    const previous = view.state.doc;
    view.dom.dispatchEvent(new Event(MATERIALIZE_BLOCK_EVENT));
    // Resolving directory slots changes all subsequent PM offsets.
    if (view.state.doc !== previous)
      forEachAddressableBlock(view.state.doc, (node, offset) => {
        if (node.attrs.id === blockId) position = offset;
      });
  }
  const block = view.nodeDOM(position);
  if (!(block instanceof HTMLElement)) return false;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (commentId) {
    const id = CSS.escape(commentId);
    const quote = block.querySelector('[data-comment-id="'+id+'"],[data-comment-ids~="'+id+'"]');
    if (quote) {
      revealPostAt(quote);
      quote.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduced ? "instant" : "smooth" });
      return true;
    }
  }
  revealPostAt(block);
  block.scrollIntoView({ block: "center", inline: "nearest", behavior: reduced ? "instant" : "smooth" });
  // No DOM attributes here. ProseMirror watches for mutations in the editor.
  const color = getComputedStyle(block).getPropertyValue("--selection-soft").trim() || "rgb(86 165 240 / 16%)";
  block.animate?.([
    { backgroundColor: color, offset: 0 },
    { backgroundColor: color, offset: reduced ? 0.99 : 0.5 },
    { offset: 1 },
  ], { duration: reduced ? 950 : 2000, easing: EASE.smooth });
  return true;
}

export function followBlock(view: EditorView, id: string, inPeek: boolean) {
  if (!revealBlock(view, id)) return false;
  const hash = "#" + encodeURIComponent(id);
  // A peek lives at the database URL. Keep its scroll local to that drawer.
  if (!inPeek && location.hash !== hash) history.pushState(null, "", hash);
  return true;
}

export function useBlockNavigation(editor: Editor | null, pageId: string, inPeek: boolean) {
  useEffect(() => {
    if (!editor || inPeek) return;
    let frame = 0;
    let waiting = false;
    const locate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const link = parseBlockDeepLink(location.href);
        waiting = Boolean(link.ok && link.pageId === pageId && link.blockId &&
          !revealBlock(editor.view, link.blockId));
      });
    };
    const onContent = () => { if (waiting) locate(); };
    locate();
    // The first collaborative document can arrive after the editor mounts.
    editor.on("update", onContent);
    window.addEventListener("hashchange", locate);
    window.addEventListener("popstate", locate);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("update", onContent);
      window.removeEventListener("hashchange", locate);
      window.removeEventListener("popstate", locate);
    };
  }, [editor, pageId, inPeek]);
}
