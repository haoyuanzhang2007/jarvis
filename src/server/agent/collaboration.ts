import { commentSchema } from "@/lib/validation";
import { asObject, changePreview, check, editable, required, str } from "./common";
import type { Writer } from "./journal";

export const manageComment: Writer = async ({ tx, run, record }, args) => {
  const userId = run.userId;
  if (args.action === "create") {
    const input = commentSchema.safeParse({ ...args, parentId: args.parentId || null });
    check(input.success, "Provide a page id and up to 4000 characters of comment text.");
    const data = input.data;
    const page = await editable(tx, run, data.pageId);
    if (data.parentId) {
      check(await tx.comment.findFirst({ where: { id: data.parentId, pageId: page.id, parentId: null } }), "Comment not found.");
    }
    if (data.blockId) {
      const blocks = asObject(page.content).content;
      check(Array.isArray(blocks) && blocks.some(node => asObject(asObject(node).attrs).id === data.blockId), "Block not found.");
    }
    const comment = await tx.comment.create({ data: { ...data, authorId: userId } });
    record("comment", null, comment);
    return { pageId: page.id, label: page.title, preview: changePreview("", data.body), result: { commentId: comment.id } };
  }
  const comment = await tx.comment.findFirst({ where: { id: str(args.commentId), page: { workspaceId: run.workspaceId } } });
  check(comment, "Comment not found.");
  const page = await editable(tx, run, comment.pageId);
  const base = { label: page.title, pageId: page.id };
  if (args.action === "react") {
    const emoji = required(args.emoji, "emoji", 24);
    check(/\p{Extended_Pictographic}/u.test(emoji), "Choose an emoji.");
    const data = { commentId: comment.id, userId, emoji };
    const old = await tx.commentReaction.findUnique({ where: { commentId_userId_emoji: data } });
    if (old) await tx.commentReaction.delete({ where: { id: old.id } });
    record("commentReaction", old, old ? null : await tx.commentReaction.create({ data }));
    return { ...base, result: { commentId: comment.id, reacted: !old } };
  }
  check(args.action === "resolve" || (args.action === "edit" && comment.authorId === userId), "Only your own comments are editable.");
  check(args.action !== "edit" || !comment.agent, "Post a follow-up to an agent discussion.");
  const updated = await tx.comment.update({
    where: { id: comment.id },
    data: args.action === "resolve" ? { resolved: args.resolved !== false } : { body: required(args.body, "body", 4000) },
  });
  record("comment", comment, updated);
  return { ...base, result: { commentId: comment.id, resolved: updated.resolved }, preview: changePreview(comment.body, updated.body) };
};

export const manageFavorite: Writer = async ({ tx, run, record }, args) => {
  const page = await tx.page.findFirst({
    where: { id: str(args.pageId), workspaceId: run.workspaceId, deletedAt: null }, select: { id: true, title: true },
  });
  check(page, "Page not found.");
  const data = { pageId: page.id, userId: run.userId };
  const enabled = args.enabled !== false;
  const where = { userId_pageId: data };
  if (args.action === "favorite") {
    const before = await tx.favorite.findUnique({ where });
    if (before && !enabled) {
      await tx.favorite.delete({ where });
      record("favorite", before, null);
    } else if (!before && enabled) record("favorite", null, await tx.favorite.create({ data }));
  } else {
    const before = await tx.pageFollow.findUnique({ where });
    if (before && !enabled) {
      await tx.pageFollow.delete({ where });
      record("pageFollow", before, null);
    } else if (!before && enabled) record("pageFollow", null, await tx.pageFollow.create({ data }));
  }
  return { pageId: page.id, label: page.title, result: { pageId: page.id, action: args.action, enabled } };
};

export const markNotifications: Writer = async ({ tx, run, record }, args) => {
  const where = { userId: run.userId, payload: { path: ["workspaceId"], equals: run.workspaceId }, archivedAt: null, read: false, ...(args.action === "mark_read" ? { id: required(args.notificationId, "notification id") } : {}) };
  const items = await tx.notification.findMany({ where, take: 201 });
  check(items.length <= 200, "Mark fewer notifications at once.");
  for (const row of items) {
    record("notification", row, await tx.notification.update({ where: { id: row.id }, data: { read: true } }));
  }
  return { label: "Inbox", result: { marked: items.length } };
};
