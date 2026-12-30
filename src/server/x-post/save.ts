import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { BlockDoc } from "@/lib/blocks";
import { parsePageContent } from "@/lib/validation";
import { XPostError } from "@/lib/x-post";
import { AssetBatch } from "../agent/asset-batch";
import { canFileIn, type DestinationActor } from "../page-destination";
import { loadXPost } from "./load";

type XPostRequest = {
  id: string;
  pageId: string;
  zh: boolean;
  textOnly: boolean;
};

/** Stage only local media for an existing page. The live editor owns the
 * single undoable link replacement and the ordinary page save. */
export async function prepareXPost(
  actor: DestinationActor,
  { id, pageId, zh, textOnly }: XPostRequest,
  signal: AbortSignal,
) {
  if (!(await canFileIn(actor, pageId, "PAGE")))
    throw new XPostError("destination");
  const { block, files } = await loadXPost(id, zh, textOnly, signal);
  signal.throwIfAborted();
  const batch = new AssetBatch(actor);
  let committed = false;
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        if (!(await canFileIn(actor, pageId, "PAGE", tx)))
          throw new XPostError("destination");
        for (const { target, kind, name, bytes, ext, mime } of files) {
          signal.throwIfAborted();
          const { url } = await batch.copy(tx, pageId, name, bytes, ext, mime);
          target.attrs = {
            ...target.attrs,
            [kind === "avatar" ? "avatar" : "src"]: url,
          };
          if (kind !== "avatar") target.attrs.id = "blk_" + randomUUID();
        }
        const doc = parsePageContent(
          JSON.stringify({ type: "doc", content: [block] }),
        );
        if (!doc.ok) throw new XPostError("large");
        signal.throwIfAborted();
        return { block: (doc.doc as BlockDoc).content[0] };
      },
      { timeout: 15000 },
    );
    committed = true;
    return result;
  } finally {
    await batch.finish(committed);
  }
}
