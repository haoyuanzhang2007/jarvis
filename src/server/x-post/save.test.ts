import { beforeEach, describe, expect, it, vi } from "vitest";
import { prepareXPost } from "./save";

const calls = vi.hoisted(() => ({
  check: vi.fn(),
  load: vi.fn(),
  copy: vi.fn(),
  finish: vi.fn(),
  tx: vi.fn(async (fn: (tx: object) => Promise<unknown>) => fn({})),
}));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: calls.tx } }));
vi.mock("../page-destination", () => ({ canFileIn: calls.check }));
vi.mock("./load", () => ({ loadXPost: calls.load }));
vi.mock("../agent/asset-batch", () => ({
  AssetBatch: class {
    copy = calls.copy;
    finish = calls.finish;
  },
}));

const actor = { userId: "me", workspaceId: "work", role: "OWNER" as const };
const input = { pageId: "existing", id: "123", zh: true, textOnly: false };
const prepare = () => prepareXPost(actor, input, new AbortController().signal);
beforeEach(() => {
  vi.clearAllMocks();
  const image = { type: "image" };
  const block = {
    type: "xPost",
    attrs: { url: "https://x.com/a/status/123" },
    content: [image],
  };
  calls.check.mockResolvedValue(true);
  calls.load.mockResolvedValue({
    block,
    files: [
      { target: block, kind: "avatar", name: "avatar" },
      { target: image, kind: "photo", name: "diagram" },
    ],
  });
  calls.copy.mockImplementation(async (_tx, pageId, name) => ({
    url: "/api/files/" + pageId + "/" + name + ".png",
  }));
});
describe("Stage an X block for the current page", () => {
  it("returns native nodes and writes assets only inside the requested page", async () => {
    const { block } = await prepare();
    expect(block.attrs?.avatar).toBe("/api/files/existing/avatar.png");
    expect(block.content?.[0].attrs).toMatchObject({
      id: expect.stringMatching(/^blk_/),
      src: "/api/files/existing/diagram.png",
    });
    expect(calls.tx).toHaveBeenCalledTimes(1);
    expect(calls.finish).toHaveBeenCalledWith(true);
  });
  it("denies a locked page before making a request", async () => {
    calls.check.mockResolvedValueOnce(false);
    await expect(prepare()).rejects.toMatchObject({ issue: "destination" });
    expect(calls.load).not.toHaveBeenCalled();
    expect(calls.copy).not.toHaveBeenCalled();
  });
  it("rechecks permission after fetching and rolls back partially saved photos", async () => {
    calls.check.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(prepare()).rejects.toMatchObject({ issue: "destination" });
    expect(calls.copy).not.toHaveBeenCalled();
    calls.copy
      .mockResolvedValueOnce({ url: "/api/files/existing/ok.jpg" })
      .mockRejectedValueOnce(new Error("storage"));
    await expect(prepare()).rejects.toThrow("storage");
    expect(calls.finish.mock.calls).toEqual([[false], [false]]);
  });
});
