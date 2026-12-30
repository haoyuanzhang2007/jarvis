"use client";

import { isTauri } from "@tauri-apps/api/core";

let loading: Promise<void> | undefined;
let warmEditor: typeof import("./page-editor").PageEditor | undefined;

// Read once at mount. Never replace an active editor after a late preload.
export function loadedEditor() { return warmEditor; }

// Direct desktop navigation and hover use the same ready component.
// Caching only code avoids a second placeholder commit on every revisit.
export function loadDesktopEditor() {
  return import("./page-editor").then(module => (warmEditor = module.PageEditor));
}

// Warm only the shared editor code on navigation intent. No page id, body
// data or speculative route request. A failed chunk must not block a retry.
export function preloadEditor() {
  if (loading) return loading;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  // Local resources only. Keep web hovers light and let desktop startup
  // overlap the tool imports with preparation of the rest of the shell.
  const desktop = isTauri();
  loading = Promise.all([
    import("./page-editor").then(module => {
      warmEditor = module.PageEditor;
      if (desktop) return module.preloadEditingTools();
    }),
    import("../page-title"),
    import("../version-history"),
    import("../deferred-backlinks"),
    import("../deferred-comment-panel").then(module => {
      if (desktop) return module.preloadDesktopDiscussions();
    }),
    import("../discussions/display"),
    import("../discussions/document"),
  ]).then(() => undefined, () => { loading = undefined; });
  return loading;
}
