import { Check } from "lucide-react";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import { OptionChip } from "./status-cell";
import type { DBProperty } from "./database-types";

/** Read-only, compact rendering shared by list, board and gallery. */
export function CardField({ property, value, computed, gallery }: {
  property: DBProperty; value: unknown; computed?: string; gallery?: boolean;
}) {
  const display = computed ?? formatCell(value, property as QueryProperty);
  if (!display || (value == null && computed == null)) return null;
  const options = property.config?.options ?? [];
  const choice = (value ?? {}) as { optionId?: string; optionIds?: string[] };
  const selected = options.filter(option => option.id === choice.optionId ||
    (Array.isArray(choice.optionIds) && choice.optionIds.includes(option.id)));
  return (
    <div data-testid={gallery ? `gallery-badge-${property.id}` : undefined} className="db-gallery-field" title={property.name}>
      <dt className="sr-only">{property.name}</dt>
      <dd>
        {selected.length
          ? selected.map(option => <OptionChip key={option.id} option={option} status={property.type === "STATUS"} />)
          : property.type === "CHECKBOX" ? (
            <><span className="db-gallery-check" data-checked={!!(value as { checked?: boolean })?.checked}>
              {!!(value as { checked?: boolean })?.checked && <Check aria-hidden size={13} />}
            </span><span>{property.name}</span></>
          ) : <span>{display}</span>}
      </dd>
    </div>
  );
}
