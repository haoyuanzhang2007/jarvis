"use client";

import dynamic from "next/dynamic";
import { lazyClient } from "@/components/ui/lazy-client";
import type { ComponentProps } from "react";
import { Skeleton } from "@/components/ui/skeleton";

type DatabaseViewProps = ComponentProps<
  typeof import("@/components/database/database-view").DatabaseView
>;

function DatabaseViewFallback() {
  return (
    <div aria-busy="true" className="mt-4">
      <Skeleton variant="table" rows={8} cols={5} />
    </div>
  );
}

const DatabaseView = lazyClient<DatabaseViewProps>(
  () =>
    import("@/components/database/database-view").then(
      (mod) => mod.DatabaseView,
    ),
  DatabaseViewFallback,
);

// Row pages still render their properties on the server. Keep their grid
// controls out of the initial chunk for unrelated text documents.
export const RowPageProperties = dynamic(
  () => import("./row-page-properties").then(mod => mod.RowPageProperties),
);

export function preloadDatabase() {
  void DatabaseView.preload();
}

/**
 * Light client boundary for a database page. The route imports this module
 * only; `DatabaseView` (and every view renderer it owns) stays in an async
 * chunk that an editor page never requests.
 */
export function DatabaseSurface(props: DatabaseViewProps) {
  return <DatabaseView key={props.databasePageId} {...props} />;
}
