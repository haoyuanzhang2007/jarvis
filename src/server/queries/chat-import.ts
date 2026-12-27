import { prisma } from "@/lib/db";
import { readBodyBytes } from "@/lib/body-limit";
import { safeFetchGuarded } from "@/lib/feed-guard";
import {
  ImportProblem,
  MAX_CHARS,
  MAX_TURNS,
  shareURL,
  validConversation,
  type Turn,
} from "@/lib/chat-import/transcript";
import { threadScope, type HistoryViewer } from "./chat-history";

export async function sharedConversation(url: string) {
  const target = shareURL(url);
  if (!target) throw new ImportProblem("private");
  const response = await safeFetchGuarded(
    target,
    {
      method: "GET",
      headers: { accept: "text/html", "accept-encoding": "identity" },
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(9500),
    },
    { maxRedirects: 0, allowDevLoopback: false },
  );
  if (
    !response.ok ||
    response.response.status !== 200 ||
    !response.response.headers
      .get("content-type")
      ?.toLowerCase()
      .includes("text/html")
  ) {
    if (response.ok) await response.response.body?.cancel().catch(() => {});
    throw new ImportProblem("unavailable");
  }
  const bytes = await readBodyBytes(response.response, 12 * 1024 * 1024);
  const { conversationsFromHTML } = await import("@/lib/chat-import/html");
  const items = conversationsFromHTML(new TextDecoder().decode(bytes));
  if (items.length !== 1) throw new ImportProblem("unavailable");
  return validConversation({ ...items[0], source: target });
}

/** Read every saved exchange, even when the panel has loaded only 50.
 * No profile, tool arguments, attachments, internal progress or credentials. */
export async function localConversation(viewer: HistoryViewer, id: string) {
  const where = { id, ...threadScope(viewer) };
  // One snapshot protects a multi-batch export from an intervening edit,
  // deletion or a new reply in a second window.
  const visible = where.createdById
    ? {
        OR: [
          { role: "user", userId: viewer.userId },
          { role: "assistant", userId: null },
        ],
      }
    : { role: { in: ["user", "assistant"] } };
  return prisma.$transaction(
    async (tx) => {
      const thread = await tx.chatThread.findFirst({
        where,
        select: {
          title: true,
          _count: { select: { messages: { where: visible } } },
        },
      });
      if (!thread) throw new ImportProblem("denied");
      if (thread._count.messages > MAX_TURNS) throw new ImportProblem("large");
      let total = 0;
      const turns: Turn[] = [];
      const batch = 50;
      for (let offset = 0; offset < thread._count.messages; offset += batch) {
        const rows = await tx.chatMessage.findMany({
          where: { ...visible, threadId: id, thread: where },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          skip: offset,
          take: Math.min(batch, thread._count.messages - offset),
          select: { role: true, body: true, id: true },
        });
        if (rows.length !== Math.min(batch, thread._count.messages - offset))
          throw new ImportProblem("unavailable");
        for (const row of rows) {
          if (row.role !== "assistant" && row.role !== "user") continue;
          if ((total += row.body.length) > MAX_CHARS)
            throw new ImportProblem("large");
          turns.push({ id: row.id, body: row.body, role: row.role });
        }
      }
      return validConversation({ title: thread.title, turns });
    },
    { isolationLevel: "RepeatableRead", timeout: 15_000 },
  );
}
