import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  agentMention,
  agentPrompt,
  lastParticipant,
  type Assignment,
} from "@/lib/discussion-agent";
import { codexOwner } from "../codex/access";
import { profileFor } from "../agent/profile";
import { skillsFor } from "../agent/skills";
import type { Actor } from "../agent/common";

/** Called only by the signed-in composer's submit action. Never scan saved
 * page contents, imported comments or assistant replies for executable intent. */
export async function assignDiscussion(
  actor: Actor,
  pageId: string,
  body: string,
  parentId: string | null,
): Promise<{ assignment: Assignment } | { error: string }> {
  const { workspaceId, userId } = actor;
  if (!(await codexOwner(workspaceId, userId)))
    return { error: "Only the local workspace owner can ask Codex." };
  const page = await prisma.page.findFirst({
    where: {
      id: pageId,
      workspaceId,
      deletedAt: null,
      workspace: {
        ownerId: userId,
        aiProvider: { is: { enabled: true, provider: "codex" } },
      },
    },
    select: { id: true },
  });
  if (!page) return { error: "Connect local Codex before asking the agent." };
  const { name } = await profileFor(actor);
  const mention = agentMention(body, name);
  let skillPageId = mention?.skillPageId;
  let agentId=mention?.agentId;
  if (!mention) {
    if (!parentId) return { error: "Mention the agent in your comment first." };
    const replies = await prisma.comment.findMany({
      where: { parentId, pageId, authorId: userId },
      select: { agent: true },
      orderBy: { createdAt: "asc" },
    });
    const previous = lastParticipant(replies);
    if (!previous) return { error: "Mention the agent in your comment first." };
    skillPageId = previous.skillPageId;
    agentId=previous.agentId;
  }
  if (!agentPrompt(body, mention))
    return { error: "Add a question or task for the agent." };
  const assigned=agentId?await (await import("../agent/custom")).getCustomAgent(actor,agentId):null;
  if(agentId&&!assigned)return {error:"Choose a local agent in this workspace."};
  const target = skillPageId
    ? (await skillsFor(actor)).find(
        (s) => s.pageId === skillPageId && s.enabled,
      )
    : null;
  if (skillPageId && !target)
    return { error: "Choose an enabled skill in this workspace." };
  return {
    assignment: {
      kind: "request",
      id: randomUUID(),
      status: "queued",
      name: assigned?.name||target?.title || name,
      ...(agentId?{agentId}:{}),
      ...(skillPageId ? { skillPageId } : {}),
      ...(!mention ? { follow: true } : {}),
    },
  };
}
