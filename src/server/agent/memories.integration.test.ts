import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import { blankAgent } from "@/lib/custom-agent";
import { saveCustomAgent, getCustomAgent, removeCustomAgent } from "./custom";
import { prepareAgent } from "./runtime";
import { undoChanges } from "./journal";
import { changeMemories, readMemories } from "./memories";

const ctx = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!ctx.db) throw Error("missing test database");
    return ctx.db;
  },
}));
const userId = "cmemoryowner",
  workspaceId = "cmemories",
  model = "gpt-6.3-astra";
const actor = { userId, workspaceId };
let db: PrismaClient, instance: Awaited<ReturnType<typeof embeddedDatabase>>;
beforeAll(async () => {
  vi.stubEnv("LATENT_LOCAL", "1");
  instance = await embeddedDatabase();
  db = instance.client;
  ctx.db = db;
  await db.user.create({
    data: {
      id: userId,
      email: "memory@example.invalid",
      name: "Local",
      passwordHash: "!",
    },
  });
  await db.workspace.create({
    data: {
      id: workspaceId,
      ownerId: userId,
      slug: "memory",
      name: "Course notes",
      aiProvider: { create: { provider: "codex", model, enabled: true } },
      members: { create: { userId, role: "OWNER" } },
    },
  });
}, 45000);
afterAll(async () => {
  ctx.db = null;
  await instance?.close();
  vi.unstubAllEnvs();
}, 30000);
const start = async (
  agentId: string | null = null,
  question = "请记住，我偏好使用中英双语。",
  opts: {
    readOnly?: boolean;
    workspace?: boolean;
    suggestEdits?: boolean;
  } = {},
) => {
  const thread = await db.chatThread.create({
    data: { title: "Study", agentId, workspaceId, createdById: userId },
  });
  const assigned = agentId
    ? await getCustomAgent(actor, agentId, thread.id)
    : null;
  return prepareAgent(
    {
      ...actor,
      threadId: thread.id,
      assigned,
      question,
      history: 0,
      model,
      sourcePageIds: [],
      readOnly: opts.readOnly,
      suggestEdits: opts.suggestEdits,
      sources: {
        workspace: opts.workspace !== false,
        files: false,
        followPage: false,
      },
    },
    () => {},
  );
};
const save = (agent: Awaited<ReturnType<typeof start>>, key = "1") =>
  agent.tools.call(
    "remember_preference",
    { key },
    new AbortController().signal,
  );

describe("private agent memories", () => {
  it("derives text from owner input, carries it across threads and undoes without storing a duplicate in the receipt", async () => {
    const session = await start();
    expect(session.context).toContain("memoryOptions");
    expect((await save(session, "4")).success).toBe(false);
    const result = await save(session);
    expect(result.success, result.text).toBe(true);
    expect(JSON.parse(result.text).saved).toBe(true);
    expect(JSON.parse((await save(session)).text).alreadySaved).toBe(true);
    const { items } = await readMemories(actor, null);
    expect(items).toHaveLength(1);
    expect(items[0].origin?.id).toBe(session.run.threadId);
    const next = await start(null, "Prepare slides.");
    expect(next.context).toContain("我偏好使用中英双语。");
    expect(next.context).not.toContain(items[0].id);
    const receipt = await db.agentChange.findFirst({
      where: { messageId: session.run.messageId },
    });
    expect(JSON.stringify(receipt)).not.toContain("中英双语");
    await undoChanges(actor, session.run.threadId, session.run.messageId);
    expect((await readMemories(actor, null)).items).toEqual([]);
  });
  it("honors opt-out and source restrictions even after a tool was issued", async () => {
    const stored = await changeMemories(actor, null, {
      kind: "create",
      value: { text: "Study coastlines", category: "project" },
    });
    const session = await start();
    for (const opts of [
      { workspace: false },
      { readOnly: true },
      { suggestEdits: true },
    ]) {
      const restricted = await start(null, undefined, opts);
      expect(restricted.run.memory).toBeUndefined();
      if (opts.workspace === false)
        expect(restricted.context).not.toContain("Study coastlines");
    }
    const changed = await changeMemories(actor, null, {
      kind: "policy",
      value: { ...stored.policy, personal: false },
    });
    expect((await save(session)).success).toBe(false);
    await expect(
      changeMemories(actor, null, { kind: "policy", value: stored.policy }),
    ).rejects.toThrow(/another window/);
    const after = await start();
    expect(after.context).not.toContain("Study coastlines");
    expect(after.run.memory).toBeUndefined();
    await changeMemories(actor, null, {
      kind: "policy",
      value: { ...changed.policy, personal: true },
    });
    await expect(
      readMemories({ ...actor, userId: "other" }, null),
    ).rejects.toThrow("unavailable");
  });
  it("keeps personal and custom agent scopes separate, protects newer edits and cascades only custom memories", async () => {
    const card = await saveCustomAgent(actor, {
      ...blankAgent(),
      name: "Tutor",
      instructions: "Use diagrams.",
    });
    const disabled = await start(card.id);
    expect(disabled.run.memory).toBeUndefined();
    expect(disabled.context).not.toContain("Study coastlines");
    const agent = await getCustomAgent(actor, card.id);
    const active = await saveCustomAgent(actor, {
      ...agent,
      useMemories: true,
    });
    const turn = await start(active.id);
    expect(turn.context).not.toContain("Study coastlines");
    expect((await save(turn)).success).toBe(true);
    const { items, policy } = await readMemories(actor, active.id);
    expect(items).toHaveLength(1);
    const { id, version } = items[0];
    expect((await start(null, "Hello")).context).not.toContain("中英双语");
    expect((await start(active.id, "Hello")).context).toContain("中英双语");
    await changeMemories(actor, active.id, {
      kind: "edit",
      id,
      version,
      value: { category: "preference", text: "Draw diagrams." },
    });
    await expect(
      changeMemories(actor, active.id, { kind: "delete", id, version }),
    ).rejects.toThrow(/another window/);
    await expect(
      undoChanges(actor, turn.run.threadId, turn.run.messageId),
    ).rejects.toThrow();
    const off = await changeMemories(actor, null, {
      kind: "policy",
      value: { ...policy, custom: false },
    });
    expect((await start(active.id, "Hello")).context).not.toContain(
      "Draw diagrams",
    );
    await removeCustomAgent(actor, { id: active.id, version: active.version });
    expect(await db.agentMemory.count({ where: { agentId: active.id } })).toBe(
      0,
    );
    expect(off.items[0].text).toBe("Study coastlines");
    await changeMemories(actor, null, {
      kind: "clear",
      items: off.items.map(({ id, version }) => ({ id, version })),
    });
    expect((await readMemories(actor, null)).items).toHaveLength(0);
  });
});
