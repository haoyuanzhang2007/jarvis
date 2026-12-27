import { asObject, check, fingerprint, str, type AgentRun } from "./common";

export type CellVersions = Map<string, { complete: boolean; values: Map<string, string> }>;

/** Reads include even the absence of a cell. A missing value is distinct from
 * a row that exists with a cleared SQL null. Ignore unrelated column edits. */
export function rememberCells(run: AgentRun, rows: unknown) {
  if (!Array.isArray(rows)) return;
  const versions = (run.cells ??= new Map());
  for (const item of rows) {
    const { id, propertyValues, updatedAt } = asObject(item);
    if (typeof id !== "string" || !Array.isArray(propertyValues)) continue;
    if (updatedAt instanceof Date) run.seen.set(id, updatedAt.toISOString());
    else if (typeof updatedAt === "string") run.seen.set(id, updatedAt);
    const values = new Map<string, string>();
    for (const raw of propertyValues) {
      const { propertyId, value } = asObject(raw);
      if (typeof propertyId === "string" && value !== undefined) values.set(propertyId, fingerprint(value));
    }
    versions.set(id, { complete: true, values });
  }
}

// Called by the journal inside the serializable transaction, for ordinary,
// primary-title and inverse-relation writes alike. Failed batches discard
// their staged versions along with the writes.
export function stageCell(run: AgentRun, staged: CellVersions, before: unknown, after: unknown) {
  const entry = asObject(after ?? before);
  const page = str(entry.pageId),
    column = str(entry.propertyId);
  check(page && column, "Invalid database cell.");
  let row = staged.get(page);
  if (!row) {
    const read = run.cells?.get(page);
    row = { complete: !!read?.complete, values: new Map(read?.values) };
    staged.set(page, row);
  }
  if (row.complete || row.values.has(column)) {
    const observed = row.values.get(column) ?? "-";
    const actual = before ? fingerprint(asObject(before).value) : "-";
    check(
      observed === actual,
      "The user changed this cell since it was read. Keep the newer edit and report the conflict.",
    );
  }
  row.values.set(column, after ? fingerprint(asObject(after).value) : "-");
}
