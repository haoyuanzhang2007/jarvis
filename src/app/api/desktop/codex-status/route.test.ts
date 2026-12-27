import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { status, user, limit } = vi.hoisted(() => ({
  status: vi.fn(), user: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: limit }));
vi.mock("@/server/actions/codex", () => ({ codexStatusAction: status }));

function read(overrides: Record<string, string> = {}) {
  return GET(new Request("http://127.0.0.1:3210/api/desktop/codex-status", {
    headers: { host: "127.0.0.1:3210", "sec-fetch-site": "same-origin",
      "x-latent-workspace": "owner-ws_1", ...overrides },
  }));
}

describe("local model availability check", () => {
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "test");
    user.mockResolvedValue({ id: "alice" });
    limit.mockReturnValue(null);
    status.mockResolvedValue({ ok: false, error: "denied" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each<Record<string, string>>([
    { host: "example.org" },
    { origin: "http://localhost:3211" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "none" },
    { "x-latent-workspace": "" },
    { "x-latent-workspace": "../a" },
  ])("rejects invalid or non-app reads before lookup %j", async headers => {
    expect((await read(headers)).status).toBe(403);
    expect(user).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it("requires a signed in local account and respect for the rate limit", async () => {
    vi.stubEnv("LATENT_LOCAL", "0");
    expect((await read()).status).toBe(403);
    vi.stubEnv("LATENT_LOCAL", "1");
    user.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(401);
    limit.mockReturnValueOnce(new Response(null, { status: 429 }));
    expect((await read()).status).toBe(429);
    expect(status).not.toHaveBeenCalled();
  });

  it("delegates the workspace owner check and never caches the result", async () => {
    const response = await read();
    expect(limit).toHaveBeenCalledWith(expect.any(Request), "local-codex-status", 60, 60000, { userId: "alice" });
    expect(status).toHaveBeenCalledWith("owner-ws_1");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await response.json()).toEqual({ ok: false, error: "denied" });
  });
});
