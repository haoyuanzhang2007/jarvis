import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { pageCapabilitiesFromRelation } from "@/lib/page-access";
import type { AgentChange } from "@/lib/agent-changes";
import type { LocalDocument } from "./local-documents";

export type Tx = Prisma.TransactionClient;
export type Args = Record<string, unknown>;
export type Actor = { workspaceId: string; userId: string };
export type AgentRun = Actor & {
  messageId: string;
  threadId: string;
  model: string;
  assistantName?:string;
  executionTarget?: "cloud";
  memory?:import("./memories").RecallGrant;
  execution?: {id:string;agentId:string;version:string};
  decision?:import("@/lib/codex-routing").CodexDecision;
  changes: AgentChange[];
  /** Only present on an explicit review turn. Every workspace tool is read-only. */
  suggestions?: import("./suggestions").StoredSuggestion[];
  files: LocalDocument[];
  /** Absent for full workspace access. An empty set grants no pages. */
  limit?: {pages:Set<string>;databases:Set<string>};
  view?: import("@/lib/agent-view").ScopedView;
  selection?: import('./selection').ResolvedSelection;
  /** Baselines belong to this request and cannot be passed back by the model. */
  seen: Map<string, string>;
  cells?: import("./cell-versions").CellVersions;
  readPages: Set<string>;
  /** Never inherited by a different request or a background task. */
  web?: import("./web-search").WebSearch;
  inspectAttachments?: boolean;
  reads?: import("@/lib/agent-changes").AgentRead[];
  selectionOnly?:boolean;
  discussion?: {questionId:string;rootId:string};
  linkedDiscussionId?:string;
  conversation?: import("./conversation").ConversationAccess;
  discussionFiles?: Map<string,import("@/lib/discussion-agent").DiscussionFile>;
  skills?: Map<string,{settings:Date;page:Date;explicit:boolean}>;
};

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

export function check(condition: unknown, message = "Invalid tool arguments."): asserts condition {
  if (!condition) throw new ToolError(message);
}

export function asObject(value: unknown): Args {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Args : {};
}

export function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function required(value: unknown, field: string, max = 256): string {
  const text = str(value).trim();
  check(text && text.length <= max, `Provide a valid ${field}.`);
  return text;
}

export function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Args;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

/** Compare persisted values in database-independent JSON key order. A later
 * undo restores a value with a fresh @updatedAt, so timestamps aren't edits. */
export function fingerprint(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

export async function ownedThread(tx: Tx, actor: Actor & Pick<AgentRun,"execution">, threadId: string, active = true) {
  const job=actor.execution;
  const thread = await tx.chatThread.findFirst({
    where: {
      id: threadId, workspaceId: actor.workspaceId, createdById: actor.userId,
      ...(job?{agentId:job.agentId,agent:{is:{updatedAt:new Date(job.version),userId:actor.userId,workspaceId:actor.workspaceId}},
        execution:{is:{id:job.id,state:"running",agentId:job.agentId,lease:actor.workspaceId}}}:{}),
      workspace: {
        ownerId: actor.userId, members: { some: { userId: actor.userId, role: "OWNER" } },
        ...(active ? { aiProvider: { is: { provider: "codex", enabled: true } } } : {}),
      },
    },
    select: { id: true, workspace: { select: { slug: true } } },
  });
  check(thread, "This conversation is unavailable.");
  return thread.workspace.slug;
}

export async function editable(tx: Tx, actor: Actor, id: string, archived = false) {
  check(id, "Choose a page first.");
  const page = await tx.page.findFirst({
    where: { id, workspaceId: actor.workspaceId, deletedAt: archived ? { not: null } : null },
    include: {
      permissions: { where: { userId: actor.userId }, select: { level: true }, take: 1 },
      suggestionSession: { select: { pageId: true } },
    },
  });
  check(page, "Page not found.");
  const { permissions, suggestionSession, ...row } = page;
  check(pageCapabilitiesFromRelation("OWNER", permissions).edit, "The page is read-only.");
  check(!page.locked, "This page is locked. Unlock it in the editor first.");
  check(!suggestionSession, "Finish reviewing suggestions before editing this page.");
  return row;
}

export { changePreview } from "./preview";
