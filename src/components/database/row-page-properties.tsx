"use client";

import { useRowDiscussions } from "./use-row-discussions";
import { savedRow } from "@/lib/autofill-rules";
import { useAutofill } from "../use-autofill";
import { autofillOptions } from "@/lib/autofill-batch";
import { primaryColumn } from "@/lib/database-primary";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { setPropertyValueAction } from "@/server/actions/database";
import type { RelationData } from "@/server/queries";
import { useAction } from "@/lib/actions-client";
import { parseViewConfig } from "@/lib/database-query";
import { PeekProperties } from "./database-peek";
import type { DBProperty, DBRow } from "./database-types";
import { buildRelationState, rowValueReaders } from "./row-values";

export function RowPageProperties({
  locale, databasePageId, workspaceId, editable, row, properties, relationData, members, config,
}: {
  locale: string;
  databasePageId: string;
  workspaceId: string;
  editable: boolean;
  row: DBRow;
  properties: DBProperty[];
  relationData: Record<string, RelationData>;
  members: { id: string; name: string }[];
  config: unknown;
}) {
  const router = useRouter();
  const single = useMemo(() => [row], [row]);
  const [current] = useRowDiscussions(databasePageId, single, locale);
  const { run } = useAction(locale);
  const relations = useMemo(
    () => buildRelationState({ databaseId: databasePageId, properties, rows: [row], relationData }),
    [databasePageId, properties, relationData, row],
  );
  const readers = rowValueReaders(properties, relationData, relations);
  const primary = primaryColumn(properties);
  const {runMany}=useAutofill(workspaceId,locale);
  if (properties.length < 2) return null;
  return (
    <section className="db-row-properties">
      <PeekProperties rowId={row.id} discussed={current.discussed}
        locale={locale}
        workspaceId={workspaceId}
        editable={editable && !row.locked}
        onRunAi={async property=>{await runMany(databasePageId,autofillOptions([row],new Set(),property,primary?.id).view)}}
        primaryId={primary?.id ?? null}
        properties={properties}
        layout={parseViewConfig(config).propertyLayout}
        computedFor={property => readers.computedFor(row, property)}
        valueFor={propertyId => readers.valueFor(row, propertyId)}
        relationOptionsFor={propertyId => relationData[propertyId]?.options ?? []}
        peopleOptions={members}
        onChange={(propertyId, value) => run(
          () => setPropertyValueAction(row.id, propertyId, value),
          { onSuccess: () => {savedRow({rowId:row.id,databaseId:databasePageId,propertyId});router.refresh()} },
        )}
      />
    </section>
  );
}
