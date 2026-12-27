"use client";

import { lazyClient } from "@/components/ui/lazy-client";

// The editor renders its own document. Only a mirrored page or a synced
// snapshot needs the separate, read-only document renderer.
export const EmbeddedDocument = lazyClient(
  () => import("@/components/doc-renderer").then(mod => mod.DocRenderer),
  () => <div className="latent-page-embed-loading" aria-busy="true" />,
);
