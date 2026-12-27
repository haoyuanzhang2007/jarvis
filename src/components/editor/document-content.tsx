"use client";

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createContentComponent, EditorContent, type Editor } from "@tiptap/react";

type DesktopEditor = Editor & {
  contentComponent?: ReturnType<typeof createContentComponent>;
  isEditorContentInitialized?: boolean;
};

// A desktop document owns one editor for its entire lifetime. Create
// Tiptap's React portal store before the initial ProseMirror view so all
// nodes can render in that pass, including nested tables and formulas.
export function prepareDocumentView({ editor }: { editor: DesktopEditor }) {
  editor.contentComponent = createContentComponent();
}

function DesktopContent({ editor, store }: {
  editor: DesktopEditor;
  store: ReturnType<typeof createContentComponent>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const portals = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  useLayoutEffect(() => {
    if (!host.current || editor.isDestroyed) return;
    host.current.appendChild(editor.view.dom);
    editor.setOptions({ element: host.current });
    editor.isEditorContentInitialized = true;
    return () => {
      // Keep the original view intact for pending saves. useEditor owns
      // destruction. Rebuilding without node views on the way out would
      // recreate the old document just before the new one becomes visible.
      editor.isEditorContentInitialized = false;
    };
  }, [editor]);

  return <><div ref={host} />{Object.values(portals)}</>;
}

export function DocumentContent({ editor, desktop }: { editor: DesktopEditor; desktop: boolean }) {
  // Retain the built-in view (including its mobile input plugin) on the
  // web, in template editors and for collaborative sessions.
  if (!desktop || !editor.contentComponent) return <EditorContent editor={editor} />;
  return <DesktopContent editor={editor} store={editor.contentComponent} />;
}
