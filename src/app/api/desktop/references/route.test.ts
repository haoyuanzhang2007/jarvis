import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  read: vi.fn(), user: vi.fn(), limit: vi.fn(), page: vi.fn(), access: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/db", () => ({ prisma: { page: { findFirst: mocks.page } } }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceAccess: mocks.access }));
vi.mock("@/server/backlinks", () => ({ getPageReferences: mocks.read }));

function request(headers: Record<string, string> = {}, signal?: AbortSignal) {
  return new Request("http://127.0.0.1:3210/api/desktop/references", {
    signal,
    headers: {
      host: "127.0.0.1:3210", "sec-fetch-site": "same-origin",
      "x-latent-workspace": "ws", "x-latent-page": "note", ...headers,
    },
  });
}

describe("local document references", () => {
  const result = { linked: [{ id: "a", title: "Parent", icon: null }], unlinked: [] };
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "test");
    mocks.user.mockResolvedValue({ id: "alice" });
    mocks.limit.mockReturnValue(null);
    mocks.access.mockResolvedValue({ role: "OWNER" });
    mocks.page.mockResolvedValue({ title: "Latest title" });
    mocks.read.mockResolvedValue(result);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("rejects a remote or untrusted caller before reading anything", async () => {
    expect((await GET(request({ origin: "http://example.org" }))).status).toBe(403);
    expect((await GET(request({ "sec-fetch-site": "cross-site" }))).status).toBe(403);
    vi.stubEnv("LATENT_LOCAL", "0");
    expect((await GET(request())).status).toBe(403);
    expect(mocks.user).not.toHaveBeenCalled();
  });

  it("checks the current session, both IDs and the request rate", async () => {
    mocks.user.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(401);
    mocks.limit.mockReturnValueOnce(new Response(null, { status: 429 }));
    expect((await GET(request())).status).toBe(429);
    expect((await GET(request({ "x-latent-workspace": "" }))).status).toBe(403);
    expect((await GET(request({ "x-latent-page": "../other" }))).status).toBe(400);
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it.each(["ADMIN", "MEMBER", "GUEST", null])("requires unrestricted owner access (%s)", async role => {
    mocks.access.mockResolvedValueOnce(role && { role });
    expect((await GET(request())).status).toBe(404);
    expect(mocks.page).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("does not scan a missing, deleted or foreign document", async () => {
    mocks.page.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(404);
    expect(mocks.access).toHaveBeenCalledWith("alice", "ws");
    expect(mocks.page).toHaveBeenCalledWith({
      where: { id: "note", workspaceId: "ws", deletedAt: null, type: "PAGE", workspace: { ownerId: "alice" } },
      select: { title: true },
    });
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("gets the current title from the document and never caches the list", async () => {
    const input = request({ "x-latent-title": "Untrusted" });
    const response = await GET(input);
    expect(mocks.read).toHaveBeenCalledWith("ws", "note", "Latest title", null, input.signal);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await response.json()).toEqual(result);
  });

  it("only suppresses a read failure when the viewer already left", async () => {
    const controller = new AbortController();
    mocks.read.mockRejectedValueOnce(new Error("failed"));
    await expect(GET(request())).rejects.toThrow("failed");
    mocks.read.mockImplementationOnce(() => {
      controller.abort();
      controller.signal.throwIfAborted();
    });
    expect((await GET(request({}, controller.signal))).status).toBe(204);
  });
});
