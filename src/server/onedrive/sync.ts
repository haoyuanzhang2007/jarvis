import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { Archive, type Progress } from "./archive";
import {
  applyRows,
  capture,
  changes,
  fingerprint,
  type Scope,
} from "./workspace";
import { ensure, json, type Store, Vault, digest } from "./vault";
import type { Choices, Conflict } from "./merge";
import { checkHeads, integrate, type Cursor } from "@/lib/drive/integrate";
export type { Cursor } from "@/lib/drive/integrate";
import { safeFolder } from "./folder";

export type SyncResult = { conflicts: Conflict[]; updated: string[] };
const quiet: SyncResult = { conflicts: [], updated: [] };
export type SyncOptions = {
  client: PrismaClient;
  scope: Scope;
  key: string;
  store: Store;
  cursor: Cursor;
  cache: string;
  storage: string;
  creating?: boolean;
  check?: boolean;
  choices?: Choices;
  save: () => Promise<void>;
  applied?: (ids: string[]) => void;
  progress?: Progress;
};

export async function synchronize({
  client,
  scope,
  key,
  store,
  cursor,
  cache,
  storage,
  creating,
  check,
  choices = {},
  save,
  applied,
  progress = () => {},
}: SyncOptions): Promise<SyncResult> {
  const archive = new Archive(new Vault(key), store, cache, progress);
  const own = "head-" + cursor.device + ".jv";
  const heads = await archive.heads();
  const { tips, seen } = await checkHeads(archive, cursor, heads, creating);
  const stamp = await fingerprint(client, scope);
  if (
    cursor.last &&
    cursor.stamp === stamp &&
    json(heads) === json(seen) &&
    !check
  ) {
    cursor.at = Date.now();
    return quiet;
  }
  progress("merge", 0, 0);
  const local = await capture(client, scope);
  ensure((await fingerprint(client, scope)) === stamp, "busy");
  const result = await integrate(archive, cursor, tips, local, choices, digest);
  if ("conflicts" in result)
    return { conflicts: result.conflicts, updated: [] };
  const { rows, parents, versions } = result;
  // Page IDs are stable across Macs. Refuse to import the same ID into a
  // different workspace in this database, before writing any attachments.
  const incomingIds = [...rows.keys()]
    .filter((k) => k.startsWith("page:") && !local.has(k))
    .map((k) => k.slice(5));
  for (let i = 0; i < incomingIds.length; i += 2000) {
    const clash = await client.page.findFirst({
      where: {
        id: { in: incomingIds.slice(i, i + 2000) },
        workspaceId: { not: scope.workspaceId },
      },
      select: { id: true },
    });
    ensure(!clash, "collision");
  }
  const folder = join(storage, scope.workspaceId);
  await safeFolder(storage, true);
  await safeFolder(folder, true);
  const files = await archive.files(
    rows,
    folder,
    versions,
    local,
    check || !cursor.last,
  );
  const next = await archive.write(rows, parents, files);
  // applyRows rechecks the revision inside the serializable transaction.
  // A failed import must not publish our marker. A local-only upload can
  // safely finish while the user types: the old stamp queues the next edit.
  const updated = await applyRows(client, scope, local, rows, stamp);
  if (updated.length) applied?.(updated);
  if (heads[own] !== next) await archive.publish(own, next, scope.name);
  const end = updated.length ? await fingerprint(client, scope) : stamp;
  // A just-committed local edit racing with a remote apply must not be
  // acknowledged by the next idle poll.
  const stable =
    !updated.length || changes(await capture(client, scope), rows).length === 0;
  Object.assign(cursor, {
    last: next,
    stamp: stable ? end : undefined,
    seen: { ...heads, [own]: next },
    activity: archive.activity,
    pages: [...rows.keys()].filter((k) => k.startsWith("page:")).length,
    files: Object.keys(files).length,
    at: Date.now(),
  });
  await save();
  await archive.clearReceipts();
  return { conflicts: [], updated };
}
