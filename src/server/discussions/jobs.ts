import { splitCommentFiles } from "@/lib/comment-files";
import { randomUUID } from "node:crypto";
import {
  effectiveReplyAnchors,
  agentMention,
  agentPrompt,
  readAnswer,
  readAssignment,
  type Assignment,
  type Answer,
} from "@/lib/discussion-agent";
import {
  discussionIndex,
  currentSpans,
  discussionSelection,
  originalSpans,
  replacedSpan,
} from "@/lib/discussion-spans";
import {
  parseCommentBody,
  parseCommentMentionTarget,
} from "@/lib/comment-body";
import { check, json, asObject, type Actor, type Tx } from "../agent/common";
import type { BlockDoc } from "@/lib/blocks";
import { blockKeys } from "../agent/child-blocks";
import { latestAnchorMove } from "./anchor-moves";
import { discussionEntry, discussionFiles } from "./history";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";

const sourceSelect = {
  id: true,
  body: true,
  authorId: true,
  agent: true,
  pageId: true,
  parentId: true,
  createdAt: true,
  resolved: true,
  quote: true,
  anchorFrom: true,
  anchorTo: true,
  anchorRanges: true,
  anchorMoves: latestAnchorMove,
  propertyId: true,
  blockId: true,
} as const;
export const jobExpiry = 5 * 60_000;
const pending = (a: Assignment | null) =>
  a?.status === "running" && Date.now() - (a.started ?? 0) < jobExpiry;
export type Ticket = { id: string; commentId: string; retry: boolean };
export async function claim(tx: Tx, actor: Actor, ticket: Ticket) {
  const { userId, workspaceId } = actor;
  const source = await tx.comment.findFirst({
    where: {
      id: ticket.commentId,
      authorId: userId,
      page: {
        workspaceId,
        deletedAt: null,
        workspace: {
          ownerId: userId,
          aiProvider: { is: { enabled: true, provider: "codex" } },
          members: { some: { userId, role: "OWNER" } },
        },
      },
    },
    select: {
      ...sourceSelect,
      page: {
        select: {
          id: true,
          parentId: true,
          locked: true,
          content: true,
          type: true,
          permissions: { where: { userId }, select: { level: true }, take: 1 },
        },
      },
    },
  });
  const job = readAssignment(source?.agent);
  check(source && job && ticket.id === job.id, "This request is unavailable.");
  check(
    ticket.retry
      ? job.status === "failed" ||
          job.status === "stopped" ||
          (job.status === "running" && !pending(job))
      : job.status === "queued",
    "This request has already been handled.",
  );
  if (job.messageId) {
    const prior = await tx.chatMessage.findFirst({
      where: {
        id: job.messageId,
        threadId: job.threadId,
        role: "assistant",
        thread: { workspaceId, createdById: userId },
      },
      select: { meta: true },
    });
    const priorChanges = asObject(prior?.meta).changes;
    check(
      !(Array.isArray(priorChanges) && priorChanges.length),
      "Changes are already saved. Open the work log to review them.",
    );
  }
  const page = source.page;
  const caps = pageCapabilitiesFromRelation("OWNER", page.permissions);
  check(caps.comment && caps.read, "Comments unavailable.");
  const root = source.parentId
    ? await tx.comment.findFirst({
        where: { id: source.parentId, pageId: page.id, parentId: null },
        select: sourceSelect,
      })
    : source;
  check(root && !root.resolved, "Reopen the discussion first.");
  const replies = await tx.comment.findMany({
    where: { pageId: page.id, parentId: root.id },
    select: {
      agent: true,
      id: true,
      body: true,
      authorId: true,
      createdAt: true,
      agentMessage: { select: { meta: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 64,
  });
  const thread = [root, ...replies.reverse()];
  check(
    !thread.some(
      (item) => item.id !== source.id && pending(readAssignment(item.agent)),
    ),
    "Wait for the current reply to finish.",
  );
  const ordinal = thread.findIndex((item) => item.id === source.id);
  check(ordinal !== -1, "This request is no longer current.");
  const earlier = thread.slice(0, ordinal);
  const lastReply = [...earlier].reverse().flatMap((item) => {
    const answer = readAnswer(item.agent);
    return answer && item.authorId === userId ? [answer] : [];
  });
  const existingId = job.threadId ?? lastReply[0]?.threadId;
  const prior = existingId
    ? await tx.chatThread.findFirst({
        where: {
          id: existingId,agentId:job.agentId??null,
          workspaceId,
          createdById: userId,
          pageId: page.id,
        },
        select: { id: true },
      })
    : null;
  const question = agentPrompt(
    source.body,
    job.follow ? null : agentMention(source.body, job.name),
  );
  check(question && question.length <= 4000, "Add a question for the agent.");
  const { id: threadId } =
    prior ??
    (await tx.chatThread.create({
      data: {
        workspaceId,
        pageId: page.id,
        createdById: userId,
        ...(job.agentId?{agentId:job.agentId}:{}),
        title: question.replace(/\s+/g, " ").slice(0, 60),
      },
      select: { id: true },
    }));
  const messageId: string = randomUUID();
  const active: Assignment = {
    ...job,
    threadId,
    messageId,
    status: "running",
    started: Date.now(),
  };
  delete active.reason;
  const claimed = await tx.comment.updateMany({
    where: {
      id: source.id,
      authorId: userId,
      body: source.body,
      pageId: page.id,
      agent: { equals: json(job) },
    },
    data: { agent: json(active) },
  });
  check(claimed.count === 1, "This request is already running.");

  const index = discussionIndex(page.content);
  const edits = earlier
    .slice()
    .reverse()
    .map((item) =>
      effectiveReplyAnchors(
        item.agent,
        "agentMessage" in item ? item.agentMessage?.meta : null,
        page.id,
      ),
    );
  const spans = currentSpans(index, root, edits);
  // Resolve the durable comment id to the same revision-bound key as
  // read_page. A photo comment must never select the whole post for editing.
  const path = root.blockId && index.get(root.blockId)?.photoPath;
  const nodes = (page.content as BlockDoc | null)?.content;
  const photo = path && nodes ? {
    pageId: page.id,
    postBlockId: blockKeys(nodes, [])(path[0]),
    blockId: blockKeys(nodes, path.slice(0, -1))(path[path.length - 1]),
  } : undefined;
  const selection = root.blockId && !photo
    ? discussionSelection(page.id, page.content, index, root, spans)
    : null;
  const property =
    root.propertyId && page.parentId
      ? await tx.property.findFirst({
          where: {
            id: root.propertyId,
            databasePageId: page.parentId,
            databasePage: { workspaceId, deletedAt: null, type: "DATABASE" },
          },
          select: {
            name: true,
            id: true,
            databasePageId: true,
            type: true,
            values: {
              where: { pageId: page.id },
              select: { value: true },
              take: 1,
            },
          },
        })
      : null;
  const missing = !!(
    (root.blockId && !selection && !photo) ||
    (root.propertyId && !property)
  );
  const sourcePageIds = parseCommentBody(splitCommentFiles(source.body).text)
    .flatMap((item) => {
      if (item.type !== "mention") return [];
      const target = parseCommentMentionTarget(item.id);
      return target.kind === "page" ? [target.id] : [];
    })
    .slice(0, 8);
  if (property) sourcePageIds.push(property.databasePageId);
  const recent = earlier.slice(-12);
  const attachments = await discussionFiles(tx, actor, root.id, [
    source,
    ...recent.slice().reverse(),
    root,
  ]);
  const entries = recent.map((item) => discussionEntry(item, userId));
  const historyTruncated =
    earlier.length > recent.length || entries.some((entry) => entry.truncated);
  return {
    actor,
    active,
    question,
    threadId,
    messageId,
    pageId: page.id,
    sourcePageIds,
    selection,
    spans,
    index,
    // Each MCP operation checks its own target. A locked source page can still
    // inform work on another page or a new document in this workspace.
    readOnly: false,
    discussion: {
      name: job.name,
      rootId: root.id,
      questionId: source.id,
      messageId,
      entries,
      ...(historyTruncated ? { historyTruncated } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(missing ? { anchorMissing: true } : {}),
      ...(photo ? { photo } : {}),
      ...(root.quote
        ? {
            originalQuote:
              originalSpans(root)
                .map((s) => s.quote)
                .join("\n")
                .slice(0, 2800) || root.quote,
          }
        : {}),
      ...(property
        ? {
            property: {
              id: property.id,
              name: property.name,
              recordId: page.id,
              databaseId: property.databasePageId,
              type: property.type,
              hasValue: property.values.length > 0,
              ...(JSON.stringify(property.values[0]?.value ?? null).length <=
              2048
                ? { value: property.values[0]?.value ?? null }
                : {}),
            },
          }
        : {}),
    },
  };
}
type Job = Awaited<ReturnType<typeof claim>>;

/** Complete the user comment and attach a single reply in one transaction.
 * The assistant's actual message owns the undo journal, even on cancellation. */
type Finishable = Pick<
  Job,
  "actor" | "threadId" | "messageId" | "active" | "pageId" | "spans" | "index"
> & {
  discussion: Pick<Job["discussion"], "questionId" | "rootId">;
};
export async function finish(
  tx: Tx,
  job: Finishable,
  ok: boolean,
  stopped: boolean,
  reason?: string,
) {
  const { actor, discussion, active, pageId, threadId, messageId } = job;
  const owner = { workspaceId: actor.workspaceId, createdById: actor.userId };
  const message = await tx.chatMessage.findFirst({
    where: {
      id: messageId,
      threadId,
      userId: null,
      role: "assistant",
      thread: { ...owner, pageId },
    },
    select: { id: true, body: true, meta: true },
  });
  const changes = asObject(message?.meta).changes;
  const hasWrites = Array.isArray(changes) && changes.length > 0;
  const reply =
    !!message && (hasWrites || (ok && !stopped && !!message.body.trim()));
  const ended: Assignment = {
    ...active,
    status: reply ? "done" : stopped ? "stopped" : "failed",
    ...(!reply && reason ? { reason: reason.slice(0, 320) } : {}),
  };
  const won = await tx.comment.updateMany({
    where: {
      id: discussion.questionId,
      pageId,
      authorId: actor.userId,
      agent: { equals: json(active) },
      page: {
        workspaceId: actor.workspaceId,
        deletedAt: null,
        workspace: { ownerId: actor.userId },
      },
    },
    data: { agent: json(ended) },
  });
  if (!won.count || !reply || !message) return false;
  const meta: Answer = {
    kind: "reply",
    name: active.name,
    requestId: discussion.questionId,
    threadId,
    messageId,
    ...(active.skillPageId ? { skillPageId: active.skillPageId } : {}),
    ...(active.agentId?{agentId:active.agentId}:{}),
    ...(!ok || stopped ? { interrupted: true } : {}),
  };
  if (
    hasWrites &&
    job.spans.length === 1 &&
    changes.some(
      (c) =>
        asObject(c).pageId === pageId &&
        ["edit_selection", "edit_page", "block_manage"].includes(
          String(asObject(c).tool),
        ) &&
        !asObject(c).undone,
    )
  ) {
    const latest = await tx.page.findFirst({
      where: { id: pageId, workspaceId: actor.workspaceId, deletedAt: null },
      select: { content: true },
    });
    const replacement = replacedSpan(
      job.spans[0],
      job.index,
      discussionIndex(latest?.content),
    );
    if (replacement) meta.anchors = [replacement];
  }
  const posted = await tx.comment.create({
    data: {
      pageId,
      parentId: discussion.rootId,
      authorId: actor.userId,
      body: message.body,
      agent: json(meta),
      agentMessageId: message.id,
    },
  });
  await tx.notification.create({
    data:{userId:actor.userId,type:"agent.reply",payload:{
      workspaceId:actor.workspaceId,pageId,commentId:posted.id,agentName:active.name,
    }},
  });
  return true;
}

/** A desktop restart can interrupt the handoff from a saved answer or a
 * journalled write to its comment. Never run that task a second time just
 * to post the existing receipt. The normal stream owns non-expired jobs. */
export async function recoverDiscussion(
  tx: Tx,
  actor: Actor,
  ticket: Pick<Ticket, "commentId" | "id">,
) {
  const { workspaceId, userId } = actor;
  const source = await tx.comment.findFirst({
    where: {
      id: ticket.commentId,
      authorId: userId,
      page: {
        workspaceId,
        deletedAt: null,
        workspace: {
          ownerId: userId,
          members: { some: { userId, role: "OWNER" } },
        },
      },
    },
    select: { id: true, agent: true, pageId: true, parentId: true },
  });
  const active = readAssignment(source?.agent);
  check(
    source && active && ticket.id === active.id,
    "This request is unavailable.",
  );
  if (active.status !== "running") return { status: active.status };
  check(
    !pending(active) && active.threadId && active.messageId,
    "This request is still running.",
  );
  const { threadId, messageId } = active;
  const message = await tx.chatMessage.findFirst({
    where: {
      id: messageId,
      threadId,
      role: "assistant",
      userId: null,
      thread: { workspaceId, createdById: userId, pageId: source.pageId },
    },
    select: { meta: true },
  });
  const complete = asObject(message?.meta).discussionComplete === true;
  const posted = await finish(
    tx,
    {
      actor,
      active,
      threadId,
      messageId,
      pageId: source.pageId,
      index: new Map(),
      spans: [],
      discussion: {
        questionId: source.id,
        rootId: source.parentId ?? source.id,
      },
    },
    complete,
    false,
    "The previous task was interrupted.",
  );
  return { status: posted ? "done" : "failed" };
}
