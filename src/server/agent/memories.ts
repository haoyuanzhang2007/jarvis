import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  MEMORY_LIMIT,
  memoryKinds,
  memoryKey,
  validMemoryText,
  memoryChoices,
  relevantMemory,
  type MemoryState,
  type MemoryFact,
  type MemoryPolicy,
} from "@/lib/agent-memory";
import {
  type Actor,
  type AgentRun,
  type Tx,
  check,
  fingerprint,
} from "./common";
import type { Writer } from "./journal";
import { tool } from "./catalog";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const fact = z
  .object({
    text: z.string().trim().refine(validMemoryText),
    category: z.enum(memoryKinds),
  })
  .strict();
const target = z.object({ id, version: id }).strict();
const policy = z
  .object({
    personal: z.boolean(),
    custom: z.boolean(),
    version: id.nullable(),
  })
  .strict();
const command = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("policy"), value: policy }).strict(),
  z.object({ kind: z.literal("create"), value: fact }).strict(),
  target.extend({ kind: z.literal("edit"), value: fact }),
  target.extend({ kind: z.literal("delete") }),
  z
    .object({
      kind: z.literal("clear"),
      items: z.array(target).min(1).max(MEMORY_LIMIT),
    })
    .strict(),
]);
const defaults: MemoryPolicy = { personal: true, custom: true, version: null };
const key = ({ workspaceId, userId }: Actor) => ({ workspaceId, userId });
const digest = (agentId: string | null, text: string) =>
  fingerprint([agentId, memoryKey(text)]);
const stale = "Memories changed in another window. Refresh and try again.";
const denied = "This memory is unavailable.";
const duplicate = "This memory is already saved.";
const full = "Remove an older memory before adding a new one.";

async function owner(tx: Tx, actor: Actor) {
  const record = await tx.workspaceMember.findFirst({
    where: {
      ...key(actor),
      role: "OWNER",
      workspace: { ownerId: actor.userId },
    },
    select: {
      memoryPolicy: { select: { personal: true, custom: true, version: true } },
      customAgents: {
        select: { id: true, name: true, icon: true, useMemories: true },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      },
    },
  });
  check(record, denied);
  return {
    policy: record.memoryPolicy ?? defaults,
    agents: record.customAgents,
  };
}

async function read(
  tx: Tx,
  actor: Actor,
  agentId: string | null,
): Promise<MemoryState> {
  const preferences = await owner(tx, actor);
  check(
    agentId === null ||
      (id.safeParse(agentId).success &&
        preferences.agents.some((a) => a.id === agentId)),
    denied,
  );
  const facts = await tx.agentMemory.findMany({
    where: { ...key(actor), agentId },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: MEMORY_LIMIT,
    select: {
      id: true,
      version: true,
      text: true,
      category: true,
      updatedAt: true,
      origin: {
        select: { id: true, title: true, workspaceId: true, createdById: true },
      },
    },
  });
  return {
    ...preferences,
    agentId,
    items: facts.flatMap(({ origin, id, version, updatedAt, ...value }) => {
      const parsed = fact.safeParse(value);
      if (!parsed.success) return [];
      const source =
        origin?.workspaceId === actor.workspaceId &&
        origin.createdById === actor.userId
          ? { id: origin.id, title: origin.title }
          : null;
      return [
        {
          ...parsed.data,
          id,
          version,
          updatedAt: updatedAt.toISOString(),
          origin: source,
        },
      ];
    }),
  };
}

export function readMemories(actor: Actor, agentId: string | null) {
  return read(prisma, actor, agentId);
}

export async function changeMemories(
  actor: Actor,
  agentId: string | null,
  input: unknown,
) {
  const parsed = command.safeParse(input);
  check(parsed.success, "Check the memory text and try again.");
  const action = parsed.data;
  return prisma.$transaction(
    async (tx) => {
      const state = await read(tx, actor, agentId);
      const group = { ...key(actor), agentId };
      if (action.kind === "policy") {
        const { version, ...value } = action.value;
        check(state.policy.version === version, stale);
        const next = { ...value, version: randomUUID() };
        const update = version
          ? await tx.agentMemoryPolicy.updateMany({
              where: { ...key(actor), version },
              data: next,
            })
          : await tx.agentMemoryPolicy.createMany({
              data: [{ ...key(actor), ...next }],
              skipDuplicates: true,
            });
        check(update.count === 1, stale);
      } else if (action.kind === "clear" || action.kind === "delete") {
        const items =
          action.kind === "clear"
            ? action.items
            : [{ id: action.id, version: action.version }];
        if (action.kind === "clear")
          check(state.items.length === items.length, stale);
        const result = await tx.agentMemory.deleteMany({
          where: { ...group, OR: items },
        });
        check(result.count === items.length, stale);
      } else {
        const { text } = action.value;
        check(
          !state.items.some(
            (item) =>
              (action.kind !== "edit" || action.id !== item.id) &&
              memoryKey(item.text) === memoryKey(text),
          ),
          duplicate,
        );
        const next = {
          ...action.value,
          digest: digest(agentId, text),
          version: randomUUID(),
        };
        if (action.kind === "create") {
          check(state.items.length < MEMORY_LIMIT, full);
          await tx.agentMemory.create({ data: { ...group, ...next } });
        } else {
          const result = await tx.agentMemory.updateMany({
            where: { ...group, id: action.id, version: action.version },
            data: next,
          });
          check(result.count === 1, stale);
        }
      }
      return read(tx, actor, agentId);
    },
    { isolationLevel: "Serializable" },
  );
}

export type RecallGrant = {
  agentId: string | null;
  version: string | null;
  options: MemoryFact[];
};

/** Resolve the thread and its current setting on every use. Neither a page nor
 * a model can choose a different agent's private facts. */
async function access(tx: Tx, run: AgentRun, agentId: string | null) {
  const thread = await tx.chatThread.findFirst({
    where: {
      id: run.threadId,
      workspaceId: run.workspaceId,
      createdById: run.userId,
      agentId,
      workspace: {
        ownerId: run.userId,
        aiProvider: { is: { provider: "codex", enabled: true } },
      },
    },
    select: {
      agent: { select: { workspaceId: true, userId: true, useMemories: true } },
      workspace: {
        select: {
          members: {
            where: { userId: run.userId, role: "OWNER" },
            take: 1,
            select: {
              memoryPolicy: {
                select: { personal: true, custom: true, version: true },
              },
            },
          },
        },
      },
    },
  });
  const member = thread?.workspace.members[0];
  if (!member) return;
  const settings = member.memoryPolicy ?? defaults;
  if (!agentId) return settings.personal ? settings : undefined;
  const agent = thread?.agent;
  if (
    settings.custom &&
    agent?.useMemories &&
    agent.userId === run.userId &&
    agent.workspaceId === run.workspaceId
  )
    return settings;
}

export async function recall(
  run: AgentRun,
  agentId: string | null,
  question: string,
  writable: boolean,
) {
  if (run.limit || run.selectionOnly) return;
  const settings = await access(prisma, run, agentId);
  if (!settings) return;
  const items = await prisma.agentMemory.findMany({
    where: { ...key(run), agentId },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { text: true, category: true },
    take: MEMORY_LIMIT,
  });
  const facts = items.flatMap((item) => fact.safeParse(item).data ?? []);
  if (
    writable &&
    !run.execution &&
    !run.suggestions &&
    !run.discussion &&
    items.length < MEMORY_LIMIT
  ) {
    const known = new Set(facts.map((item) => memoryKey(item.text)));
    const options = memoryChoices(question).filter(
      (item) => !known.has(memoryKey(item.text)),
    );
    if (options.length)
      run.memory = { agentId, version: settings.version, options };
  }
  return facts.length ? relevantMemory(facts, question) : undefined;
}

export function memoryTool(grant: RecallGrant) {
  return tool(
    "remember_preference",
    "Save one durable preference or fact directly stated in this turn for this assistant. Only choose an exact candidate in memoryOptions. Skip pasted examples, sensitive facts, action requests and one-time instructions.",
    "write:pages",
    {
      key: { type: "string", enum: grant.options.map((_, n) => String(n + 1)) },
    },
    ["key"],
  );
}
export const rememberPreference: Writer = async ({ tx, run, record }, args) => {
  const grant = run.memory;
  check(
    grant &&
      !run.limit &&
      !run.selectionOnly &&
      !run.suggestions &&
      !run.execution &&
      !run.discussion,
    denied,
  );
  const { agentId, version, options } = grant;
  const option = options.find((_, i) => String(i + 1) === args.key);
  check(option && fact.safeParse(option).success, denied);
  const current = await access(tx, run, agentId);
  check(current && current.version === version, stale);
  const scope = { ...key(run), agentId };
  const identity = digest(agentId, option.text);
  const found = await tx.agentMemory.findFirst({
    where: { ...scope, digest: identity },
    select: { id: true },
  });
  const label = run.assistantName || "Jarvis";
  if (found) return { label, result: { alreadySaved: true } };
  check((await tx.agentMemory.count({ where: scope })) < MEMORY_LIMIT, full);
  const row = await tx.agentMemory.create({
    data: { ...scope, ...option, digest: identity, threadId: run.threadId },
  });
  record("agentMemory", null, row);
  return { label, result: { category: option.category } };
};
