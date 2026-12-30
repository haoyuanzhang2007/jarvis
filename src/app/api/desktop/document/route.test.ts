import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CONTENT_BODY_BYTES } from "@/lib/body-limit";
import { GET, PATCH, POST } from "./route";

const { user, read, write, limit } = vi.hoisted(() => ({
  user: vi.fn(), read: vi.fn(), write: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: limit }));
vi.mock("@/server/actions/pages", () => ({ getPageContentAction: read, updatePageAction: write }));

const origin = "http://127.0.0.1:3210";
const body = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
function request(method: "GET" | "POST" | "PATCH", headers: Record<string, string> = {}, payload = body) {
  return new Request(origin + "/api/desktop/document", {
    method,
    headers: {
      host: "127.0.0.1:3210", origin, "sec-fetch-site": "same-origin",
      "x-latent-workspace": "ws", "x-latent-page": "note", "x-latent-base": "bfc0e1ad",
      "content-type": "application/json", ...headers,
    },
    body: method === "GET" ? undefined : payload,
  });
}

describe("local document transport", () => {
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "test");
    user.mockResolvedValue({ id: "alice" });
    limit.mockReturnValue(null);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("requires a loopback origin, identity, workspace, page and an edit baseline", async () => {
    const none = request("POST");
    none.headers.delete("origin");
    expect((await POST(none)).status).toBe(403);
    expect((await POST(request("POST", { origin: "http://127.0.0.1:3400" }))).status).toBe(403);
    expect((await GET(request("GET", { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await POST(request("POST", { "x-latent-workspace": "" }))).status).toBe(403);
    expect((await GET(request("GET", { "x-latent-page": "../a" }))).status).toBe(400);
    user.mockResolvedValueOnce(null);
    expect((await POST(request("POST"))).status).toBe(401);
    expect((await POST(request("POST", { "x-latent-base": "" }))).status).toBe(400);
    expect((await POST(request("POST", { "content-type": "text/plain" }))).status).toBe(415);
    expect((await POST(request("POST", { "content-length": String(MAX_CONTENT_BODY_BYTES + 1) }))).status).toBe(413);
    limit.mockReturnValueOnce(new Response(null, { status: 429 }));
    expect((await POST(request("POST"))).status).toBe(429);
    vi.stubEnv("LATENT_LOCAL", "0");
    expect((await GET(request("GET"))).status).toBe(403);
    expect(write).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("refreshes only through a scoped read, omitting other page metadata", async () => {
    read.mockResolvedValueOnce({ error: "Not found" });
    expect((await GET(request("GET"))).status).toBe(404);
    read.mockResolvedValueOnce({ editable: false, content: {}, title: "Private" });
    const result = await GET(request("GET"));
    expect(read).toHaveBeenCalledWith("note", false, "ws");
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({ editable: false, content: {} });
  });

  it("preserves a conflict and only forwards the checked content patch", async () => {
    write.mockResolvedValueOnce({ error: "Conflict" });
    const result = await POST(request("POST"));
    expect(write).toHaveBeenCalledWith("note", { content: body, ifContentMatches: "bfc0e1ad" }, "ws");
    expect(await result.json()).toEqual({ error: "Conflict" });
  });

  it("allows only a bounded, same-origin title and its exact comparison value", async () => {
    const rename = { title: "美团招聘", ifTitleMatches: "无标题" };
    const send = (patch: unknown, headers = {}) => PATCH(request("PATCH", headers, JSON.stringify(patch)));
    expect((await send(rename, { origin: "" })).status).toBe(403);
    expect((await send(rename, { origin: "http://127.0.0.1:3500" })).status).toBe(403);
    expect((await send(rename, { "content-type": "text/plain" })).status).toBe(415);
    expect((await send(rename, { "x-latent-workspace": "" })).status).toBe(403);
    expect((await send({ title: "A".repeat(8192), ifTitleMatches: "" })).status).toBe(413);
    expect((await PATCH(request("PATCH", {}, "{"))).status).toBe(400);
    for (const invalid of [null, [], { title: "X" }, { ...rename, ifTitleMatches: null },
      { ...rename, locked: true }, { ...rename, content: body }, { ...rename, title: "  " },
      { ...rename, title: "X".repeat(501) }]) {
      expect((await send(invalid)).status).toBe(400);
    }
    expect(write).not.toHaveBeenCalled();
    write.mockResolvedValueOnce({ error: "Conflict" });
    expect(await (await send(rename)).json()).toEqual({ error: "Conflict" });
    expect(write).toHaveBeenCalledWith("note", rename, "ws");
    write.mockResolvedValueOnce({ ok: true });
    expect(await (await send({ ...rename, ifTitleMatches: "" })).json()).toEqual({ ok: true });
    expect(write).toHaveBeenLastCalledWith("note", { ...rename, ifTitleMatches: "" }, "ws");
  });
});
