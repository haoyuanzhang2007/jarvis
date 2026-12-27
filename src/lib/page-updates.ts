import type { RichNode } from "./blocks";
import {
  revisionChanges,
  revisionText,
  type HistoryEntry,
  type Revision,
} from "./revision-preview";
import type { BlockAttribution } from "./version-history";

export type PageUpdate = {
  entry: HistoryEntry;
  changes: UpdateLine[];
  remaining: number;
};
export type UpdateLine = {
  kind: "added" | "removed" | "changed" | "moved";
  before?: string | string[];
  after?: string | string[];
  block: string;
};

/** A bookmark copies the current body without creating an edit. Such rows
 * point to the same before-image (even after their bookmark is removed). */
export function recentEdits(entries: HistoryEntry[]) {
  return entries
    .filter(
      (entry, i) => i === 0 || entries[i - 1].previousId !== entry.previousId,
    )
    .slice(0, 8);
}

export type UpdateCursor = Pick<
  HistoryEntry,
  "id" | "previousId" | "createdAt"
> & {
  offset: number;
};

/** Resolve an expansion against the permitted timeline. A saved draft or a
 * newly created snapshot can change both sides of the current edit. Never
 * trust a version ID supplied by the client as the baseline. */
export function updateWindow(entries: HistoryEntry[], cursor?: UpdateCursor) {
  const recent = recentEdits(entries);
  if (cursor === undefined) return { entries: recent, offset: 0 };
  if (
    !cursor ||
    !Number.isSafeInteger(cursor.offset) ||
    cursor.offset < previewSize
  )
    return null;
  const target = recent.find(
    (entry) =>
      entry.id === cursor.id &&
      entry.previousId === cursor.previousId &&
      entry.createdAt === cursor.createdAt,
  );
  return target ? { entries: [target], offset: cursor.offset } : null;
}

const previewSize = 5;
const batchSize = 160;
function excerpt(value: string, limit = 200) {
  return value.length > limit ? value.slice(0, limit - 1) + "…" : value;
}

// Keep the real cell boundaries. A line break or a literal vertical bar inside
// a cell isn't a row/column break, and historical content must stay inert.
function valueOf(node?: RichNode) {
  if (!node) return;
  if (node.type === "tableRow" && node.content?.length) {
    const cells = node.content
      .slice(0, 4)
      .map((cell) => excerpt(revisionText(cell).trim(), 80));
    if (node.content.length > 4) cells.push("…");
    return cells;
  }
  return excerpt(revisionText(node).trim()) || undefined;
}

/** Count the whole change set, but project only the requested lines. The
 * full diff (including marks and unchanged blocks) is deferred to History. */
export function pageUpdate(
  entry: HistoryEntry,
  before: Revision,
  after: Revision,
  offset = 0,
): PageUpdate {
  const changes: UpdateLine[] = [];
  const limit = offset ? batchSize : previewSize;
  let total = 0;
  if (before.title !== after.title) {
    total++;
    if (!offset)
      changes.push({
        block: "title",
        kind: "changed",
        before: excerpt(before.title),
        after: excerpt(after.title),
      });
  }

  const add = (change: BlockAttribution) => {
    if (change.kind === "unchanged") return;
    const old = change.before?.node as RichNode | undefined;
    const current = change.after?.node as RichNode | undefined;
    const block = (current ?? old)?.type ?? "paragraph";
    if (
      block === "paragraph" &&
      !old?.content?.length &&
      !current?.content?.length &&
      !old?.text &&
      !current?.text
    )
      return;
    total++;
    if (total <= offset || changes.length >= limit) return;
    const prior = valueOf(old);
    const next = valueOf(current);
    changes.push({
      block,
      kind: change.kind,
      ...(prior && prior !== next && change.kind !== "moved"
        ? { before: prior }
        : {}),
      ...(next ? { after: next } : {}),
    });
  };
  for (const change of revisionChanges(before.content ?? {}, after.content)) {
    if (change.kind === "unchanged") continue;
    const old = change.before?.node as RichNode | undefined;
    const current = change.after?.node as RichNode | undefined;
    if (
      change.kind !== "moved" &&
      (current ?? old)?.type === "table" &&
      (!old || old.type === "table") &&
      (!current || current.type === "table")
    ) {
      const rows = revisionChanges(old ?? {}, current ?? {}).filter(
        (row) => row.kind !== "unchanged",
      );
      if (rows.length) {
        for (const row of rows) add(row);
        continue;
      }
    }
    add(change);
  }
  return {
    entry,
    changes,
    remaining: Math.max(0, total - offset - changes.length),
  };
}
