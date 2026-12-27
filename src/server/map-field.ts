import type { Prisma, Property } from "@prisma/client";
import { mapField } from "@/lib/map-view";

/** Share creation across the desktop and the agent's transaction/undo journal. */
export async function ensureMapField(
  tx: Prisma.TransactionClient,
  databasePageId: string,
  preferred?: string,
  existing?: Property[],
) {
  const properties =
    existing ??
    (await tx.property.findMany({
      where: { databasePageId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    }));
  const found = mapField(properties, preferred);
  if (found) return { field: found, created: false };
  const names = new Set(properties.map((p) => p.name.trim().toLowerCase()));
  let name = "Place";
  for (let i = 2; names.has(name.toLowerCase()); i++) name = "Place " + i;
  const field = await tx.property.create({
    data: {
      databasePageId,
      type: "PLACE",
      name,
      position:
        properties.reduce(
          (last, property) => Math.max(last, property.position),
          0,
        ) + 1000,
    },
  });
  return { field, created: true };
}
