import { ensure, type Rows, type Version } from "./format";
import type { Timeline } from "./timeline";
import { verifyRows } from "./records";
import { mergeWithDigest, type Choices, type Conflict } from "./merge";
export type Cursor = {
  device: string;
  last?: string;
  seen?: Record<string, string>;
  activity?: Record<string, string>;
  stamp?: string;
  pages?: number;
  files?: number;
  at?: number;
};

export async function checkHeads(
  archive: Timeline,
  cursor: Cursor,
  heads: Record<string, string>,
  creating?: boolean,
) {
  const tips = [...new Set(Object.values(heads))].sort();
  ensure(tips.length || creating, "missing");
  const seen = cursor.seen ?? {};
  for (const [name, id] of Object.entries(seen)) {
    ensure(heads[name], "incomplete");
    if (heads[name] !== id)
      ensure((await archive.common(id, heads[name])) === id, "history");
  }
  return { tips, seen };
}
export async function integrate(
  archive: Timeline,
  cursor: Cursor,
  tips: string[],
  local: Rows,
  choices: Choices,
  digest: (text: string) => string,
): Promise<
  | { conflicts: Conflict[] }
  | { rows: Rows; parents: string[]; versions: Version[] }
> {
  const seen = cursor.seen ?? {};
  let rows = local;
  let parents = cursor.last ? [cursor.last] : [];
  const versions: Version[] = [];
  if (cursor.last) versions.push(await archive.version(cursor.last));
  // On first join an idle device may still point to a superseded version.
  // Compare the newest descendants first so an old edit cannot prompt the
  // user to resolve a conflict that another device has already resolved.
  const pending = tips.filter(
    (id) => !cursor.last || !Object.values(seen).includes(id),
  );
  const depths = new Map<string, number>();
  for (const tip of pending)
    depths.set(tip, (await archive.version(tip)).depth);
  for (const tip of pending.sort((a, b) => depths.get(b)! - depths.get(a)!)) {
    // Unchanged markers have already been incorporated into cursor.last.
    // Avoid walking stale devices' history on every single keystroke.
    if (parents.includes(tip)) continue;
    const forks = await Promise.all(
      parents.map((id) => archive.common(id, tip)),
    );
    if (forks.includes(tip)) continue;
    const version = await archive.version(tip);
    const candidates = await Promise.all(
      forks.map((id) => archive.version(id)),
    );
    const common = candidates.sort((a, b) => b.depth - a.depth)[0];
    const incoming = await archive.rows(version, local);
    const base = common ? await archive.rows(common, local) : new Map();
    verifyRows(incoming);
    const result = mergeWithDigest(digest, base, rows, incoming, choices);
    if (result.conflicts.length) return { conflicts: result.conflicts };
    rows = result.rows;
    parents = parents.filter((id, i) => forks[i] !== id);
    parents.push(tip);
    versions.push(version);
  }
  verifyRows(rows);

  return { rows, parents, versions };
}
