import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { BlockDoc } from "@/lib/blocks";
import { MAX_PAGE_CONTENT_BYTES } from "@/lib/validation";
import { validConversation } from "@/lib/chat-import/transcript";
import { conversationDoc } from "@/lib/chat-import/document";
import { chatDocuments, saveChatPages } from "./chat-pages";
import { localConversation } from "./queries/chat-import";
import { embeddedDatabase } from "./testing/embedded";

const context = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!context.db) throw new Error("Missing isolated database");
    return context.db;
  },
}));
const limit = (doc: BlockDoc) =>
  expect(Buffer.byteLength(JSON.stringify(doc))).toBeLessThanOrEqual(
    MAX_PAGE_CONTENT_BYTES,
  );
const transcript = () =>
  validConversation({
    title: "观测日报",
    turns: Array.from({ length: 700 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      body:
        "Turn " +
        i +
        " " +
        "海潮水位和观测站点。".repeat(112) +
        (i === 531
          ? '\n\n~~~svg-live\n<svg viewBox="0 0 40 40"><circle cx="10" cy="10" r="5"/></svg>\n~~~'
          : ""),
    })),
  });

describe("conversation documents", () => {
  it("balances large exchanges and leaves the one-document insertion guard in place", () => {
    const chat = transcript();
    expect(() => conversationDoc(chat, { zh: true })).toThrow("large");
    const docs = chatDocuments(chat, { zh: true });
    expect(docs).toHaveLength(2);
    const sizes = docs.map((d) => Buffer.byteLength(JSON.stringify(d)));
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(12_000);
    for (const doc of docs) {
      limit(doc);
      expect(doc.content[0].content?.[0]?.text).toBe("你");
      expect(doc.content.filter((n) => n.type === "heading").length % 2).toBe(
        0,
      );
    }
    const blocks = docs.flatMap((doc) => doc.content);
    expect(new Set(blocks.map((n) => n.attrs?.id)).size).toBe(blocks.length);
    expect(blocks.filter((n) => n.type === "interactiveVisual")).toHaveLength(
      1,
    );
    expect(
      blocks
        .filter((n) => n.type === "paragraph")
        .map((n) => n.content?.[0]?.text),
    ).toEqual(chat.turns.map((turn) => turn.body.split("\n")[0]));
  });

  it.each(["prose", "code"])(
    "preserves oversized %s, formatting and Unicode at a page break",
    (kind) => {
      const text = "水".repeat(89_999) + "🌳🌧️野外记录".repeat(141_000);
      const body =
        kind === "code" ? "~~~text\n" + text + "\n~~~" : "**" + text + "**";
      const chat = validConversation({
        title: "Long note",
        turns: [{ role: "assistant", body }],
      });
      const docs = chatDocuments(chat, { zh: false });
      expect(docs.length).toBeGreaterThan(1);
      const pieces: string[] = [];
      for (const doc of docs) {
        limit(doc);
        expect(doc.content[0].content?.[0]?.text).toBe("ChatGPT");
        for (const node of doc.content.slice(1)) {
          expect(node.type).toBe(kind === "code" ? "codeBlock" : "paragraph");
          for (const span of node.content!) {
            if (kind === "prose")
              expect(span.marks).toContainEqual({ type: "bold" });
            expect(span.text).not.toMatch(/[\uD800-\uDFFF]/u);
            pieces.push(span.text!);
          }
        }
      }
      expect(pieces.join("") === text).toBe(true);
    },
  );
});

describe("conversation import in the desktop database", () => {
  let db: Awaited<ReturnType<typeof embeddedDatabase>>;
  let client: PrismaClient;
  let owner: { workspaceId: string; createdById: string };
  beforeAll(async () => {
    vi.stubEnv("LATENT_LOCAL", "1");
    db = await embeddedDatabase();
    client = db.client;
    context.db = client;
    const user = await client.user.create({
      data: {
        name: "Reader",
        email: "reader@example.invalid",
        passwordHash: "!",
      },
    });
    const workspace = await client.workspace.create({
      data: { name: "Reading", slug: "links", ownerId: user.id },
    });
    owner = { createdById: user.id, workspaceId: workspace.id };
  }, 45_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    context.db = null;
    await db?.close();
  }, 20_000);

  it("reads a consistent snapshot including older exchanges and omitting internal messages", async () => {
    const { id } = await client.chatThread.create({
      data: { ...owner, title: "History" },
    });
    const messages = Array.from({ length: 121 }, (_, i) => ({
      threadId: id,
      id: "ctest" + String(i).padStart(4, "0"),
      createdAt: new Date(12345),
      role: i % 2 ? "assistant" : "user",
      userId: i % 2 ? null : owner.createdById,
      body: "Saved " + i,
    }));
    await client.chatMessage.createMany({ data: messages });
    await client.chatMessage.createMany({
      data: [
        { threadId: id, role: "tool", body: "Internal" },
        { threadId: id, role: "system", body: "System input" },
        {
          threadId: id,
          userId: owner.createdById,
          role: "assistant",
          body: "Invalid author",
        },
      ],
    });
    const viewer = {
      workspaceId: owner.workspaceId,
      userId: owner.createdById,
    };
    const result = await localConversation(viewer, id);
    expect(result.turns).toEqual(
      messages.map(({ id, role, body }) => ({ id, role, body })),
    );
    await expect(
      localConversation({ ...viewer, userId: "someone-else" }, id),
    ).rejects.toThrow("denied");
  });

  it("persists an ordered page directory and actual child page references", async () => {
    const page = await saveChatPages(owner, transcript(), { zh: true });
    const parent = await client.page.findUniqueOrThrow({
      where: { id: page.id },
      include: {
        children: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            title: true,
            workspaceId: true,
            createdById: true,
            searchText: true,
          },
        },
      },
    });
    const nodes = (parent.content as unknown as BlockDoc).content;
    expect(nodes).toHaveLength(2);
    for (const [i, child] of parent.children.entries()) {
      expect(child).toMatchObject({
        ...owner,
        title: "观测日报 · " + (i + 1) + "/2",
      });
      expect(child.searchText).toContain("海潮水位");
      expect(nodes[i].content).toEqual([
        {
          type: "mention",
          attrs: { type: "page", id: child.id, label: child.title },
        },
      ]);
    }
    expect(parent.children).toHaveLength(2);
  }, 20_000);

  it("rolls back all children if the index write fails", async () => {
    const before = await client.page.count();
    const fail = client.$extends({
      query: {
        page: {
          update() {
            throw new Error("Index failed");
          },
        },
      },
    });
    context.db = fail as unknown as PrismaClient;
    try {
      await expect(
        saveChatPages(owner, transcript(), { zh: true }),
      ).rejects.toThrow("Index failed");
    } finally {
      context.db = client;
    }
    expect(await client.page.count()).toBe(before);
  }, 20_000);
});
