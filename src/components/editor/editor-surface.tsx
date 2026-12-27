"use client";

import dynamic from "next/dynamic";
import { useState, type ComponentProps } from "react";
import { loadedEditor } from "./preload-editor";

// Both documents and databases use the [pageId] route. A server import
// alone gives them the same client bundle. Keep SSR and the matching code
// preload for documents, without downloading TipTap to open a table.
const LazyEditor = dynamic(() =>
  import("./page-editor").then(mod => mod.PageEditor),
);

// React.lazy suspends once on first render even if an earlier import has
// resolved. On a warm navigation use that component on the very first pass.
export function PageEditor(props: ComponentProps<typeof LazyEditor>) {
  const [Surface] = useState(() => loadedEditor() ?? LazyEditor);
  return <Surface {...props} />;
}
