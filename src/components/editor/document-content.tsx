"use client";

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { EditorContent, type Editor } from "@tiptap/react";
import { attachLongEquations, prepareLongEquations } from "./long-equations";
import { watchEquationWindow } from "./equation-window";
import type { BlockWindow } from "./block-window";
import { documentFeatures } from "./document-features";
import { documentPortals } from "./document-portals";

type DesktopEditor = Editor & {
  contentComponent?: ReturnType<typeof documentPortals>;
  isEditorContentInitialized?: boolean;
};

// A desktop document owns one editor for its entire lifetime. Create
// Tiptap's React portal store before the initial ProseMirror view so all
// nodes can render in that pass, including nested tables and formulas.
export function prepareDocumentView({ editor }: { editor: DesktopEditor }, blockWindow?: BlockWindow) {
  if (blockWindow) prepareLongEquations(editor);
  editor.contentComponent = documentPortals();
}

// Mount the editor as the first sibling. Layout effects run child-first:
// a parent effect would run after the chart/PDF portals, leaving them with
// a detached element and the narrower, non-document preload policy.
function DocumentHost({ editor, blockWindow }: { editor: DesktopEditor; blockWindow?: BlockWindow }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!host.current || editor.isDestroyed) return;
    const stopMath = !blockWindow && documentFeatures(editor.state.doc).equations.length >= 64
      ? watchEquationWindow(editor, host.current) : undefined;
    host.current.appendChild(editor.view.dom);
    const stopEquations = blockWindow && attachLongEquations(editor);
    const stopWindow = blockWindow?.attach(editor);
    // Only the DOM parent changed. setOptions would re-run all PM plugin
    // views twice against the same state just to update this reference.
    editor.options.element = host.current;
    editor.isEditorContentInitialized = true;
    return () => {
      // Keep the original view intact for pending saves. useEditor owns
      // destruction. Rebuilding without node views on the way out would
      // recreate the old document just before the new one becomes visible.
      stopWindow?.();
      stopEquations?.();
      stopMath?.();
      editor.isEditorContentInitialized = false;
    };
  }, [editor, blockWindow]);

  return <div ref={host} />;
}

function DesktopContent({ editor, store, blockWindow }: {
  blockWindow?: BlockWindow;
  editor: DesktopEditor;
  store: ReturnType<typeof documentPortals>;
}) {
  const portals = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  return <><DocumentHost editor={editor} blockWindow={blockWindow} />{Object.values(portals)}</>;
}

export function DocumentContent({ editor, desktop, blockWindow }: { editor: DesktopEditor; desktop: boolean; blockWindow?: BlockWindow }) {
  // Retain the built-in view (including its mobile input plugin) on the
  // web, in template editors and for collaborative sessions.
  if (!desktop || !editor.contentComponent) return <EditorContent editor={editor} />;
  return <DesktopContent editor={editor} blockWindow={blockWindow} store={editor.contentComponent} />;
}
