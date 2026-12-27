import { prisma } from "@/lib/db";
import { AssetBatch } from "../agent/asset-batch";
import { canFileIn, type DestinationActor } from "../page-destination";
import { bookmarkPicture } from "./picture";
import type { HostResolver } from "@/lib/feed-guard";
import type { LinkPreviewMeta } from "@/lib/link-preview-meta";

/** Only the validated page's own metadata supplies the image addresses.
 * The client can request a bookmark, never arbitrary media downloads. */
export async function saveBookmarkPictures(
  actor: DestinationActor,
  pageId: string,
  { meta, finalUrl }: { meta: LinkPreviewMeta; finalUrl: string },
  resolve: HostResolver,
  signal: AbortSignal,
) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
  const [image, icon] = await Promise.all([
    bookmarkPicture(meta.image, "image", resolve, deadline),
    bookmarkPicture(meta.favicon || new URL("/favicon.ico", finalUrl).href, "icon", resolve, deadline),
  ]);
  if (!image && !icon) return {};
  signal.throwIfAborted();
  const batch = new AssetBatch(actor);
  let committed = false;
  try {
    const paths = await prisma.$transaction(async (tx) => {
      if (!(await canFileIn(actor, pageId, "PAGE", tx))) return {};
      const result: { image?: string; icon?: string } = {};
      for (const [kind, bytes] of [
        ["image", image],
        ["icon", icon],
      ] as const) {
        if (!bytes) continue;
        signal.throwIfAborted();
        const asset = await batch.copy(
          tx,
          pageId,
          "bookmark-" + kind + ".webp",
          bytes,
          "webp",
          "image/webp",
        );
        result[kind] = asset.url;
      }
      signal.throwIfAborted();
      return result;
    });
    committed = true;
    return paths;
  } finally {
    await batch.finish(committed);
  }
}
