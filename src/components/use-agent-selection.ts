"use client";

import { useEffect, useRef, useState } from "react";
import { SELECTION_CHANGED, liveEditors } from "@/lib/live-pages";
import { contentHashOf } from "@/lib/page-snapshots";
import type { SelectionAnchor } from "@/lib/agent-selection";

function capture(pageId: string) {
  const live = liveEditors.get(pageId);
  if (!live || live.editor.isDestroyed) return null;
  const pick = live.selection?.();
  if (!pick) return null;
  const head = live.editor.state.doc;
  return {
    ...pick,
    dismiss() {
      if (live.editor.isDestroyed || live.editor.state.doc !== head || liveEditors.get(pageId)?.editor !== live.editor) return;
      if (JSON.stringify(live.selection?.()?.range) === JSON.stringify(pick.range)) live.clearSelection?.();
    },
    anchor(): SelectionAnchor | undefined {
      if (live.editor.isDestroyed || live.editor.state.doc !== head || liveEditors.get(pageId)?.editor !== live.editor ||
          live.pending()) return;
      return { pageId, range: pick.range, hash: contentHashOf(JSON.parse(live.saved())) };
    },
  };
}

export function useAgentSelection(pageId: string | null, enabled: boolean) {
  const [pick, setPick] = useState<ReturnType<typeof capture>>(null);
  const latest = useRef<typeof pick>(null);
  useEffect(() => {
    if (!pageId || !enabled) {
      latest.current = null;
      setPick(null);
      return;
    }
    const update = (event?: Event) => {
      if (event && (event as CustomEvent).detail !== pageId) return;
      latest.current = capture(pageId);
      setPick(latest.current);
    };
    update();
    window.addEventListener(SELECTION_CHANGED, update);
    return () => window.removeEventListener(SELECTION_CHANGED, update);
  }, [pageId, enabled]);

  const release = () => {
    // A new selection made while the send was in flight belongs to the next
    // prompt. Never collapse it or move focus back out of the composer.
    if (!pick || latest.current !== pick) return;
    latest.current = null;
    pick.dismiss();
    setPick(current => current === pick ? null : current);
  };
  return {
    current: enabled && pick?.pageId === pageId ? pick : null,
    clear: release,
    consume: release,
  };
}

