import { beforeEach, describe, expect, it, vi } from "vitest";
import { contentHashOf } from "@/lib/page-snapshots";
import { transferPageBlocksAction } from "./block-transfer";

const mocks = vi.hoisted(() => ({
  access: vi.fn(), findPages: vi.fn(), versions: vi.fn(), update: vi.fn(), version: vi.fn(),
  notify: vi.fn(), webhook: vi.fn(), activity: vi.fn(), refresh: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "local" }) }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: mocks.access, canEditContent: (role: string) => role !== "GUEST",
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findMany: mocks.findPages },
    pageVersion: { findMany: mocks.versions },
    $transaction: (body: (tx: object) => Promise<unknown>) => body({
      page: { updateMany: mocks.update }, pageVersion: { create: mocks.version },
    }),
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/lib/activity", () => ({ logActivity: mocks.activity }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: mocks.webhook }));
vi.mock("./notifications", () => ({ notifyPageUpdated: mocks.notify }));

const paragraph = { type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "Test transfer" }] };
const content = { type: "doc", content: [paragraph] };
const a = { id: "a", title: "A", content, permissions: [], parent: null, updatedAt: new Date() };
const b = { ...a, id: "b", title: "B", content: null, parent: { type: "DATABASE", locked: false } };
const request = { fromId: "a", toId: "b", first: 0, count: 1, path: [], sourceHash: contentHashOf(content) };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue({ role: "MEMBER" });
  mocks.findPages.mockResolvedValue([a, b]);
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.version.mockImplementation(async arg => ({ id: "v-" + arg.data.pageId }));
});

describe("moves and two-page undo", () => {
  it("checks permissions before reading another page", async () => {
    mocks.access.mockResolvedValue({ role: "GUEST" });
    expect(await transferPageBlocksAction("w", request)).toHaveProperty("error");
    expect(mocks.findPages).not.toHaveBeenCalled();
  });

  it("requires two editable, live, unlocked pages of this workspace", async () => {
    for (const rows of [[a], [a, { ...b, permissions: [{ level: "COMMENT" }] }],
      [a, { ...b, parent: { ...b.parent, locked: true } }]]) {
      mocks.findPages.mockResolvedValueOnce(rows);
      expect(await transferPageBlocksAction("w", request)).toHaveProperty("error");
    }
    expect(mocks.findPages).toHaveBeenCalledWith(expect.objectContaining({
      where: { workspaceId: "w", type: "PAGE", deletedAt: null, locked: false,
        isArchived: false, id: { in: ["a", "b"] } },
    }));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses a stale source before starting a write", async () => {
    expect(await transferPageBlocksAction("w", { ...request, sourceHash: "old" })).toHaveProperty("error");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("throws out the transaction if a concurrent update wins the second write", async () => {
    mocks.update.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await transferPageBlocksAction("w", request)).toHaveProperty("error");
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.webhook).not.toHaveBeenCalled();
  });

  it("writes both search documents, stores both versions and can reverse the pair", async () => {
    const move = await transferPageBlocksAction("w", request);
    if ("error" in move) throw new Error(move.error);
    expect(move.anchor).toBe("p");
    expect(move.to).toEqual(content);
    expect(mocks.update.mock.calls[1][0].data.searchText).toContain("Test transfer");
    expect(mocks.update.mock.calls[0][0].data.searchText).not.toContain("Test transfer");
    expect(mocks.version).toHaveBeenCalledTimes(2);
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    expect(mocks.activity).toHaveBeenCalledWith(expect.objectContaining({ action: "row.edited", targetId: "b" }));

    expect(await transferPageBlocksAction("w", move.receipt)).toHaveProperty("error");
    expect(mocks.versions).not.toHaveBeenCalled();
    mocks.findPages.mockResolvedValue([{ ...a, content: move.from }, { ...b, content: move.to }]);
    mocks.versions.mockResolvedValue([{ pageId: "a", content }, { pageId: "b", content: null }]);
    const undo = await transferPageBlocksAction("w", move.receipt);
    expect(undo).toMatchObject({ from: content, to: move.from });
  });
});
