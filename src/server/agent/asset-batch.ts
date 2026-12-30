import { createHash } from "node:crypto";
import { randomToken } from "@/lib/slug";
import { fileKeyFromUrl } from "@/lib/trash";
import { storageDriver } from "@/lib/storage";
import { check, type Actor, type Tx } from "./common";

export type AttachmentPatch = {
  kind: "attachment";
  id: string;
  url: string;
  digest: string;
  pageId: string;
};
const digest = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

/** The authenticated file route also serves old links, duplicate pages and
 * revision history. Only reclaim an unreferenced copy made by this action. */
async function inUse(tx: Tx, workspaceId: string, url: string) {
  const [result] = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "Page" p WHERE p."workspaceId" = ${workspaceId} AND
        (p."icon" = ${url} OR p."coverUrl" = ${url} OR position(${url} in p."content"::text) > 0)
      UNION ALL
      SELECT 1 FROM "Workspace" WHERE "id"=${workspaceId} AND "icon"=${url}
      UNION ALL
      SELECT 1 FROM "WorkspaceEmoji" WHERE "workspaceId"=${workspaceId} AND "src"=${url}
      UNION ALL
      SELECT 1 FROM "PropertyValue" v JOIN "Page" p ON p."id"=v."pageId"
        WHERE p."workspaceId"=${workspaceId} AND position(${url} in v."value"::text) > 0
      UNION ALL
      SELECT 1 FROM "PageVersion" v JOIN "Page" p ON p."id"=v."pageId"
        WHERE p."workspaceId"=${workspaceId} AND position(${url} in v."content"::text) > 0
    ) AS used
  `;
  return result?.used !== false;
}

/** Files and rows have different commit boundaries. Stage new bytes before
 * commit, remove rolled-back uploads, and only remove undone copies after
 * the database has committed. The user's selected original is never touched. */
export class AssetBatch {
  private pending: { key: string; digest: string; removeOnCommit: boolean }[] =
    [];
  constructor(private actor: Actor) {}

  async copy(
    tx: Tx,
    pageId: string,
    name: string,
    data: Buffer,
    ext: string,
    mimeType: string,
  ): Promise<AttachmentPatch> {
    const driver = storageDriver();
    check(
      driver.name === "local",
      "Only local workspace storage supports attaching an original from this computer.",
    );
    const key =
      this.actor.workspaceId + "/agent_" + randomToken(24) + "." + ext;
    const url = "/api/files/" + key;
    check(fileKeyFromUrl(url, this.actor.workspaceId) === key);
    const hash = digest(data);
    this.pending.push({ key, digest: hash, removeOnCommit: false });
    await driver.put(key, data, mimeType);
    const asset = await tx.asset.create({
      data: { url, pageId, name, size: data.byteLength, mimeType },
    });
    return { kind: "attachment", id: asset.id, url, digest: hash, pageId };
  }

  async undo(tx: Tx, patch: AttachmentPatch) {
    const { workspaceId } = this.actor;
    const key = fileKeyFromUrl(patch.url, workspaceId);
    check(
      key && /^agent_[a-zA-Z0-9_-]{32}\.[a-z0-9]+$/.test(key.split("/")[1]),
    );
    const asset = await tx.asset.findFirst({
      where: {
        id: patch.id,
        url: patch.url,
        pageId: patch.pageId,
        page: { workspaceId },
      },
      select: { id: true },
    });
    if (!asset) return;
    if (await inUse(tx, workspaceId, patch.url)) {
      await tx.asset.update({
        where: { id: asset.id },
        data: { pageId: null },
      });
      return;
    }
    await tx.asset.delete({ where: { id: asset.id } });
    this.pending.push({ key, digest: patch.digest, removeOnCommit: true });
  }

  async finish(committed: boolean) {
    if (!this.pending.length) return;
    const driver = storageDriver();
    if (driver.name !== "local") return;
    for (const copy of this.pending) {
      if (copy.removeOnCommit !== committed) continue;
      try {
        const current = await driver.get(copy.key);
        if (current && digest(current.body) === copy.digest)
          await driver.remove(copy.key);
      } catch {
        // A failed cleanup can leave an unreferenced upload. Never destroy a
        // different file or undo a successful commit to retry disk cleanup.
      }
    }
  }
}
