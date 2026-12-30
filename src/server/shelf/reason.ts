import type { Prisma } from "@prisma/client";
import { reasonId, reasonLimit } from "@/lib/shelf";

type Tx = Prisma.TransactionClient;

// A page can have any number of ordinary discussions. Only this root belongs
// to the shelf. Preserve its id, author, reactions and replies across edits.
export async function writeReason(
  tx: Tx,
  pageId: string,
  authorId: string,
  text: string,
) {
  const id = reasonId(pageId);
  const body = text.trim();
  if (!body) {
    const root = await tx.comment.findUnique({
      where: { id },
      select: { pageId: true, _count: { select: { replies: true } } },
    });
    if (root && (root.pageId !== pageId || root._count.replies)) return false;
    if (root) await tx.comment.delete({ where: { id, pageId } });
    return true;
  }
  if (body.length > reasonLimit) return false;
  await tx.comment.upsert({
    where: { id, pageId },
    create: { id, pageId, authorId, body },
    update: { body, resolved: false },
  });
  return true;
}

// Native edit/delete actions also update the searchable database cell. Do
// not recreate a column if the page has since moved out of this collection.
export async function mirrorReason(tx: Tx, pageId: string, text: string) {
  const page = await tx.page.findUnique({
    where: { id: pageId },
    select: { parentId: true },
  });
  if (!page?.parentId) return;
  const note = await tx.property.findFirst({
    where: {
      databasePageId: page.parentId,
      type: "TEXT",
      config: { path: ["jarvisShelf"], equals: "note" },
    },
    select: { id: true },
  });
  if (!note) return;
  const key = { pageId, propertyId: note.id };
  const value = { text };
  await tx.propertyValue.upsert({
    where: { propertyId_pageId: key },
    create: { ...key, value },
    update: { value },
  });
}
