import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { user, access, limit, count } = vi.hoisted(() => ({
  user: vi.fn(), access: vi.fn(), limit: vi.fn(), count: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: limit }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceAccess: access }));
vi.mock("@/server/queries/notifications", () => ({ getUnreadNotificationCount: count }));

const request = (workspace = "w-1", site = "same-origin") =>
  new Request("https://example.org/api/inbox/count", {
    headers: { "x-latent-workspace": workspace, "sec-fetch-site": site },
  });
beforeEach(() => {
  vi.resetAllMocks();
  user.mockResolvedValue({ id: "viewer" });
  access.mockResolvedValue({ role: "MEMBER" });
  count.mockResolvedValue(7);
});

describe("GET /api/inbox/count", () => {
  it("returns only the current member's count and disables caching", async () => {
    const response = await GET(request());
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await response.json()).toEqual({ count: 7 });
    expect(access).toHaveBeenCalledWith("viewer", "w-1");
    expect(count).toHaveBeenCalledExactlyOnceWith("viewer", "w-1");
  });
  it("does not query a missing, malformed, or cross-site scope", async () => {
    expect((await GET(request(""))).status).toBe(400);
    expect((await GET(request("a/b"))).status).toBe(400);
    expect((await GET(request("ws", "cross-site"))).status).toBe(403);
    expect(user).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });
  it("requires a signed-in workspace member and applies the request limit", async () => {
    user.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(401);
    limit.mockReturnValueOnce(new Response(null, { status: 429 }));
    expect((await GET(request())).status).toBe(429);
    access.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(404);
    expect(access).toHaveBeenCalledTimes(1);
    expect(count).not.toHaveBeenCalled();
  });
});
