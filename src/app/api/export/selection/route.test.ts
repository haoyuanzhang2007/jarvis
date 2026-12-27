import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { POST } from "./route";

const m = vi.hoisted(() => ({
  user: vi.fn(),
  limit: vi.fn(),
  root: vi.fn(),
  pages: vi.fn(),
  count: vi.fn(),
  comment: vi.fn(),
  get: vi.fn(),
  stage: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: m.limit }));
vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findFirst: m.root, findMany: m.pages, count: m.count },
    comment: { findMany: m.comment },
  },
}));
vi.mock("@/lib/storage", () => ({ storageDriver: () => ({ get: m.get }) }));
vi.mock("@/server/local-download", () => ({ stagePageExport: m.stage }));

const id = "root";
const root = {
  id,
  parentId: null,
  workspaceId: "mine",
  workspace: { slug: "private" },
  title: "实验",
  type: "PAGE",
};
const img = (src: string) => ({ type: "image", attrs: { src } });
const note = {
  ...root,
  content: {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "intro" }] },
    ],
  },
};
const child = {
  ...root,
  id: "sub",
  parentId: id,
  title: "../Notes",
  content: {
    type: "doc",
    content: [
      img("/api/files/mine/chart.png"),
      img("/api/files/other/guard.png"),
      img("https://example.test/image.jpg"),
    ],
  },
};
const origin = "http://localhost:3020";
function run(
  body: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return POST(
    new Request(origin + "/api/export/selection", {
      method: "POST",
      headers: {
        host: "localhost:3020",
        origin,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        "x-latent-export": "browser",
        ...headers,
      },
      body: JSON.stringify({ pageId: id, ...body }),
    }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("LATENT_LOCAL", "1");
  m.user.mockResolvedValue({ id: "owner" });
  m.root.mockResolvedValue(root);
  m.pages.mockResolvedValue([note]);
  m.count.mockResolvedValue(1);
  m.comment.mockResolvedValue([
    {
      body: "abc <script>alert(1)</script>",
      author: { name: "Guest" },
      quote: "<b>",
      createdAt: new Date(0),
    },
  ]);
  m.stage.mockResolvedValue({ token: "a".repeat(64) });
  m.get.mockResolvedValue({
    body: Buffer.from("image"),
    contentType: "image/png",
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("local selection export", () => {
  it("only accepts a local same-origin request with explicit download mode", async () => {
    for (const headers of [
      { origin: "https://external.test" },
      { "sec-fetch-site": "cross-site" },
      { "x-latent-export": "unknown" },
      { "content-type": "text/plain" },
    ] as Record<string,string>[])
      expect((await run({}, headers)).status).toBe(403);
    expect(m.user).not.toHaveBeenCalled();
    m.user.mockResolvedValue(null);
    expect((await run()).status).toBe(401);
    expect(m.root).not.toHaveBeenCalled();
  });
  it("rejects client-provided data, paths and invalid views before querying", async () => {
    expect((await run({ content: {} })).status).toBe(400);
    expect((await run({ viewId: "../../db" })).status).toBe(400);
    expect((await run({ path: "test" })).status).toBe(400);
    expect((await run({ content: "z".repeat(5000) })).status).toBe(413);
    expect(m.root).not.toHaveBeenCalled();
  });
  it("requires ownership and a non-deleted page, including after rendering", async () => {
    m.root.mockResolvedValueOnce(null);
    expect((await run()).status).toBe(404);
    expect(m.root.mock.calls[0][0].where).toEqual({
      id,
      deletedAt: null,
      workspace: {
        ownerId: "owner",
        members: { some: { userId: "owner", role: "OWNER" } },
      },
    });
    m.count.mockResolvedValue(0);
    expect((await run({}, { "x-latent-export": "desktop" })).status).toBe(409);
    expect(m.stage).not.toHaveBeenCalled();
  });
  it("serves a private, Unicode-named file, or stages just a one-time handle for macOS", async () => {
    const result = await run({ format: "json", comments: true });
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(decodeURIComponent(result.headers.get("x-latent-name")!)).toBe(
      "实验.json",
    );
    expect(await result.json()).toEqual({
      title: root.title,
      content: note.content,
    });
    expect(m.stage).not.toHaveBeenCalled();
    const token = await run({}, { "x-latent-export": "desktop" });
    expect(await token.json()).toEqual({ token: "a".repeat(64) });
    expect(m.stage.mock.calls[0][0].name).toBe("实验.md");
    expect(m.stage.mock.calls[0][1]).toBe("private");
    expect(m.comment).not.toHaveBeenCalled();
  });
  it("keeps HTML inert and comments opt-in", async () => {
    const bare = await (await run({ format: "html" })).text();
    expect(bare).not.toContain("Guest");
    expect(bare).toContain("default-src 'none'");
    const withComments = await (
      await run({ format: "html", comments: true })
    ).text();
    expect(withComments).toContain("Guest");
    expect(withComments).toContain("&lt;script&gt;");
    expect(withComments).not.toContain("<script>");
  });
  it("bundles referenced local bytes once, outside the HTML, with correct nested links", async () => {
    m.pages.mockResolvedValue([note, child]);
    m.count.mockResolvedValue(2);
    const result = await run({ format: "html", subpages: true });
    expect(result.status).toBe(200);
    const zip = await JSZip.loadAsync(await result.arrayBuffer());
    expect(m.get.mock.calls).toEqual([["mine/chart.png"]]);
    expect(await zip.file("实验/Notes.html")?.async("text")).toContain(
      "../attachments/chart.png",
    );
    expect(await zip.file("attachments/chart.png")?.async("text")).toBe(
      "image",
    );
    expect(zip.file("attachments/guard.png")).toBeNull();
  });
  it("skips media recursively without reading storage and can flatten a subtree", async () => {
    m.pages.mockResolvedValue([note, child]);
    m.count.mockResolvedValue(2);
    const result = await run({
      format: "json",
      subpages: true,
      folders: false,
      includeFiles: false,
    });
    const zip = await JSZip.loadAsync(await result.arrayBuffer());
    expect(m.get).not.toHaveBeenCalled();
    expect(await zip.file("Notes.json")?.async("text")).not.toContain(
      "api/files",
    );
  });
});
