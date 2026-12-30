import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { embeddedDatabase } from "../testing/embedded";
import { historyWindow, recentHistory } from "../queries/chat-history";
import { saveChatAnswerAction } from "./chat";

const context = vi.hoisted(() => ({ db: null as PrismaClient | null, userId: "chat-note-owner" }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!context.db) throw new Error("Missing isolated test database");
    return context.db;
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: context.userId }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { userId } = context;
const workspaceId = "chat-note-workspace";
const viewer = { userId, workspaceId };
let db: PrismaClient;
let instance: Awaited<ReturnType<typeof embeddedDatabase>>;

beforeAll(async () => {
  vi.stubEnv("LATENT_LOCAL", "1");
  instance = await embeddedDatabase();
  db = context.db = instance.client;
  await db.user.create({ data: { id: userId, email: "test@example.invalid", name: "Test", passwordHash: "!" } });
  await db.workspace.create({ data: { id: workspaceId, ownerId: userId, slug: "chat-save", name: "Notes" } });
}, 45_000);
afterAll(async () => {
  context.db = null;
  await instance?.close();
  vi.unstubAllEnvs();
}, 20_000);

async function message(role = "assistant", savedPageId?: string) {
  const thread = await db.chatThread.create({ data: { workspaceId, createdById: userId, title: "Chat" } });
  return db.chatMessage.create({ data: {
    threadId: thread.id, role, body: "## Title\n\n- root\n  - searchable child",
    meta: { provider: "test", savedPageId },
  } });
}

describe("saving an answer as a note", () => {
  it("shares one receipt across simultaneous saves, preserves metadata and indexes the body", async () => {
    const row = await message();
    const results = await Promise.all([saveChatAnswerAction(row.id), saveChatAnswerAction(row.id)]);
    expect(results[0]).toEqual(results[1]);
    const result = results[0];
    if ("error" in result) throw new Error(result.error);
    expect(await db.page.count({ where: { workspaceId, title: "Title" } })).toBe(1);
    const note = await db.page.findUniqueOrThrow({ where: { id: result.pageId } });
    expect(note.searchText).toContain("searchable child");
    expect(await db.chatMessage.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      meta: { provider: "test", savedPageId: note.id, savedPageTitle: "Title" },
    });
    await db.page.update({ where: { id: note.id }, data: { title: "Renamed" } });
    expect((await historyWindow(viewer, row.threadId))?.messages[0].meta).toMatchObject({ savedPageTitle: "Renamed" });
    expect(await saveChatAnswerAction(row.id)).toEqual({ ok: true, pageId: note.id, title: "Renamed" });
    await db.page.update({ where: { id: note.id }, data: { deletedAt: new Date() } });
    const thread = (await recentHistory(viewer, 5)).find(item => item.id === row.threadId);
    expect(thread?.messages[0].meta).toEqual({ provider: "test" });
    const again = await saveChatAnswerAction(row.id);
    if ("error" in again) throw new Error(again.error);
    expect(again.pageId).not.toBe(note.id);
    expect(again.title).toBe("Title");
  });

  it("will not use a saved page id from another workspace", async () => {
    const other = await db.workspace.create({ data: { ownerId: userId, slug: "other-saves", name: "Other" } });
    const foreign = await db.page.create({ data: { workspaceId: other.id, createdById: userId, title: "Private" } });
    const row = await message("assistant", foreign.id);
    expect((await historyWindow(viewer, row.threadId))?.messages[0].meta).toEqual({ provider: "test" });
    const result = await saveChatAnswerAction(row.id);
    if ("error" in result) throw new Error(result.error);
    expect(result.pageId).not.toBe(foreign.id);
    expect(result.title).toBe("Title");
  });

  it("does not turn a question into a saved answer", async () => {
    const question = await message("user");
    const before = await db.page.count();
    expect(await saveChatAnswerAction(question.id)).toHaveProperty("error");
    expect(await db.page.count()).toBe(before);
  });
});
