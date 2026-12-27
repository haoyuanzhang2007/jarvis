import { beforeEach, describe, expect, it, vi } from "vitest";
import { readBody, transferChecksum } from "@/lib/block-transfer";
import { lineToPageAction } from "./line-page";

const db = vi.hoisted(() => ({
  page: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  pageVersion: { findFirst: vi.fn(), create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  prisma: { $transaction: (work: (tx: typeof db) => unknown) => work(db) },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "writer" }) }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: async () => ({ role: "MEMBER" }),
  canEditContent: () => true,
}));
vi.mock("@/lib/page-parent", () => ({
  assertEditableParent: async () => ({ ok: true, parentId: "source" }),
}));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: vi.fn() }));
vi.mock("./notifications", () => ({ notifyPageUpdated: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const content = readBody({
  type: "doc",
  content: [
    {
      type: "paragraph",
      attrs: { id: "line1" },
      content: [
        { type: "text", text: "Tide journal", marks: [{ type: "bold" }] },
      ],
    },
    {
      type: "paragraph",
      attrs: { id: "line2" },
      content: [{ type: "text", text: "Keep this." }],
    },
  ],
})!;
const source = {
  title: "Field notes",
  updatedAt: new Date(),
  content,
  parent: null,
  permissions: [],
};
const request = {
  parentId: "source",
  destinationId: "folder",
  sourceHash: transferChecksum(content),
  path: [0],
};
const writable = { parent: null, permissions: [] };

beforeEach(() => {
  vi.resetAllMocks();
  db.page.findFirst.mockResolvedValueOnce(source);
  db.page.create.mockResolvedValue({ id: "linked", updatedAt: new Date() });
  db.page.updateMany.mockResolvedValue({ count: 1 });
});

describe("Turn into → Page in", () => {
  it.each([
    ["missing", null],
    ["read only", { permissions: [{ level: "READ" }] }],
    ["comments only", { permissions: [{ level: "COMMENT" }] }],
    [
      "locked database",
      { ...writable, parent: { type: "DATABASE", locked: true } },
    ],
    ["trashed parent", { ...writable, parent: { deletedAt: new Date() } }],
  ])("does not write when the location is %s", async (_, destination) => {
    db.page.findFirst.mockResolvedValueOnce(destination);
    expect(await lineToPageAction("ws", request)).toHaveProperty("error");
    expect(db.page.findFirst.mock.calls[1][0].where).toMatchObject({
      workspaceId: "ws",
      id: "folder",
      deletedAt: null,
      isArchived: false,
      locked: false,
    });
    expect(db.page.create).not.toHaveBeenCalled();
    expect(db.page.updateMany).not.toHaveBeenCalled();
  });

  it("keeps the source and target distinct and couples their undo history", async () => {
    db.page.findFirst
      .mockResolvedValueOnce(writable)
      .mockResolvedValueOnce({ position: 2000 });
    const result = await lineToPageAction("ws", request);
    if ("error" in result) throw new Error(result.error);
    expect(db.page.create.mock.calls[0][0].data).toMatchObject({
      parentId: "folder",
      title: "Tide journal",
      position: 3000,
    });
    expect(db.pageVersion.create.mock.calls[0][0].data).toMatchObject({
      pageId: "source",
      content,
    });
    expect(db.page.updateMany.mock.calls[0][0].where.id).toBe("source");
    expect(result.body.content[0].content?.[0]).toMatchObject({
      type: "mention",
      attrs: { id: "linked", type: "page" },
    });
    expect(result.body.content[1]).toMatchObject(content.content[1]);
    expect(result.receipt.destinationId).toBe("folder");
    db.page.findFirst
      .mockResolvedValueOnce({ ...source, content: result.body })
      .mockResolvedValueOnce(writable)
      .mockResolvedValueOnce({ content: null, title: "Tide journal" });
    db.pageVersion.findFirst.mockResolvedValueOnce({ content });
    const undo = await lineToPageAction("ws", result.receipt);
    if ("error" in undo) throw new Error(undo.error);
    expect(undo.receipt.undo).toBe(false);
    expect(undo.body).toMatchObject(content);
    expect(db.page.updateMany.mock.calls[1][0].where).toMatchObject({
      id: "linked",
      parentId: "folder",
      createdById: "writer",
      deletedAt: null,
      children: { none: {} },
      versions: { none: {} },
    });
    expect(db.page.updateMany.mock.calls[2][0].where.id).toBe("source");
  });

  it("honours an explicit workspace root and rejects retargeting the receipt", async () => {
    db.page.findFirst.mockResolvedValueOnce(null);
    const result = await lineToPageAction("ws", {
      ...request,
      destinationId: null,
    });
    if ("error" in result) throw new Error(result.error);
    expect(db.page.create.mock.calls[0][0].data.parentId).toBeNull();
    expect(result.receipt.destinationId).toBeNull();
    db.page.findFirst
      .mockResolvedValueOnce({ ...source, content: result.body })
      .mockResolvedValueOnce(writable);
    expect(
      await lineToPageAction("ws", {
        ...result.receipt,
        destinationId: "other",
      }),
    ).toHaveProperty("error");
    expect(db.page.updateMany).toHaveBeenCalledTimes(1);
  });
});
