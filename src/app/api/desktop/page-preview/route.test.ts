import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { preview, user, limit } = vi.hoisted(() => ({
  preview: vi.fn(), user: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: limit }));
vi.mock("@/server/actions/pages", () => ({ getPageRowPreviewAction: preview }));

function read(headers: Record<string, string> = {}) {
  return GET(new Request("http://127.0.0.1:3210/api/desktop/page-preview", {
    headers: {
      host: "127.0.0.1:3210",
      "sec-fetch-site": "same-origin",
      "x-latent-workspace": "workspace-A",
      "x-latent-page": "page-B",
      ...headers,
    },
  }));
}

describe("page row preview read", () => {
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

  it("does not read pages across origins, anonymously or over the rate limit", async () => {
    expect((await read({ origin: "http://example.org" })).status).toBe(403);
    expect((await read({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(user).not.toHaveBeenCalled();
    user.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(401);
    limit.mockReturnValueOnce(new Response(null, { status: 429 }));
    expect((await read()).status).toBe(429);
    expect(preview).not.toHaveBeenCalled();
  });

  it("requires both identifiers and treats an unreadable page as absent", async () => {
    expect((await read({ "x-latent-page": "" })).status).toBe(400);
    expect((await read({ "x-latent-workspace": "" })).status).toBe(403);
    expect(preview).not.toHaveBeenCalled();
    preview.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(404);
  });

  it("uses a private uncached response for the visible excerpt", async () => {
    const lines = [{ kind: "text", text: "Exam review" }];
    preview.mockResolvedValueOnce(lines);
    const result = await read();
    expect(preview).toHaveBeenCalledWith("workspace-A", "page-B");
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(result.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await result.json()).toEqual(lines);
  });
});
