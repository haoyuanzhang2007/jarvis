"use client";

import { lazyClient } from "@/components/ui/lazy-client";
import type { UmlDiagramViewProps } from "./uml-diagram-view";

function UmlPlaceholder() {
  return (
    <div
      className="latent-uml flex min-h-80 items-center justify-center rounded-control border border-border bg-surface text-xs text-muted"
      data-uml-diagram="loading"
      aria-busy="true"
    >
      UML diagram
    </div>
  );
}

// Share the editor and read-only diagram code. Plain articles, the first
// chat message and database views have no need for the flow canvas.
export const UmlDiagramView = lazyClient<UmlDiagramViewProps>(
  () => import("./uml-diagram-view").then((mod) => mod.UmlDiagramView),
  UmlPlaceholder,
);
