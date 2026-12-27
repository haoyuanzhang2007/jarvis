import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";
import { POST } from "./route";

const edge = vi.hoisted(() => ({
  user: vi.fn(),
  access: vi.fn(),
  writable: vi.fn(),
  dns: vi.fn(),
  save: vi.fn(),
  http: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: edge.user }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceAccess: edge.access }));
vi.mock("@/server/page-destination", () => ({ canFileIn: edge.writable }));
vi.mock("node:dns/promises", () => ({ lookup: edge.dns }));
vi.mock("@/server/bookmark/save", () => ({ saveBookmarkPictures: edge.save }));

const host = "127.0.0.1:3200";
const origin = "http://" + host;
const url = "https://example.org/articles/1";
const actor = { userId: "author", workspaceId: "ws", role: "MEMBER" };
const image = "/api/files/ws/thumb.webp";
const request = (address = url, headers: Record<string, string> = {}) =>
  POST(
    new Request(origin + "/api/import/bookmark", {
      method: "POST",
      headers: {
        host,
        origin,
        "x-latent-workspace": "ws",
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify({ pageId: "doc", url: address }),
    }),
  );

beforeEach(() => {
  resetRateLimits();
  vi.resetAllMocks();
  vi.stubEnv("LATENT_LOCAL", "1");
  vi.stubGlobal("fetch", edge.http);
  edge.user.mockResolvedValue({ id: actor.userId });
  edge.access.mockResolvedValue({ role: actor.role });
  edge.writable.mockResolvedValue(true);
  edge.dns.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  edge.save.mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("desktop bookmark preview", () => {
  it("rejects other sites, missing local context, and inaccessible destinations before DNS", async () => {
    for (const headers of [
      { origin: "" },
      { origin: "https://example.org" },
      { "sec-fetch-site": "cross-site" },
      { "x-latent-workspace": "" },
      { "content-type": "text/plain" },
    ] as Record<string, string>[]) {
      expect((await request(url, headers)).status).toBe(403);
    }
    edge.user.mockResolvedValueOnce(null);
    expect((await request()).status).toBe(401);
    edge.access.mockResolvedValueOnce(null);
    expect((await request()).status).toBe(403);
    edge.writable.mockResolvedValueOnce(false);
    expect((await request()).status).toBe(403);
    expect(edge.writable).toHaveBeenCalledWith(actor, "doc", "PAGE");
    expect(edge.dns).not.toHaveBeenCalled();
    expect(edge.http).not.toHaveBeenCalled();
    expect(edge.save).not.toHaveBeenCalled();
  });
  it("rejects non-web, private and credentialed targets without a fetch", async () => {
    for (const address of ["file:///example", "https://john:secret@example.org", "http://127.0.0.1/"]) {
      expect((await request(address)).status).toBe(400);
    }
    expect(edge.http).not.toHaveBeenCalled();
    expect(edge.save).not.toHaveBeenCalled();
  });
  it("streams the title before thumbnails and stops reading after a complete rich head", async () => {
    const encoder = new TextEncoder();
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode('<head><title>设计</title><meta name="description" content="记录">'),
        );
        controller.enqueue(encoder.encode('<meta property="og:image" content="../image.png"></he'));
        controller.enqueue(encoder.encode("ad><body>"));
        // Deliberately never complete the article body.
      },
      cancel,
    });
    edge.http.mockResolvedValueOnce(new Response(body, { headers: { "content-type": "text/html" } }));
    let finish!: () => void;
    edge.save.mockImplementationOnce(
      () =>
        new Promise((done) => {
          finish = () => done({ image });
        }),
    );
    const response = await request();
    expect(response.headers.get("cache-control")).toContain("no-store");
    const reader = response.body!.getReader();
    const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
    expect(await read()).toEqual({ title: "设计", description: "记录" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(edge.save).toHaveBeenCalledWith(
      actor,
      "doc",
      expect.objectContaining({
        meta: expect.objectContaining({ image: "https://example.org/image.png" }),
      }),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    finish();
    expect(await read()).toEqual({ image });
    expect((await reader.read()).done).toBe(true);
  });
  it("keeps the GBK page title even when thumbnail processing fails", async () => {
    const body = Buffer.concat([
      Buffer.from("<title>"),
      Buffer.from("d6d0cec4", "hex"),
      Buffer.from("</title>"),
    ]);
    edge.http.mockResolvedValueOnce(
      new Response(body, { headers: { "content-type": "text/html; charset=gbk" } }),
    );
    edge.save.mockRejectedValueOnce(new Error("Unavailable image"));
    const response = await request();
    expect(JSON.parse(await response.text())).toEqual({ title: "中文" });
  });
  it("never creates attachments for an inaccessible page or a non-HTML response", async () => {
    for (const result of [
      new Response("", { status: 403 }),
      new Response("PDF", { headers: { "content-type": "application/pdf" } }),
    ]) {
      edge.http.mockResolvedValueOnce(result);
      expect((await request()).status).toBe(502);
    }
    expect(edge.save).not.toHaveBeenCalled();
  });
});
