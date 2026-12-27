import { assistantDisplayName } from "@/lib/agent-profile";
import { prisma } from "@/lib/db";

export const attributionFields = {
  id: true,
  createdById: true,
  summary: true,
  origin: true,
} as const;
type Source = {
  id: string;
  createdById: string | null;
  summary: string | null;
  origin: unknown;
};

function operation(source: Pick<Source, "origin">) {
  const value = source.origin;
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function isBookmark(source: Pick<Source, "summary" | "origin">) {
  return (
    operation(source).kind === "bookmark" ||
    (!source.origin &&
      /^(Named snapshot “|Snapshot taken )/.test(source.summary ?? ""))
  );
}

// Some saved snapshots predate structured origins. Do not relabel custom agents.
export function isAgentEdit(summary: string | null) {
  return summary === "Before Jarvis edit" || summary === "Before Latent AI edit";
}

export function agentEditor(
  source: Pick<Source, "summary" | "origin"> | undefined,
) {
  if (!source) return;
  const { kind, name } = operation(source);
  if (kind === "agent")
    return assistantDisplayName(typeof name === "string" ? name.trim().slice(0, 120) : null);
  if (!kind && isAgentEdit(source.summary)) return assistantDisplayName();
}

/** Stored versions describe the change following the saved body. A named
 * snapshot has no edit of its own. Fetch more metadata only if every row in
 * the existing projection is a bookmark. Never read revision bodies here. */
export async function latestEdit(
  pageId: string,
  versions: readonly Source[],
): Promise<Source | undefined> {
  let batch = versions;
  while (batch.length) {
    const edit = batch.find((row) => !isBookmark(row));
    if (edit) return edit;
    const id = batch[batch.length - 1].id;
    batch = await prisma.pageVersion.findMany({
      where: { pageId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      cursor: { id },
      skip: 1,
      take: 16,
      select: attributionFields,
    });
  }
}

/** Only the owner can use a receipt from their own assistant thread. */
export async function agentCreation(
  pageId: string,
  workspaceId: string,
  userId: string,
) {
  const creation = await prisma.agentChange.findFirst({
    where: {
      pageId,
      tool: "create_page",
      message: {
        role: "assistant",
        userId: null,
        thread: { workspaceId, createdById: userId },
      },
    },
    select: {
      message: {
        select: {
          threadId: true,
          thread: { select: { agent: { select: { name: true } } } },
        },
      },
    },
  });
  if (!creation) return null;
  return {
    threadId: creation.message.threadId,
    name: creation.message.thread.agent?.name.trim() || "Jarvis",
  };
}
